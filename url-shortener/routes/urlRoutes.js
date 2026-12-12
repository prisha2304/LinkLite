const express = require('express');
const Url = require('../models/Url');
const Click = require('../models/Click');
const { requireAuth, signUnlockToken } = require('../middleware/auth');
const { urlCreateRateLimiter, passwordVerifyRateLimiter } = require('../middleware/rateLimiter');
const urlService = require('../services/urlService');
const redisService = require('../services/redisService');
const { COMPATIBILITY_MESSAGES, fetchWithSsrfGuard, analyzeUpstreamCompatibility } = require('../utils/proxyHelper');
const { logger } = require('../config/logger');
const env = require('../config/env');

const router = express.Router();

// POST /api/urls -> Create a short link
router.post('/', urlCreateRateLimiter, async (req, res, next) => {
  try {
    const userId = req.user ? req.user.id : null;
    const created = await urlService.createShortUrl(req.body, userId, req.requestId);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

// GET /api/urls -> Get authenticated user's links
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const searchQuery = req.query.search ? String(req.query.search).trim() : '';
    const statusQuery = req.query.status ? String(req.query.status).trim() : 'all';
    const sortBy = req.query.sort ? String(req.query.sort).trim() : 'newest';
    const page = parseInt(req.query.page, 10);
    const limit = parseInt(req.query.limit, 10);
    const isPaginated = !isNaN(page) && page > 0 && !isNaN(limit) && limit > 0;

    const conditions = [{ userId: req.user.id }];

    if (searchQuery) {
      const escapedSearch = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escapedSearch, 'i');
      conditions.push({ $or: [{ originalUrl: searchRegex }, { code: searchRegex }] });
    }

    const now = new Date();
    if (statusQuery === 'active') {
      conditions.push({
        isActive: true,
        $or: [{ expiryDate: null }, { expiryDate: { $gt: now } }],
        $expr: {
          $and: [
            { $or: [{ $eq: ['$maxClicks', null] }, { $lt: ['$clicks', '$maxClicks'] }] },
            { $or: [{ $eq: ['$isOneTime', false] }, { $eq: ['$isUsed', false] }] }
          ]
        }
      });
    } else if (statusQuery === 'disabled') {
      conditions.push({ isActive: false });
    } else if (statusQuery === 'expired') {
      conditions.push({
        $or: [
          { expiryDate: { $lte: now } },
          { $expr: { $and: [{ $ne: ['$maxClicks', null] }, { $gte: ['$clicks', '$maxClicks'] }] } },
          { isOneTime: true, isUsed: true }
        ]
      });
    }

    const query = conditions.length === 1 ? conditions[0] : { $and: conditions };

    let sortOptions = { createdAt: -1 };
    if (sortBy === 'oldest') sortOptions = { createdAt: 1 };
    else if (sortBy === 'most-clicks') sortOptions = { clicks: -1 };
    else if (sortBy === 'alias-asc') sortOptions = { code: 1 };

    const total = await Url.countDocuments(query);

    let linksQuery = Url.find(query)
      .select('-passwordHash -passwordSalt')
      .sort(sortOptions);

    if (isPaginated) {
      linksQuery = linksQuery.skip((page - 1) * limit).limit(limit);
    }

    const links = await linksQuery.lean();

    res.setHeader('X-Total-Count', total);
    res.setHeader('X-Total-Pages', isPaginated ? Math.ceil(total / limit) : 1);
    res.setHeader('X-Current-Page', isPaginated ? page : 1);

    if (req.query.paginate === 'true' || isPaginated) {
      return res.status(200).json({
        links,
        total,
        page: isPaginated ? page : 1,
        limit: isPaginated ? limit : total,
        totalPages: isPaginated ? Math.ceil(total / limit) : 1
      });
    }

    return res.status(200).json(links);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/urls/:code -> Edit destination URL (Write-Through cache update)
router.patch('/:code', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const newUrl = req.body.url ? String(req.body.url).trim() : '';

    if (!newUrl || !urlService.isValidUrl(newUrl)) {
      return res.status(400).json({ error: 'Please enter a valid HTTP or HTTPS URL.' });
    }

    const link = await Url.findOne({ code });
    if (!link) return res.status(404).json({ error: 'Short URL not found' });

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to edit this link.' });
    }

    link.originalUrl = newUrl;
    await link.save();

    // Write-Through: update Redis cache immediately
    await redisService.cacheUrl(link);
    if (link.userId) await redisService.del(redisService.userAnalyticsKey(String(link.userId)));
    await redisService.del(redisService.adminAnalyticsKey());

    logger.info('Short URL updated', { requestId: req.requestId, code, userId: req.user.id });

    return res.status(200).json({
      message: 'Destination URL updated successfully',
      link: urlService.sanitizeUrl(link)
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/urls/:code/toggle-status -> Enable/disable link (Cache Invalidation / Write-Through)
router.patch('/:code/toggle-status', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) return res.status(404).json({ error: 'Short URL not found' });

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to modify this link.' });
    }

    link.isActive = !link.isActive;
    await link.save();

    if (link.isActive) {
      await redisService.cacheUrl(link);
    } else {
      await redisService.invalidateUrl(link.code, link.userId);
    }
    if (link.userId) await redisService.del(redisService.userAnalyticsKey(String(link.userId)));
    await redisService.del(redisService.adminAnalyticsKey());

    logger.info('Short URL status toggled', {
      requestId: req.requestId,
      code,
      isActive: link.isActive,
      userId: req.user.id
    });

    return res.status(200).json({
      message: `Link ${link.isActive ? 'enabled' : 'disabled'} successfully`,
      isActive: link.isActive
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/urls/:code -> Delete link + invalidate cache
router.delete('/:code', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) return res.status(404).json({ error: 'Short URL not found' });

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to delete this link.' });
    }

    await Url.deleteOne({ _id: link._id });
    await Click.deleteMany({ $or: [{ url: link._id }, { code }] });
    await redisService.invalidateUrl(code, link.userId);

    logger.info('Short URL deleted', { requestId: req.requestId, code, userId: req.user.id });

    return res.status(200).json({ message: 'Link deleted successfully', code });
  } catch (err) {
    next(err);
  }
});

// POST /api/urls/bulk-delete -> Bulk delete + invalidate cache
router.post('/bulk-delete', requireAuth, async (req, res, next) => {
  try {
    const codes = Array.isArray(req.body.codes) ? req.body.codes : [];
    if (codes.length === 0) {
      return res.status(400).json({ error: 'No links selected for deletion.' });
    }

    const matching = await Url.find({ code: { $in: codes } })
      .select('_id code userId')
      .lean();

    const deletable = matching.filter((u) => {
      if (req.user.role === 'admin') return true;
      return u.userId && u.userId.toString() === req.user.id;
    });
    const deletedCodes = deletable.map((u) => u.code);
    const deletedIds = deletable.map((u) => u._id);

    if (deletedIds.length > 0) {
      await Url.deleteMany({ _id: { $in: deletedIds } });
      await Click.deleteMany({
        $or: [{ url: { $in: deletedIds } }, { code: { $in: deletedCodes } }]
      });
      await Promise.all(deletable.map((u) => redisService.invalidateUrl(u.code, u.userId)));
    }

    logger.info('Bulk delete completed', {
      requestId: req.requestId,
      count: deletedCodes.length,
      userId: req.user.id
    });

    return res.status(200).json({
      message: `Successfully deleted ${deletedCodes.length} link(s).`,
      deletedCodes
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/urls/:code/compatibility -> Check proxy compatibility
router.get('/:code/compatibility', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const { link } = await urlService.getUrlByCode(code);
    if (!link) return res.status(404).json({ error: 'Short URL not found.' });

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to inspect this link.' });
    }

    try {
      const { response: upstreamRes, finalUrl } = await fetchWithSsrfGuard(link.originalUrl, req.headers);
      const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      const bodyText = contentType.includes('text/html') ? await upstreamRes.text() : '';
      const compat = analyzeUpstreamCompatibility(upstreamRes.status, finalUrl, contentType, bodyText);
      return res.status(200).json({ code, httpStatus: upstreamRes.status, ...compat });
    } catch (err) {
      return res.status(200).json({
        code,
        httpStatus: 502,
        compatible: false,
        codeStatus: err.compatStatus || 'BLOCKED_PROXY',
        title: 'Proxy Compatibility Issue',
        message: err.compatStatus === 'UNAVAILABLE'
          ? COMPATIBILITY_MESSAGES.UNAVAILABLE
          : COMPATIBILITY_MESSAGES.BLOCKED_PROXY,
        detail: err.message
      });
    }
  } catch (err) {
    next(err);
  }
});

// GET /api/urls/:code/qr
router.get('/:code/qr', async (req, res, next) => {
  try {
    const qrData = await urlService.generateQr(req.params.code, req);
    res.status(200).json(qrData);
  } catch (err) {
    next(err);
  }
});

// POST /api/urls/:code/verify-password
router.post('/:code/verify-password', passwordVerifyRateLimiter, async (req, res, next) => {
  try {
    const code = req.params.code;
    const password = req.body.password ? String(req.body.password) : '';

    const { link } = await urlService.getUrlByCode(code);
    if (!link) return res.status(404).json({ error: 'Short URL not found.' });

    if (!link.isActive) return res.status(403).json({ error: 'This short link has been disabled by its owner.' });
    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return res.status(410).json({ error: 'This short link has expired.' });
    }
    if (link.maxClicks && link.clicks >= link.maxClicks) {
      return res.status(410).json({ error: 'This short link has reached its maximum click limit.' });
    }
    if (link.isOneTime && link.isUsed) {
      return res.status(410).json({ error: 'This one-time link has already been accessed and expired.' });
    }

    if (!link.isPasswordProtected) {
      return res.status(200).json({ unlocked: true, maskedUrl: `/${link.code}`, redirectUrl: link.originalUrl });
    }

    if (!urlService.verifyPassword(password, link.passwordHash, link.passwordSalt)) {
      return res.status(401).json({ error: 'Incorrect password. Access denied.' });
    }

    const unlockToken = signUnlockToken(link.code);
    const sameSite = env.isProduction && env.CLIENT_URL.startsWith('https://')
      ? 'SameSite=None; Secure'
      : 'SameSite=Lax';
    res.setHeader(
      'Set-Cookie',
      `ll_unlock_${encodeURIComponent(link.code)}=${unlockToken}; HttpOnly; Path=/; ${sameSite}; Max-Age=120`
    );

    return res.status(200).json({
      unlocked: true,
      maskedUrl: `/${link.code}`,
      redirectUrl: link.originalUrl
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
