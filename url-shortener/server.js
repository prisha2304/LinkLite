// LinkLite - Modular Full-Stack URL Shortener, Hybrid Reverse Proxy & API Gateway
// Built with Node.js, Express.js, MongoDB Atlas, Redis, Winston, Morgan, JWT & React

const path = require('path');
const express = require('express');
const env = require('./config/env');

// Validate required environment variables at startup
env.validateEnv();

const connectDB = require('./config/db');
const { logger, morganMiddleware } = require('./config/logger');
const { getSystemHealth } = require('./config/serviceRegistry');
const redisService = require('./services/redisService');
const { authenticateUser } = require('./middleware/auth');
const requestContext = require('./middleware/requestContext');
const { getLocalIpAddress } = require('./services/urlService');
const apiGateway = require('./routes/gateway');
const proxyRoutes = require('./routes/proxyRoutes');

const app = express();
const PUBLIC_DIR = path.join(__dirname, 'public');

// Trust reverse proxy headers in cloud deployments (Render, Railway, Nginx)
app.set('trust proxy', 1);

function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie;
  if (header) {
    header.split(';').forEach((pair) => {
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const key = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        try {
          cookies[key] = decodeURIComponent(val);
        } catch {
          cookies[key] = val;
        }
      }
    });
  }
  return cookies;
}

// 1. Request ID & timing context
app.use(requestContext);

// 2. CORS & Preflight handling
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && env.ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// 3. Body parsing & cookie parsing
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  req.cookies = parseCookies(req);
  next();
});

// 4. JWT Authentication Middleware (attaches req.user when valid token present)
app.use(authenticateUser);

// 5. Morgan HTTP access logging -> Winston structured JSON logger
app.use(morganMiddleware);

// 6. Static assets & uploaded avatars
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// 7. Root Health-Check Alias (for Docker / Cloud Load Balancers)
app.get('/health', async (req, res) => {
  const health = await getSystemHealth(redisService);
  return res.status(health.status === 'ok' ? 200 : 503).json(health);
});

// 8. Centralized API Gateway (/api/auth, /api/urls, /api/analytics, /api/admin, /api/health, /api/services)
app.use('/api', apiGateway);

// 9. Redirection & Reverse-Proxy Service (/_proxy/:code, /:code, Referer-scoped sub-path fallback)
app.use('/', proxyRoutes);

// 10. Centralized Structured Error Handler
app.use((err, req, res, next) => {
  logger.error('Unhandled server error', {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl,
    userId: req.user ? req.user.id : 'anonymous',
    errorName: err.name,
    errorMessage: err.message
  });

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed JSON payload.' });
  }
  if (err.name === 'ValidationError') {
    const firstMsg = Object.values(err.errors || {})[0]?.message || err.message;
    return res.status(400).json({ error: firstMsg });
  }
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    return res.status(409).json({ error: `A record with that ${field} already exists.` });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier format.' });
  }
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ error: 'Invalid authentication token.' });
  }
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Authentication token has expired. Please sign in again.' });
  }
  if (err.status || err.statusCode) {
    return res.status(err.status || err.statusCode).json({ error: err.message || 'Error processing request.' });
  }

  return res.status(500).json({ error: 'Internal server error' });
});

async function startServer() {
  await connectDB();
  await redisService.connect();

  const localIp = getLocalIpAddress();
  app.listen(env.PORT, '0.0.0.0', () => {
    logger.info('LinkLite server started', {
      port: env.PORT,
      environment: env.NODE_ENV,
      localUrl: `http://localhost:${env.PORT}`,
      networkUrl: `http://${localIp}:${env.PORT}`,
      redisConnected: redisService.isAvailable()
    });
  });
}

startServer().catch((err) => {
  logger.error('Failed to start LinkLite server', { error: err.message });
  process.exit(1);
});
