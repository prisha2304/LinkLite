const path = require('path');
const fs = require('fs');
const winston = require('winston');
const morgan = require('morgan');
const env = require('./env');

const LOG_DIR = path.join(__dirname, '..', 'logs');
try {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
} catch {
  // Ignore if running in read-only filesystem; Console transport still works
}

const SENSITIVE_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'passwordSalt',
  'token',
  'jwt_token',
  'authorization',
  'cookie',
  'secret'
]);

const redactSensitive = winston.format((info) => {
  const sanitized = { ...info };
  for (const key of Object.keys(sanitized)) {
    if (SENSITIVE_KEYS.has(key)) {
      sanitized[key] = '[REDACTED]';
    }
  }
  return sanitized;
});

const structuredJsonFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
  winston.format.errors({ stack: true }),
  redactSensitive(),
  winston.format.json()
);

const devConsoleFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
  winston.format.errors({ stack: true }),
  redactSensitive(),
  winston.format.json()
);

const transports = [
  new winston.transports.Console({
    format: env.isProduction ? structuredJsonFormat : devConsoleFormat
  })
];

if (fs.existsSync(LOG_DIR)) {
  transports.push(
    new winston.transports.File({
      filename: path.join(LOG_DIR, 'error.log'),
      level: 'error',
      format: structuredJsonFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 3
    }),
    new winston.transports.File({
      filename: path.join(LOG_DIR, 'combined.log'),
      format: structuredJsonFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 3
    })
  );
}

const logger = winston.createLogger({
  level: env.isProduction ? 'info' : 'debug',
  defaultMeta: {
    service: 'linklite-api-gateway',
    environment: env.NODE_ENV
  },
  transports
});

morgan.token('request-id', (req) => req.requestId || '-');
morgan.token('user-id', (req) => (req.user ? req.user.id : 'anonymous'));

const morganMiddleware = morgan(
  (tokens, req, res) =>
    JSON.stringify({
      type: 'http_access',
      requestId: tokens['request-id'](req, res),
      method: tokens.method(req, res),
      path: tokens.url(req, res),
      status: Number(tokens.status(req, res) || 0),
      durationMs: Number(tokens['response-time'](req, res) || 0),
      userId: tokens['user-id'](req, res)
    }),
  {
    stream: {
      write: (raw) => {
        try {
          const parsed = JSON.parse(raw.trim());
          logger.info('HTTP request completed', parsed);
        } catch {
          logger.info(raw.trim());
        }
      }
    }
  }
);

module.exports = {
  logger,
  morganMiddleware
};
