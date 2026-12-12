const crypto = require('crypto');

/**
 * Attaches a unique requestId (honoring incoming X-Request-Id if present)
 * and sets X-Request-Id on the response for cross-module log tracing.
 */
function requestContext(req, res, next) {
  const incomingId = req.headers['x-request-id'];
  req.requestId = incomingId ? String(incomingId).slice(0, 64) : crypto.randomUUID();
  req.requestStartMs = Date.now();
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

module.exports = requestContext;
