const { assertSafePublicUrl } = require('./ssrfGuard');

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12000;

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
  'strict-transport-security'
]);

/**
 * Fetches a URL while manually following redirects and enforcing SSRF checks on every hop.
 */
async function fetchWithSsrfGuard(initialUrl, reqHeaders = {}) {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertSafePublicUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let upstreamRes;
    try {
      const forwardHeaders = {
        'User-Agent': reqHeaders['user-agent'] || 'Mozilla/5.0 (compatible; LinkLiteProxy/1.0)',
        Accept: reqHeaders['accept'] || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': reqHeaders['accept-language'] || 'en-US,en;q=0.9',
        'Accept-Encoding': 'identity'
      };

      upstreamRes = await fetch(currentUrl, {
        method: 'GET',
        headers: forwardHeaders,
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
 * Resolves a relative or same-origin URL against baseUrl and routes same-origin
 * assets through /_proxy/:code?url=... so CSS, JS, and images load cleanly.
 */
function rewriteAssetUrl(rawRef, baseUrl, code, allowedOrigin) {
  if (!rawRef) return rawRef;
  const trimmed = rawRef.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  ) {
    return rawRef;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.origin === allowedOrigin) {
      return `/_proxy/${encodeURIComponent(code)}?url=${encodeURIComponent(resolved.href)}`;
    }
    return resolved.href;
  } catch {
    return rawRef;
  }
}

/**
 * Rewrites CSS url(...) references so relative or same-origin fonts/images resolve via proxy.
 */
function rewriteCss(cssText, baseUrl, code, allowedOrigin) {
  return cssText.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi, (match, quote, ref) => {
    const rewritten = rewriteAssetUrl(ref, baseUrl, code, allowedOrigin);
    return `url(${quote || '"'}${rewritten}${quote || '"'})`;
  });
}

/**
 * Rewrites HTML asset attributes (src, href on link/area, poster, srcset) and injects <base>
 * for any dynamic relative requests while keeping the shortened URL in the address bar.
 */
function rewriteHtml(htmlText, finalUrl, code) {
  const parsedFinal = new URL(finalUrl);
  const allowedOrigin = parsedFinal.origin;

  // Rewrite src="..." and poster="..."
  let out = htmlText.replace(
    /(\b(?:src|poster)\s*=\s*)(["'])([^"']+)\2/gi,
    (match, prefix, quote, ref) => {
      const rewritten = rewriteAssetUrl(ref, finalUrl, code, allowedOrigin);
      return `${prefix}${quote}${rewritten}${quote}`;
    }
  );

  // Rewrite <link ... href="..."> (stylesheets, icons, preloads)
  out = out.replace(
    /(<link\b[^>]*?\bhref\s*=\s*)(["'])([^"']+)\2/gi,
    (match, prefix, quote, ref) => {
      const rewritten = rewriteAssetUrl(ref, finalUrl, code, allowedOrigin);
      return `${prefix}${quote}${rewritten}${quote}`;
    }
  );

  // Rewrite inline CSS url(...) inside <style> blocks
  out = out.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (match, openTag, cssContent, closeTag) => {
      return `${openTag}${rewriteCss(cssContent, finalUrl, code, allowedOrigin)}${closeTag}`;
    }
  );

  // Strip any existing <base> tags and inject a <base> pointing to finalUrl
  // so relative anchor links or dynamic JS fetches don't 404 against LinkLite's root
  out = out.replace(/<base\b[^>]*>/gi, '');
  const baseTag = `<base href="${finalUrl.replace(/"/g, '&quot;')}">`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n  ${baseTag}`);
  } else {
    out = `${baseTag}\n${out}`;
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
  fetchWithSsrfGuard,
  rewriteCss,
  rewriteHtml,
  applySafeResponseHeaders
};
