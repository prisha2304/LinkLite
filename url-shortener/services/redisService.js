const { createClient } = require('redis');
const env = require('../config/env');
const { logger } = require('../config/logger');

const URL_CACHE_TTL_SEC = 300; // 5 minutes
const ANALYTICS_CACHE_TTL_SEC = 60; // 1 minute

class RedisService {
  constructor() {
    this.client = null;
    this.connected = false;
    this.connecting = false;
    this.lastError = null;
  }

  async connect() {
    if (!env.REDIS_URL) {
      logger.info('REDIS_URL not configured; running in MongoDB-only mode (caching disabled).');
      return false;
    }

    if (this.connected || this.connecting) {
      return this.connected;
    }

    this.connecting = true;
    try {
      this.client = createClient({
        url: env.REDIS_URL,
        socket: {
          connectTimeout: 3000,
          reconnectStrategy: (retries) => {
            if (retries > 3) {
              logger.warn('Redis reconnect limit reached; continuing with MongoDB fallback.');
              return false;
            }
            return Math.min(retries * 500, 2000);
          }
        }
      });

      this.client.on('ready', () => {
        this.connected = true;
        this.lastError = null;
        logger.info('Redis cache connected and ready.');
      });

      this.client.on('error', (err) => {
        this.connected = false;
        this.lastError = err.message;
        logger.warn('Redis error (graceful fallback active)', { error: err.message });
      });

      this.client.on('end', () => {
        this.connected = false;
      });

      await this.client.connect();
      this.connected = true;
      return true;
    } catch (err) {
      this.connected = false;
      this.lastError = err.message;
      logger.warn('Redis unavailable at startup; LinkLite will operate using MongoDB.', {
        error: err.message
      });
      return false;
    } finally {
      this.connecting = false;
    }
  }

  isAvailable() {
    return Boolean(this.client && this.connected);
  }

  async getJson(key) {
    if (!this.isAvailable()) return null;
    try {
      const raw = await this.client.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      logger.warn('Redis GET failed; falling back to MongoDB', { key, error: err.message });
      return null;
    }
  }

  async setJson(key, value, ttlSeconds = URL_CACHE_TTL_SEC) {
    if (!this.isAvailable()) return false;
    try {
      await this.client.set(key, JSON.stringify(value), { EX: ttlSeconds });
      return true;
    } catch (err) {
      logger.warn('Redis SET failed', { key, error: err.message });
      return false;
    }
  }

  async del(...keys) {
    if (!this.isAvailable() || keys.length === 0) return false;
    try {
      await this.client.del(keys);
      return true;
    } catch (err) {
      logger.warn('Redis DEL failed', { keys, error: err.message });
      return false;
    }
  }

  // --- Domain-Specific Cache Helpers ---

  urlKey(code) {
    return `url:code:${code}`;
  }

  userAnalyticsKey(userId) {
    return `analytics:user:${userId}`;
  }

  adminAnalyticsKey() {
    return 'analytics:admin:platform';
  }

  async getCachedUrl(code) {
    return this.getJson(this.urlKey(code));
  }

  /**
   * Write-Through helper: caches sanitized/lean Url document with TTL.
   */
  async cacheUrl(urlDoc) {
    if (!urlDoc || !urlDoc.code) return false;
    const plain = urlDoc.toObject ? urlDoc.toObject() : { ...urlDoc };
    return this.setJson(this.urlKey(plain.code), plain, URL_CACHE_TTL_SEC);
  }

  /**
   * Cache Invalidation helper: removes URL cache and affected analytics summaries.
   */
  async invalidateUrl(code, userId = null) {
    const keys = [this.urlKey(code), this.adminAnalyticsKey()];
    if (userId) {
      keys.push(this.userAnalyticsKey(String(userId)));
    }
    return this.del(...keys);
  }

  async getUserAnalytics(userId) {
    if (!userId) return null;
    return this.getJson(this.userAnalyticsKey(String(userId)));
  }

  async cacheUserAnalytics(userId, data) {
    if (!userId) return false;
    return this.setJson(this.userAnalyticsKey(String(userId)), data, ANALYTICS_CACHE_TTL_SEC);
  }

  async getAdminAnalytics() {
    return this.getJson(this.adminAnalyticsKey());
  }

  async cacheAdminAnalytics(data) {
    return this.setJson(this.adminAnalyticsKey(), data, ANALYTICS_CACHE_TTL_SEC);
  }

  async getHealth() {
    if (!env.REDIS_URL) {
      return { status: 'disabled', fallback: 'mongodb' };
    }
    if (!this.isAvailable()) {
      return {
        status: 'unavailable',
        fallback: 'mongodb',
        lastError: this.lastError || 'Not connected'
      };
    }
    try {
      const pong = await this.client.ping();
      return { status: pong === 'PONG' ? 'connected' : 'degraded' };
    } catch (err) {
      return { status: 'unavailable', fallback: 'mongodb', lastError: err.message };
    }
  }

  /**
   * Read-only diagnostic inspection of url:code:* keys using non-blocking SCAN.
   * Returns only key name, Redis data type, and remaining TTL (never values or secrets).
   */
  async inspectCachedUrlKeys({ limit = 100 } = {}) {
    if (!this.isAvailable()) {
      return { available: false, keys: [], count: 0, truncated: false };
    }

    const maxKeys = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
    const keys = [];
    let truncated = false;

    try {
      for await (const batch of this.client.scanIterator({ MATCH: 'url:code:*', COUNT: 50 })) {
        const keyList = Array.isArray(batch) ? batch : [batch];
        for (const key of keyList) {
          if (typeof key !== 'string' || !key.startsWith('url:code:')) continue;
          if (keys.length >= maxKeys) {
            truncated = true;
            break;
          }
          const [type, ttlSeconds] = await Promise.all([
            this.client.type(key),
            this.client.ttl(key)
          ]);
          keys.push({ key, type, ttlSeconds });
        }
        if (truncated) break;
      }
      return { available: true, keys, count: keys.length, truncated };
    } catch (err) {
      logger.warn('Redis diagnostic SCAN failed', { error: err.message });
      throw err;
    }
  }

  async disconnect() {
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        // Ignore quit errors on shutdown
      }
      this.connected = false;
    }
  }
}

module.exports = new RedisService();
