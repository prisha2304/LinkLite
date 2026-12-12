const crypto = require('crypto');
const os = require('os');
const QRCode = require('qrcode');
const Url = require('../models/Url');
const Click = require('../models/Click');
const redisService = require('./redisService');
const env = require('../config/env');
const { logger } = require('../config/logger');

const RESERVED_SLUGS = [
  'api', 'about.html', 'contact.html', 'style.css', 'script.js',
  'favicon.ico', 'index.html', 'auth', 'analytics', 'qr',
  'manage', 'about', 'contact', 'profile', 'login', 'register',
  'dashboard', 'admin', 'unlock', 'uploads', '_proxy', 'health', 'services'
];

function hashPassword(password, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false;
  const derived = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  return derived === hash;
}

function generateShortCode() {
  return crypto.randomBytes(3).toString('hex');
}

function isValidUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeUrl(urlDoc) {
  const obj = urlDoc.toObject ? urlDoc.toObject() : { ...urlDoc };
  delete obj.passwordHash;
  delete obj.passwordSalt;
  return obj;
}

function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  let fallbackIp = null;
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (/wi-fi|wlan|eth|ethernet|en[0-9]|wl[0-9]/i.test(name)) {
          return iface.address;
        }
        if (!fallbackIp) fallbackIp = iface.address;
      }
    }
  }
  return fallbackIp || 'localhost';
}

function getBaseUrl(req) {
  if (env.BASE_URL) return env.BASE_URL;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protocol = forwardedProto || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${env.PORT}`;
  const hostname = host.split(':')[0].toLowerCase();

  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    const localIp = getLocalIpAddress();
    const port = host.includes(':') ? host.split(':')[1] : env.PORT;
    return `http://${localIp}:${port}`;
  }

  return `${protocol}://${host}`;
}

/**
 * Cache-Aside lookup for short code -> Url document.
 * Checks Redis first, falls back to MongoDB on cache miss, and caches result.
 */
async function getUrlByCode(code) {
  const cached = await redisService.getCachedUrl(code);
  if (cached) {
    // If cached record is expired, invalidate immediately
    if (cached.expiryDate && new Date(cached.expiryDate) < new Date()) {
      await redisService.invalidateUrl(code, cached.userId);
    }
    return { link: cached, cacheHit: true };
  }

  const link = await Url.findOne({ code }).lean();
  if (link) {
    await redisService.cacheUrl(link);
  }
  return { link, cacheHit: false };
}

/**
 * Atomically records a successful visit in MongoDB, logs Click, and applies
 * Write-Through / Invalidation to Redis so click counts remain exact.
 */
async function recordVisit(link, reqInfo) {
  const updateOps = { $inc: { clicks: 1 } };
  if (link.isOneTime) {
    updateOps.$set = { isUsed: true };
  }

  const updated = await Url.findByIdAndUpdate(link._id, updateOps, {
    returnDocument: 'after'
  }).lean();

  await Click.create({
    url: link._id,
    code: link.code,
    timestamp: new Date(),
    referrer: reqInfo.referrer || 'Direct / None',
    browser: reqInfo.browser || 'Other',
    device: reqInfo.device || 'Desktop',
    country: 'Local / Unknown'
  });

  if (updated) {
    if (updated.isOneTime && updated.isUsed) {
      await redisService.invalidateUrl(updated.code, updated.userId);
    } else {
      await redisService.cacheUrl(updated);
      if (updated.userId) {
        await redisService.del(redisService.userAnalyticsKey(String(updated.userId)));
      }
      await redisService.del(redisService.adminAnalyticsKey());
    }
  }

  return updated;
}

async function createShortUrl(payload, userId, requestId) {
  const rawUrl = payload.url ? String(payload.url).trim() : '';
  const customAlias = payload.customAlias ? String(payload.customAlias).trim() : '';
  const expiryDate = payload.expiryDate ? String(payload.expiryDate).trim() : null;
  const maxClicks = payload.maxClicks ? parseInt(payload.maxClicks, 10) : null;
  const linkPassword = payload.password ? String(payload.password) : '';
  const isOneTime = Boolean(payload.isOneTime);

  if (!rawUrl || !isValidUrl(rawUrl)) {
    const err = new Error('Please enter a valid HTTP or HTTPS URL.');
    err.statusCode = 400;
    throw err;
  }

  let shortCode = '';
  if (customAlias) {
    if (!/^[a-zA-Z0-9-_]{3,30}$/.test(customAlias)) {
      const err = new Error('Custom alias must be 3-30 alphanumeric characters, hyphens or underscores.');
      err.statusCode = 400;
      throw err;
    }
    if (RESERVED_SLUGS.includes(customAlias.toLowerCase())) {
      const err = new Error(`The alias "${customAlias}" is reserved. Please choose another.`);
      err.statusCode = 400;
      throw err;
    }
    const escapedAlias = customAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await Url.exists({ code: { $regex: new RegExp(`^${escapedAlias}$`, 'i') } });
    if (existing) {
      const err = new Error(`Alias "${customAlias}" is already taken. Please choose another.`);
      err.statusCode = 400;
      throw err;
    }
    shortCode = customAlias;
  } else {
    shortCode = generateShortCode();
    while (RESERVED_SLUGS.includes(shortCode) || (await Url.exists({ code: shortCode }))) {
      shortCode = generateShortCode();
    }
  }

  if (expiryDate) {
    const expTimestamp = new Date(expiryDate).getTime();
    if (isNaN(expTimestamp)) {
      const err = new Error('Invalid expiry date format.');
      err.statusCode = 400;
      throw err;
    }
    if (expTimestamp <= Date.now()) {
      const err = new Error('Expiry date must be in the future.');
      err.statusCode = 400;
      throw err;
    }
  }

  let passwordHash = null;
  let passwordSalt = null;
  if (linkPassword.trim()) {
    const hashed = hashPassword(linkPassword);
    passwordHash = hashed.hash;
    passwordSalt = hashed.salt;
  }

  const newLink = await Url.create({
    code: shortCode,
    originalUrl: rawUrl,
    expiryDate: expiryDate || null,
    maxClicks: maxClicks && maxClicks > 0 ? maxClicks : null,
    isPasswordProtected: Boolean(passwordHash),
    passwordHash,
    passwordSalt,
    isOneTime,
    isUsed: false,
    isActive: true,
    userId: userId || null
  });

  // Write-Through: populate Redis cache immediately + invalidate user analytics cache
  await redisService.cacheUrl(newLink);
  if (userId) {
    await redisService.del(redisService.userAnalyticsKey(String(userId)));
  }
  await redisService.del(redisService.adminAnalyticsKey());

  logger.info('Short URL created', {
    requestId,
    code: shortCode,
    userId: userId || 'anonymous',
    isOneTime,
    isPasswordProtected: Boolean(passwordHash)
  });

  return sanitizeUrl(newLink);
}

async function generateQr(code, req) {
  const { link } = await getUrlByCode(code);
  if (!link) {
    const err = new Error('Short URL not found');
    err.statusCode = 404;
    throw err;
  }
  const shortUrl = `${getBaseUrl(req)}/${code}`;
  const qrDataUrl = await QRCode.toDataURL(shortUrl, {
    width: 320,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' }
  });
  return { code, shortUrl, qrDataUrl };
}

module.exports = {
  RESERVED_SLUGS,
  hashPassword,
  verifyPassword,
  isValidUrl,
  sanitizeUrl,
  getBaseUrl,
  getLocalIpAddress,
  getUrlByCode,
  recordVisit,
  createShortUrl,
  generateQr
};
