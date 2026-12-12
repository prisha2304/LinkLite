const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';

function validateEnv() {
  const missing = [];
  if (!process.env.MONGODB_URI) {
    missing.push('MONGODB_URI');
  }

  if (isProduction && !process.env.JWT_SECRET) {
    missing.push('JWT_SECRET');
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
      `Please configure them in your .env file or cloud environment settings (see .env.example).`
    );
  }

  if (!process.env.JWT_SECRET) {
    console.warn(
      '[env] Warning: JWT_SECRET is not set; using development fallback secret. Set JWT_SECRET in production.'
    );
  }
}

const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');
const apiBaseUrl = (process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

const allowedOrigins = Array.from(
  new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    clientUrl,
    apiBaseUrl
  ].filter(Boolean))
);

module.exports = {
  validateEnv,
  NODE_ENV,
  isProduction,
  PORT: parseInt(process.env.PORT || '3000', 10),
  MONGODB_URI: process.env.MONGODB_URI,
  JWT_SECRET: process.env.JWT_SECRET || 'linklite-super-secret-jwt-key-2026',
  REDIS_URL: process.env.REDIS_URL || '',
  CLIENT_URL: clientUrl,
  API_BASE_URL: apiBaseUrl,
  BASE_URL: process.env.BASE_URL ? process.env.BASE_URL.replace(/\/+$/, '') : '',
  ALLOWED_ORIGINS: allowedOrigins,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || ''
};
