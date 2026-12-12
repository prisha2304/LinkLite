const express = require('express');
const { verifyUnlockToken } = require('../middleware/auth');
const urlService = require('../services/urlService');

const {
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
} = require('../utils/proxyHelper');

const router = express.Router();

function parseUserAgent(ua = '') {
  let browser = 'Other';

  if (/Edg/i.test(ua)) browser = 'Edge';
  else if (/Chrome/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Opera|OPR/i.test(ua)) browser = 'Opera';

  let device = 'Desktop';

  if (/iPad|Tablet/i.test(ua)) device = 'Tablet';
  else if (/Mobile|Android|iPhone/i.test(ua)) device = 'Mobile';

  return { browser, device };
}

function renderStatusPage(res, statusCode, title, message) {
  return res.status(statusCode).send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title} - LinkLite</title>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: #f8fafc;
            color: #1e293b;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            padding: 1rem;
          }
          .card {
            background: white;
            border: 1px solid #e2e8f0;
            border-radius: 12px;
            padding: 2rem;
            max-width: 460px;
            width: 100%;
            text-align: center;
            box-shadow: 0 4px 6px rgba(0,0,0,0.05);
          }
          h1 { color: #dc2626; font-size: 1.5rem; }
          p { color: #64748b; line-height: 1.6; }
          a {
            display: inline-block;
            background: #2563eb;
            color: white;
            text-decoration: none;
            padding: 0.65rem 1.25rem;
            border-radius: 8px;
            font-weight: 600;
          }
          a:hover { background: #1d4ed8; }
        </style>
      </head>
      <body>
        <div class="card">
          <h1>${title}</h1>
          <p>${message}</p>
          <a href="/">Go to LinkLite Homepage</a>
        </div>
      </body>
    </html>
  `);
}

// Detect CSS even when the upstream server incorrectly labels it.
function isCssAsset(req, finalUrl, contentType) {
  let parsedUrl;

  try {
    parsedUrl = new URL(finalUrl);
  } catch {
    return false;
  }

  const accept = String(req.headers.accept || '').toLowerCase();

  return (
    contentType.includes('text/css') ||
    accept.includes('text/css') ||
    parsedUrl.pathname.toLowerCase().endsWith('.css') ||
    parsedUrl.searchParams.get('only') === 'styles'
  );
}

// Allow original-site assets and narrowly scoped trusted CDNs.
function isAllowedProxyAssetHost(sourceHost, targetHost, baseDomain) {
  const source = String(sourceHost || '').toLowerCase();
  const target = String(targetHost || '').toLowerCase();

  const isWikipediaSource =
    source === 'wikipedia.org' ||
    source.endsWith('.wikipedia.org');

  const isWikimediaSource =
    source === 'wikimedia.org' ||
    source.endsWith('.wikimedia.org');

  const isMongoDbSource =
    source === 'mongodb.com' ||
    source.endsWith('.mongodb.com');

  const isWikipediaOrWikimediaAsset =
    (isWikipediaSource || isWikimediaSource) &&
    (
      target === 'wikipedia.org' ||
      target.endsWith('.wikipedia.org') ||
      target === 'wikimedia.org' ||
      target.endsWith('.wikimedia.org')
    );

  const isMongoDbCdnAsset =
    isMongoDbSource &&
    (
      target === 'assets.mongodb-cdn.com' ||
      target.endsWith('.assets.mongodb-cdn.com')
    );

  return (
    isSameSiteDomain(target, baseDomain) ||
    isWikipediaOrWikimediaAsset ||
    isMongoDbCdnAsset
  );
}

// Scoped reverse proxy for assets, HTML navigation and API calls.
router.all('/_proxy/:code', async (req, res) => {
  try {
    const code = req.params.code;
    const targetUrl = req.query.url ? String(req.query.url) : '';

    if (!targetUrl) {
      return res.status(400).send('Missing target asset URL.');
    }

    const { link } = await urlService.getUrlByCode(code);

    if (!link || !link.isActive) {
      return res.status(403).send('Short link is inactive or does not exist.');
    }

    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return res.status(410).send('Short link has expired.');
    }

    let parsedTarget;
    let parsedOrigin;

    try {
      parsedTarget = new URL(targetUrl);
      parsedOrigin = new URL(link.originalUrl);
    } catch {
      return res.status(400).send('Invalid asset URL.');
    }

    const baseDomain = getBaseDomain(parsedOrigin.hostname);
    const sourceHost = parsedOrigin.hostname.toLowerCase();
    const targetHost = parsedTarget.hostname.toLowerCase();

    if (
      !['http:', 'https:'].includes(parsedTarget.protocol) ||
      parsedTarget.username ||
      parsedTarget.password ||
      (parsedTarget.port && !['80', '443'].includes(parsedTarget.port)) ||
      !isAllowedProxyAssetHost(sourceHost, targetHost, baseDomain)
    ) {
      return res.status(403).send('Asset domain is not permitted.');
    }

    const upstreamCookie = extractUpstreamCookies(req.cookies, code);

    const reqBody =
      req.method !== 'GET' &&
        req.method !== 'HEAD' &&
        req.body &&
        Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : undefined;

    const { response: upstreamRes, finalUrl } =
      await fetchWithSsrfGuard(targetUrl, req.headers, {
        method: req.method,
        body: reqBody,
        upstreamCookie
      });

    // Validate redirect destination as well.
    const finalParsedUrl = new URL(finalUrl);

    if (
      !isAllowedProxyAssetHost(
        sourceHost,
        finalParsedUrl.hostname,
        baseDomain
      )
    ) {
      return res.status(403).send('Redirected asset domain is not permitted.');
    }

    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, code);

    const contentType =
      (upstreamRes.headers.get('content-type') || '').toLowerCase();

    if (isCssAsset(req, finalUrl, contentType)) {
      const cssText = await upstreamRes.text();
      const finalBaseDomain = getBaseDomain(finalParsedUrl.hostname);

      res.setHeader('Content-Type', 'text/css; charset=utf-8');

      return res.status(upstreamRes.status).send(
        rewriteCss(cssText, finalUrl, code, finalBaseDomain)
      );
    }

    if (contentType.includes('text/html')) {
      const htmlText = await upstreamRes.text();

      res.setHeader('Content-Type', 'text/html; charset=utf-8');

      return res.status(upstreamRes.status).send(
        rewriteHtml(htmlText, finalUrl, code)
      );
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());

    return res.status(upstreamRes.status).send(buffer);

  } catch (err) {
    return res.status(502).send(`Asset proxy error: ${err.message}`);
  }
});

// Hybrid masked reverse proxy + automatic 302 fallback.
router.get('/:code', async (req, res, next) => {
  try {
    const code = req.params.code;

    if (urlService.RESERVED_SLUGS.includes(code.toLowerCase())) {
      return next();
    }

    const { link } = await urlService.getUrlByCode(code);

    if (!link) {
      return renderStatusPage(
        res,
        404,
        '404 - Link Not Found',
        'The short link you requested does not exist or has been deleted.'
      );
    }

    if (!link.isActive) {
      return renderStatusPage(
        res,
        403,
        'Link Disabled',
        'This short link has been disabled by its owner and is currently inactive.'
      );
    }

    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return renderStatusPage(
        res,
        410,
        'Link Expired',
        `This link expired on ${new Date(link.expiryDate).toLocaleDateString()} and can no longer be accessed.`
      );
    }

    if (link.maxClicks && link.clicks >= link.maxClicks) {
      return renderStatusPage(
        res,
        410,
        'Click Limit Reached',
        `This link was configured with a maximum limit of ${link.maxClicks} click(s), which has now been exhausted.`
      );
    }

    if (link.isOneTime && link.isUsed) {
      return renderStatusPage(
        res,
        410,
        'One-Time Link Used',
        'This is a one-time use link that has already been accessed and is now expired.'
      );
    }

    // Password protection.
    if (link.isPasswordProtected) {
      const queryPassword = req.query.pwd;
      const unlockCookie = req.cookies
        ? req.cookies[`ll_unlock_${code}`]
        : null;

      const hasValidQuery = queryPassword &&
        urlService.verifyPassword(
          queryPassword,
          link.passwordHash,
          link.passwordSalt
        );

      const hasValidCookie = unlockCookie &&
        verifyUnlockToken(unlockCookie, code);

      if (hasValidCookie) {
        res.setHeader(
          'Set-Cookie',
          `ll_unlock_${encodeURIComponent(code)}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
        );
      } else if (!hasValidQuery) {
        return res.status(200).send(`
          <!DOCTYPE html>
          <html lang="en">
            <head>
              <meta charset="UTF-8">
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <title>Password Required - LinkLite</title>
              <style>
                body {
                  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                  background: #f8fafc;
                  color: #1e293b;
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  min-height: 100vh;
                  margin: 0;
                  padding: 1rem;
                }
                .card {
                  background: white;
                  border: 1px solid #e2e8f0;
                  border-radius: 12px;
                  padding: 2rem;
                  max-width: 420px;
                  width: 100%;
                  box-shadow: 0 4px 6px rgba(0,0,0,0.05);
                }
                h1 {
                  color: #0f172a;
                  font-size: 1.4rem;
                  margin-bottom: 0.5rem;
                  text-align: center;
                }
                p {
                  color: #64748b;
                  font-size: 0.95rem;
                  text-align: center;
                  margin-bottom: 1.5rem;
                }
                .form-group { margin-bottom: 1rem; }
                input {
                  width: 100%;
                  box-sizing: border-box;
                  padding: 0.75rem 1rem;
                  font-size: 1rem;
                  border: 1.5px solid #cbd5e1;
                  border-radius: 8px;
                  outline: none;
                }
                input:focus { border-color: #2563eb; }
                button {
                  width: 100%;
                  background: #2563eb;
                  color: white;
                  border: none;
                  padding: 0.85rem;
                  border-radius: 8px;
                  font-size: 1rem;
                  font-weight: 600;
                  cursor: pointer;
                }
                button:hover { background: #1d4ed8; }
                .error {
                  color: #dc2626;
                  background: #fee2e2;
                  padding: 0.65rem;
                  border-radius: 6px;
                  font-size: 0.9rem;
                  margin-bottom: 1rem;
                  display: none;
                }
              </style>
            </head>
            <body>
              <div class="card">
                <h1>🔐 Password Protected Link</h1>
                <p>The creator of this link has protected it with a password. Enter it below to proceed:</p>

                <div id="err-box" class="error"></div>

                <form id="pwd-form">
                  <div class="form-group">
                    <input
                      type="password"
                      id="pwd"
                      placeholder="Enter link password..."
                      required
                      autofocus
                    >
                  </div>
                  <button type="submit" id="submit-btn">Unlock &amp; Visit</button>
                </form>
              </div>

              <script>
                document.getElementById('pwd-form').addEventListener('submit', async (e) => {
                  e.preventDefault();

                  const pwd = document.getElementById('pwd').value;
                  const errBox = document.getElementById('err-box');
                  const btn = document.getElementById('submit-btn');

                  btn.disabled = true;
                  btn.textContent = 'Verifying...';
                  errBox.style.display = 'none';

                  try {
                    const res = await fetch('/api/urls/${encodeURIComponent(code)}/verify-password', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ password: pwd })
                    });

                    const data = await res.json();

                    if (!res.ok) {
                      errBox.textContent = data.error || 'Incorrect password.';
                      errBox.style.display = 'block';
                      btn.disabled = false;
                      btn.textContent = 'Unlock & Visit';
                      return;
                    }

                    window.location.reload();
                  } catch {
                    errBox.textContent = 'Network error while verifying password.';
                    errBox.style.display = 'block';
                    btn.disabled = false;
                    btn.textContent = 'Unlock & Visit';
                  }
                });
              </script>
            </body>
          </html>
        `);
      }
    }

    const { browser, device } = parseUserAgent(
      req.headers['user-agent']
    );

    const reqInfo = {
      referrer: req.headers['referer'] ||
        req.headers['referrer'] ||
        'Direct / None',
      browser,
      device
    };

    // Attempt 1: reverse-proxy masking.
    let upstreamRes;
    let finalUrl;

    try {
      const upstreamCookie = extractUpstreamCookies(
        req.cookies,
        link.code
      );

      const fetched = await fetchWithSsrfGuard(
        link.originalUrl,
        req.headers,
        { upstreamCookie }
      );

      upstreamRes = fetched.response;
      finalUrl = fetched.finalUrl;

    } catch (proxyErr) {
      if (proxyErr.isSsrf) {
        return renderStatusPage(
          res,
          403,
          'Restricted Destination Blocked',
          proxyErr.message
        );
      }

      if (urlService.isValidUrl(link.originalUrl)) {
        await urlService.recordVisit(link, reqInfo);
        return res.redirect(302, link.originalUrl);
      }

      return renderStatusPage(
        res,
        502,
        'Destination Temporarily Unavailable',
        `${COMPATIBILITY_MESSAGES.UNAVAILABLE} (${proxyErr.message})`
      );
    }

    const contentType =
      (upstreamRes.headers.get('content-type') || '').toLowerCase();

    const textBody =
      contentType.includes('text/html') ||
        contentType.includes('text/css')
        ? await upstreamRes.text()
        : null;

    const compat = analyzeUpstreamCompatibility(
      upstreamRes.status,
      finalUrl,
      contentType,
      textBody || ''
    );

    if (!compat.compatible) {
      if (urlService.isValidUrl(link.originalUrl)) {
        await urlService.recordVisit(link, reqInfo);
        return res.redirect(302, link.originalUrl);
      }

      return renderStatusPage(
        res,
        compat.code === 'REQUIRES_SESSION' ? 401 : 502,
        compat.title,
        `${compat.message} ${compat.detail}`
      );
    }

    await urlService.recordVisit(link, reqInfo);

    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, link.code);

    if (contentType.includes('text/html')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');

      return res.status(upstreamRes.status).send(
        rewriteHtml(textBody, finalUrl, link.code)
      );
    }

    if (contentType.includes('text/css')) {
      const finalBaseDomain = getBaseDomain(
        new URL(finalUrl).hostname
      );

      res.setHeader('Content-Type', 'text/css; charset=utf-8');

      return res.status(upstreamRes.status).send(
        rewriteCss(textBody, finalUrl, link.code, finalBaseDomain)
      );
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());

    return res.status(upstreamRes.status).send(buffer);

  } catch (err) {
    next(err);
  }
});

// Referer-scoped sub-path proxy fallback for compiled JS/CSS assets.
router.use(async (req, res, next) => {
  try {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/uploads/') ||
      req.path.startsWith('/_proxy/')
    ) {
      return next();
    }

    const referer = req.headers.referer || '';

    if (!referer) return next();

    let refUrl;

    try {
      refUrl = new URL(referer);
    } catch {
      return next();
    }

    let code = null;

    const proxyMatch = refUrl.pathname.match(/^\/_proxy\/([^/]+)/);

    if (proxyMatch) {
      code = decodeURIComponent(proxyMatch[1]);
    } else {
      const segs = refUrl.pathname.split('/').filter(Boolean);

      if (
        segs.length === 1 &&
        !urlService.RESERVED_SLUGS.includes(segs[0].toLowerCase())
      ) {
        code = decodeURIComponent(segs[0]);
      }
    }

    if (!code) return next();

    const { link } = await urlService.getUrlByCode(code);

    if (!link || !link.isActive) return next();

    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return next();
    }

    const originalUrl = new URL(link.originalUrl);

    const targetUrl = new URL(
      req.originalUrl,
      originalUrl.origin
    ).href;

    // Only proxy same-origin paths in this fallback handler.
    const parsedTarget = new URL(targetUrl);

    if (
      parsedTarget.hostname.toLowerCase() !==
      originalUrl.hostname.toLowerCase()
    ) {
      return next();
    }

    const upstreamCookie = extractUpstreamCookies(
      req.cookies,
      code
    );

    const { response: upstreamRes, finalUrl } =
      await fetchWithSsrfGuard(targetUrl, req.headers, {
        method: req.method,
        upstreamCookie
      });

    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, code);

    const contentType =
      (upstreamRes.headers.get('content-type') || '').toLowerCase();

    if (isCssAsset(req, finalUrl, contentType)) {
      const cssText = await upstreamRes.text();
      const finalBaseDomain = getBaseDomain(
        new URL(finalUrl).hostname
      );

      res.setHeader('Content-Type', 'text/css; charset=utf-8');

      return res.status(upstreamRes.status).send(
        rewriteCss(cssText, finalUrl, code, finalBaseDomain)
      );
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());

    return res.status(upstreamRes.status).send(buffer);

  } catch {
    return next();
  }
});

module.exports = router;