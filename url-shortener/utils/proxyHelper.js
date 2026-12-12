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

/**
 * Extracts registrable-like base domain (strips leading www.) for same-site asset scoping.
 */
function getBaseDomain(hostname) {
  return String(hostname || '').replace(/^www\./i, '').toLowerCase();
}

function isSameSiteDomain(targetHostname, baseDomain) {
  const h = getBaseDomain(targetHostname);
  return h === baseDomain || h.endsWith(`.${baseDomain}`);
}

/**
 * Extracts only the LinkLite-namespaced destination cookies for a given short code,
 * ensuring LinkLite's own jwt_token and unlock cookies are NEVER forwarded upstream.
 */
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

/**
 * Rewrites upstream Set-Cookie headers into scoped LinkLite cookies so destination
 * session behavior works without exposing LinkLite's auth cookies.
 */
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

/**
 * Fetches a URL while manually following redirects and enforcing SSRF checks on every hop.
 */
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
        throw new Error('The destination server timed out before responding.');
      }
      throw new Error(`Unable to reach destination server: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }

    // Handle 3xx redirects safely on the server so the browser address bar never changes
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

  throw new Error('Too many redirects from destination server.');
}

/**
 * Resolves a relative or same-site URL against baseUrl and routes same-site
 * assets through /_proxy/:code?url=... so CSS, JS, fonts, and images load cleanly.
 */
function rewriteAssetUrl(rawRef, baseUrl, code, baseDomain) {
  if (!rawRef) return rawRef;
  const trimmed = rawRef.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('/_proxy/')
  ) {
    return rawRef;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (
      (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
      isSameSiteDomain(resolved.hostname, baseDomain)
    ) {
      return `/_proxy/${encodeURIComponent(code)}?url=${encodeURIComponent(resolved.href)}`;
    }
    return resolved.href;
  } catch {
    return rawRef;
  }
}

/**
 * Rewrites srcset="url1 1x, url2 2x" values safely.
 */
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

/**
 * Rewrites CSS url(...) and @import references so relative or same-site fonts/images resolve via proxy.
 */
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

/**
 * Builds a lightweight client-side shim injected at the start of <head> that:
 * 1. Routes dynamic fetch() and XMLHttpRequest calls for same-site URLs through /_proxy/:code
 * 2. Routes dynamically created <script>, <link>, <img> elements through /_proxy/:code
 * 3. Preserves the shortened URL in the browser address bar when SPAs call history.pushState/replaceState
 */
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
        trimmed.startsWith('javascript:') || trimmed.indexOf('/_proxy/') !== -1) {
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

  // 3b. Intercept setAttribute for src/href/poster/data-src
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    try {
      if (typeof name === 'string' && typeof value === 'string') {
        var lower = name.toLowerCase();
        if (lower === 'src' || lower === 'href' || lower === 'poster' || lower === 'data-src') {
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
          source = source.replace(/url\(\s*(['"]?)([^)'"\s]+)\\1\s*\)/gi, function(m, q, ref) {
            return 'url(' + (q || '"') + toProxyUrl(ref) + (q || '"') + ')';
          });
        }
      } catch (e) {}
      return new OrigFontFace(family, source, descriptors);
    };
    window.FontFace.prototype = OrigFontFace.prototype;
  }

  // 4. Preserve shortened URL in browser address bar on SPA history mutations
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
})();
</script>`;
}

/**
 * Rewrites HTML tag attributes WITHOUT touching inline <script> or <style> contents.
 */
function rewriteHtmlTagAttributes(tagHtml, finalUrl, code, baseDomain) {
  let out = tagHtml;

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

  out = out.replace(
    /(\bstyle\s*=\s*)(["'])([^"']+)\2/gi,
    (m, prefix, quote, cssVal) => `${prefix}${quote}${rewriteCss(cssVal, finalUrl, code, baseDomain)}${quote}`
  );

  return out;
}

/**
 * Safely rewrites HTML documents by preserving <script> blocks intact, rewriting <style> CSS,
 * rewriting HTML element attributes, and injecting the LinkLite proxy shim + <base> tag.
 */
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

  // Remove any existing <base> (do NOT inject <base href="https://..."> as it breaks /_proxy/:code resolution!)
  let out = rebuilt.replace(/<base\b[^>]*>/gi, '');
  const shim = buildProxyShim(finalUrl, code, baseDomain);

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n  ${shim}`);
  } else {
    out = `${shim}\n${out}`;
  }

  return out;
}

/**
 * Copies safe response headers from upstream to Express response without leaking
 * cookies, security policies that break masking, or hop-by-hop headers.
 */
function applySafeResponseHeaders(res, upstreamHeaders) {
  upstreamHeaders.forEach((value, key) => {
    if (!STRIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) {
      res.setHeader(key, value);
    }
  });
}

module.exports = {
  getBaseDomain,
  isSameSiteDomain,
  extractUpstreamCookies,
  forwardScopedCookies,
  fetchWithSsrfGuard,
  rewriteCss,
  rewriteHtml,
  applySafeResponseHeaders
};
