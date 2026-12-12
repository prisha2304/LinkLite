const { assertSafePublicUrl } = require('./ssrfGuard');

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15000;

const STRIPPED_RESPONSE_HEADERS = new Set([
  'content-security-policy',
  'content-security-policy-report-only',
  'x-frame-options',
  'set-cookie',
  'clear-site-data',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'public-key-pins',
  'strict-transport-security',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy'
]);

const COMPATIBILITY_MESSAGES = {
  OK: 'Website loaded successfully.',
  PARTIAL: 'Some resources could not load.',
  REQUIRES_SESSION: 'Destination requires an existing session.',
  BLOCKED_PROXY: 'Destination blocks proxy access.',
  UNAVAILABLE: 'Destination is temporarily unavailable.'
};

function getBaseDomain(hostname) {
  return String(hostname || '').replace(/^www\./i, '').toLowerCase();
}

function isSameSiteDomain(targetHostname, baseDomain) {
  const h = getBaseDomain(targetHostname);
  return h === baseDomain || h.endsWith(`.${baseDomain}`);
}

function extractUpstreamCookies(reqCookies, code) {
  if (!reqCookies) return '';
  const prefix = `ll_px_${encodeURIComponent(code)}_`;
  const pairs = [];
  for (const [k, v] of Object.entries(reqCookies)) {
    if (k.startsWith(prefix)) {
      const origName = decodeURIComponent(k.slice(prefix.length));
      pairs.push(`${origName}=${v}`);
    }
  }
  return pairs.join('; ');
}

function forwardScopedCookies(res, upstreamHeaders, code) {
  const getSetCookie = typeof upstreamHeaders.getSetCookie === 'function'
    ? upstreamHeaders.getSetCookie.bind(upstreamHeaders)
    : null;
  const rawCookies = getSetCookie ? getSetCookie() : [];
  if (!rawCookies || rawCookies.length === 0) return;

  const prefix = `ll_px_${encodeURIComponent(code)}_`;
  const rewritten = rawCookies
    .map((cookieStr) => {
      const parts = cookieStr.split(';').map((p) => p.trim());
      const [nameVal, ...attrs] = parts;
      const eqIdx = nameVal.indexOf('=');
      if (eqIdx <= 0) return null;
      const name = nameVal.slice(0, eqIdx).trim();
      const val = nameVal.slice(eqIdx + 1);

      const keptAttrs = attrs.filter((a) => {
        const lower = a.toLowerCase();
        return (
          !lower.startsWith('domain=') &&
          !lower.startsWith('path=') &&
          lower !== 'secure' &&
          !lower.startsWith('samesite=')
        );
      });
      keptAttrs.push('Path=/', 'SameSite=Lax');
      return `${prefix}${encodeURIComponent(name)}=${val}; ${keptAttrs.join('; ')}`;
    })
    .filter(Boolean);

  if (rewritten.length > 0) {
    res.setHeader('Set-Cookie', rewritten);
  }
}

async function fetchWithSsrfGuard(initialUrl, reqHeaders = {}, options = {}) {
  let currentUrl = initialUrl;
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertSafePublicUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let upstreamRes;
    try {
      const parsedCurrent = new URL(currentUrl);
      const forwardHeaders = {
        'User-Agent':
          reqHeaders['user-agent'] ||
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept:
          reqHeaders['accept'] ||
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': reqHeaders['accept-language'] || 'en-US,en;q=0.9',
        Referer: `${parsedCurrent.origin}/`
      };

      if (options.upstreamCookie) {
        forwardHeaders.Cookie = options.upstreamCookie;
      }
      if (reqHeaders['content-type'] && method !== 'GET' && method !== 'HEAD') {
        forwardHeaders['Content-Type'] = reqHeaders['content-type'];
      }

      upstreamRes = await fetch(currentUrl, {
        method,
        headers: forwardHeaders,
        body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
        redirect: 'manual',
        signal: controller.signal
      });
    } catch (err) {
      if (err.name === 'AbortError') {
        const timeoutErr = new Error('The destination server timed out before responding.');
        timeoutErr.compatStatus = 'UNAVAILABLE';
        throw timeoutErr;
      }
      const netErr = new Error(`Unable to reach destination server: ${err.message}`);
      netErr.compatStatus = 'UNAVAILABLE';
      throw netErr;
    } finally {
      clearTimeout(timer);
    }

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const location = upstreamRes.headers.get('location');
      if (!location) {
        return { response: upstreamRes, finalUrl: currentUrl };
      }
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }

    return { response: upstreamRes, finalUrl: currentUrl };
  }

  const redirErr = new Error('Too many redirects from destination server.');
  redirErr.compatStatus = 'UNAVAILABLE';
  throw redirErr;
}

/**
 * Intelligent compatibility analyzer for upstream HTTP responses & HTML bodies.
 */
function analyzeUpstreamCompatibility(status, finalUrl, contentType, bodyText = '') {
  if (status === 401 || status === 407) {
    return {
      compatible: false,
      code: 'REQUIRES_SESSION',
      title: 'Session Required',
      message: COMPATIBILITY_MESSAGES.REQUIRES_SESSION,
      detail: `The destination responded with HTTP ${status} and requires user authentication or an active session.`
    };
  }

  if (status === 403 || status === 429) {
    return {
      compatible: false,
      code: 'BLOCKED_PROXY',
      title: 'Destination Blocks Proxy Access',
      message: COMPATIBILITY_MESSAGES.BLOCKED_PROXY,
      detail: `The destination website returned HTTP ${status} (anti-bot / WAF protection) and cannot be displayed through LinkLite URL masking.`
    };
  }

  if (status >= 500) {
    return {
      compatible: false,
      code: 'UNAVAILABLE',
      title: 'Destination Temporarily Unavailable',
      message: COMPATIBILITY_MESSAGES.UNAVAILABLE,
      detail: `The destination server returned HTTP ${status}. Please try again later.`
    };
  }

  if (status >= 400) {
    return {
      compatible: false,
      code: 'UNAVAILABLE',
      title: 'Destination Error',
      message: COMPATIBILITY_MESSAGES.UNAVAILABLE,
      detail: `The destination website returned HTTP ${status}.`
    };
  }

  if (contentType.includes('text/html') && bodyText) {
    // Detect Cloudflare / WAF JS challenge pages returning 200 or 403
    if (
      /<title>\s*(Just a moment\.\.\.|Attention Required!\s*\|\s*Cloudflare|Access Denied)\s*<\/title>/i.test(bodyText) ||
      /id=["']cf-challenge-running["']|cf-browser-verification/i.test(bodyText)
    ) {
      return {
        compatible: false,
        code: 'BLOCKED_PROXY',
        title: 'Destination Blocks Proxy Access',
        message: COMPATIBILITY_MESSAGES.BLOCKED_PROXY,
        detail: 'The destination website is protected by an anti-bot challenge that blocks reverse-proxy access.'
      };
    }

    // Detect session-recovery / auth-gate pages that render blank without an existing session
    const lowerUrl = String(finalUrl || '').toLowerCase();
    const isSessionPath = /\/session-recovery\b|\/auth\/login\b|\/sso\//i.test(lowerUrl);
    const hasSessionTitle = /<title[^>]*>[^<]*(Restore Your Session|Session Expired)[^<]*<\/title>/i.test(bodyText);
    if (isSessionPath || hasSessionTitle) {
      return {
        compatible: false,
        code: 'REQUIRES_SESSION',
        title: 'Existing Session Required',
        message: COMPATIBILITY_MESSAGES.REQUIRES_SESSION,
        detail: 'This destination is a session-recovery or login-gated page that requires an existing session on the origin website.'
      };
    }
  }

  return {
    compatible: true,
    code: 'OK',
    title: 'Compatible',
    message: COMPATIBILITY_MESSAGES.OK,
    detail: 'Destination responded cleanly and can be displayed via LinkLite URL masking.'
  };
}

function rewriteAssetUrl(rawRef, baseUrl, code, baseDomain) {
  if (!rawRef) return rawRef;

  const trimmed = rawRef
    .trim()
    .replace(/&amp;/gi, '&')
    .replace(/&#0*38;/gi, '&')
    .replace(/&#x0*26;/gi, '&');

  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(data:|blob:|javascript:|mailto:|tel:)/i.test(trimmed) ||
    trimmed.startsWith('/_proxy/')
  ) {
    return rawRef;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);

    if (
      !['http:', 'https:'].includes(resolved.protocol) ||
      resolved.username ||
      resolved.password ||
      (resolved.port && !['80', '443'].includes(resolved.port))
    ) {
      return rawRef;
    }

    if (isSameSiteDomain(resolved.hostname, baseDomain)) {
      return `/_proxy/${encodeURIComponent(code)}?url=${encodeURIComponent(resolved.href)}`;
    }

    return resolved.href;
  } catch {
    return rawRef;
  }
}
function rewriteSrcset(srcsetVal, baseUrl, code, baseDomain) {
  return srcsetVal
    .split(',')
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (!parts[0]) return entry;
      parts[0] = rewriteAssetUrl(parts[0], baseUrl, code, baseDomain);
      return parts.join(' ');
    })
    .join(', ');
}

function rewriteCss(cssText, baseUrl, code, baseDomain) {
  let out = cssText.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi, (match, quote, ref) => {
    const rewritten = rewriteAssetUrl(ref, baseUrl, code, baseDomain);
    return `url(${quote || '"'}${rewritten}${quote || '"'})`;
  });

  out = out.replace(/@import\s+(['"])([^'"]+)\1/gi, (match, quote, ref) => {
    const rewritten = rewriteAssetUrl(ref, baseUrl, code, baseDomain);
    return `@import ${quote}${rewritten}${quote}`;
  });

  return out;
}

function buildProxyShim(finalUrl, code, baseDomain) {
  const parsed = new URL(finalUrl);
  const safeCode = JSON.stringify(code);
  const safeOrigin = JSON.stringify(parsed.origin);
  const safeFinalUrl = JSON.stringify(finalUrl);
  const safeBaseDomain = JSON.stringify(baseDomain);

  return `<script data-linklite-shim="true">
(function() {
  var CODE = ${safeCode};
  var UPSTREAM_ORIGIN = ${safeOrigin};
  var FINAL_URL = ${safeFinalUrl};
  var BASE_DOMAIN = ${safeBaseDomain};
  var SHORT_PATH = '/' + encodeURIComponent(CODE);

  function isSameSite(host) {
    if (!host) return false;
    var h = host.toLowerCase().replace(/^www\\./, '');
    return h === BASE_DOMAIN || h.endsWith('.' + BASE_DOMAIN);
  }

  function toProxyUrl(input) {
    if (!input || typeof input !== 'string') return input;
    var trimmed = input.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('data:') || trimmed.startsWith('blob:') ||
        trimmed.startsWith('javascript:') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:') ||
        trimmed.indexOf('/_proxy/') !== -1) {
      return input;
    }
    try {
      var base = trimmed.startsWith('/') ? UPSTREAM_ORIGIN : FINAL_URL;
      var resolved = new URL(trimmed, base);
      if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') && isSameSite(resolved.hostname)) {
        return '/_proxy/' + encodeURIComponent(CODE) + '?url=' + encodeURIComponent(resolved.href);
      }
      return resolved.href;
    } catch (e) {
      return input;
    }
  }

  // 1. Intercept fetch()
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function(resource, init) {
      try {
        if (typeof resource === 'string') {
          resource = toProxyUrl(resource);
        } else if (resource && typeof resource.url === 'string') {
          var proxied = toProxyUrl(resource.url);
          if (proxied !== resource.url) {
            resource = new Request(proxied, resource);
          }
        }
      } catch (e) {}
      return origFetch.call(this, resource, init);
    };
  }

  // 2. Intercept XMLHttpRequest.open()
  if (window.XMLHttpRequest) {
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url) {
      try {
        if (typeof url === 'string') {
          arguments[1] = toProxyUrl(url);
        }
      } catch (e) {}
      return origOpen.apply(this, arguments);
    };
  }

  // 3. Intercept dynamic script/link/img src & href assignments
  function hookProp(Ctor, prop) {
    if (!Ctor || !Ctor.prototype) return;
    var desc = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
    if (!desc || !desc.set || !desc.get) return;
    Object.defineProperty(Ctor.prototype, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: function() { return desc.get.call(this); },
      set: function(val) { return desc.set.call(this, toProxyUrl(val)); }
    });
  }
  hookProp(window.HTMLScriptElement, 'src');
  hookProp(window.HTMLLinkElement, 'href');
  hookProp(window.HTMLImageElement, 'src');

  // 3b. Intercept setAttribute for src/href/poster/data-src/action
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    try {
      if (typeof name === 'string' && typeof value === 'string') {
        var lower = name.toLowerCase();
        if (lower === 'src' || lower === 'href' || lower === 'poster' || lower === 'data-src' || lower === 'action') {
          value = toProxyUrl(value);
        }
      }
    } catch (e) {}
    return origSetAttr.call(this, name, value);
  };

  // 3c. Intercept FontFace url(...) sources
  if (window.FontFace) {
    var OrigFontFace = window.FontFace;
    window.FontFace = function(family, source, descriptors) {
      try {
        if (typeof source === 'string') {
          source = source.replace(/url\\(\\s*(['"]?)([^)'"\\s]+)\\1\\s*\\)/gi, function(m, q, ref) {
            return 'url(' + (q || '"') + toProxyUrl(ref) + (q || '"') + ')';
          });
        }
      } catch (e) {}
      return new OrigFontFace(family, source, descriptors);
    };
    window.FontFace.prototype = OrigFontFace.prototype;
  }

  // 4. Intercept clicks on dynamically generated <a> links so internal navigation stays inside proxy
  document.addEventListener('click', function(e) {
    var anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!anchor) return;
    var rawHref = anchor.getAttribute('href');
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
    var proxied = toProxyUrl(rawHref);
    if (proxied && proxied.indexOf('/_proxy/') !== -1 && rawHref.indexOf('/_proxy/') === -1) {
      e.preventDefault();
      window.location.assign(proxied);
    }
  }, true);

  // 5. Intercept window.open for same-site URLs
  if (window.open) {
    var origWinOpen = window.open;
    window.open = function(url, target, features) {
      if (typeof url === 'string') url = toProxyUrl(url);
      return origWinOpen.call(this, url, target, features);
    };
  }

  // 6. Preserve shortened URL in browser address bar on SPA history mutations
  if (window.history) {
    var origPush = history.pushState;
    var origReplace = history.replaceState;
    history.pushState = function(state, title, url) {
      return origPush.call(this, state, title, SHORT_PATH);
    };
    history.replaceState = function(state, title, url) {
      return origReplace.call(this, state, title, SHORT_PATH);
    };
  }

  // 7. Client-side critical resource failure & blank-page fallback to original URL (no loop)
  var failedStylesheets = 0;
  var failedScripts = 0;
  var fallbackTriggered = false;

  function triggerOriginalFallback() {
    if (fallbackTriggered) return;
    if (!FINAL_URL || !/^https?:\\/\\//i.test(FINAL_URL)) return;
    try {
      if (new URL(FINAL_URL).origin === window.location.origin) return;
    } catch (e) { return; }
    fallbackTriggered = true;
    // window.location.replace(FINAL_URL);
  }

  window.addEventListener('error', function(e) {
    var t = e && e.target;
    if (!t || !t.tagName) return;
    var tag = t.tagName.toUpperCase();
    if (tag === 'LINK' && t.rel && t.rel.toLowerCase() === 'stylesheet') {
      failedStylesheets++;
    } else if (tag === 'SCRIPT') {
      failedScripts++;
    }
  }, true);

  window.addEventListener('DOMContentLoaded', function() {
    setTimeout(function() {
      var textLen = document.body && document.body.innerText ? document.body.innerText.trim().length : 0;
      var imgCount = document.images ? document.images.length : 0;
      var isBlank = textLen < 20 && imgCount === 0;
      var criticalResourcesBroken = (failedStylesheets >= 2 && document.styleSheets.length === 0) || failedScripts >= 4;
      if (isBlank || criticalResourcesBroken) {
        triggerOriginalFallback();
      }
    }, 3500);
  });
})();
</script>`;
}

function rewriteHtmlTagAttributes(tagHtml, finalUrl, code, baseDomain) {
  let out = tagHtml;

  // Strip integrity="..." on rewritten tags so CSS/JS rewriting never triggers SRI mismatch
  if (/\bintegrity\s*=/i.test(out)) {
    out = out.replace(/\s*\bintegrity\s*=\s*(["'])[^"']*\1/gi, '');
  }

  out = out.replace(
    /(\b(?:src|poster|data-src)\s*=\s*)(["'])([^"']+)\2/gi,
    (m, prefix, quote, ref) => `${prefix}${quote}${rewriteAssetUrl(ref, finalUrl, code, baseDomain)}${quote}`
  );

  out = out.replace(
    /(\bsrcset\s*=\s*)(["'])([^"']+)\2/gi,
    (m, prefix, quote, val) => `${prefix}${quote}${rewriteSrcset(val, finalUrl, code, baseDomain)}${quote}`
  );

  if (/^<(?:link|a|area)\b/i.test(out) && !/\brel\s*=\s*["']?(?:preconnect|dns-prefetch)\b/i.test(out)) {
    out = out.replace(
      /(\bhref\s*=\s*)(["'])([^"']+)\2/gi,
      (m, prefix, quote, ref) => `${prefix}${quote}${rewriteAssetUrl(ref, finalUrl, code, baseDomain)}${quote}`
    );
  }

  if (/^<form\b/i.test(out)) {
    out = out.replace(
      /(\baction\s*=\s*)(["'])([^"']+)\2/gi,
      (m, prefix, quote, ref) => `${prefix}${quote}${rewriteAssetUrl(ref, finalUrl, code, baseDomain)}${quote}`
    );
  }

  out = out.replace(
    /(\bstyle\s*=\s*)(["'])([^"']+)\2/gi,
    (m, prefix, quote, cssVal) => `${prefix}${quote}${rewriteCss(cssVal, finalUrl, code, baseDomain)}${quote}`
  );

  return out;
}

function rewriteHtml(htmlText, finalUrl, code) {
  const parsedFinal = new URL(finalUrl);
  const baseDomain = getBaseDomain(parsedFinal.hostname);

  const tokens = htmlText.split(/(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>)/gi);

  const rebuilt = tokens.map((part) => {
    if (/^<script\b/i.test(part)) {
      return part.replace(/^<script\b[^>]*>/i, (openTag) =>
        rewriteHtmlTagAttributes(openTag, finalUrl, code, baseDomain)
      );
    }
    if (/^<style\b/i.test(part)) {
      return part.replace(
        /^(<style\b[^>]*>)([\s\S]*?)(<\/style>)$/i,
        (m, openTag, cssContent, closeTag) =>
          `${openTag}${rewriteCss(cssContent, finalUrl, code, baseDomain)}${closeTag}`
      );
    }

    return part.replace(/<[^>]+>/g, (tag) => {
      if (tag.startsWith('<!--') || tag.startsWith('</') || tag.startsWith('<!')) {
        return tag;
      }
      return rewriteHtmlTagAttributes(tag, finalUrl, code, baseDomain);
    });
  }).join('');

  let out = rebuilt.replace(/<base\b[^>]*>/gi, '');
  const shim = buildProxyShim(finalUrl, code, baseDomain);

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n  ${shim}`);
  } else {
    out = `${shim}\n${out}`;
  }

  return out;
}

function applySafeResponseHeaders(res, upstreamHeaders) {
  upstreamHeaders.forEach((value, key) => {
    if (!STRIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) {
      res.setHeader(key, value);
    }
  });
}

module.exports = {
  COMPATIBILITY_MESSAGES,
  getBaseDomain,
  isSameSiteDomain,
  extractUpstreamCookies,
  forwardScopedCookies,
  fetchWithSsrfGuard,
  analyzeUpstreamCompatibility,
  rewriteCss,
  rewriteHtml,
  applySafeResponseHeaders
};
