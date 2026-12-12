const express = require('express');
const Url = require('../models/Url');
const Click = require('../models/Click');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const adminService = require('../services/adminService');
const redisService = require('../services/redisService');
const { logger } = require('../config/logger');

const router = express.Router();

router.use(requireAuth, requireAdmin);

// GET /api/admin/cache -> Read-only diagnostic view of cached url:code:* keys & TTLs
router.get('/cache', async (req, res, next) => {
  try {
    const result = await redisService.inspectCachedUrlKeys({ limit: req.query.limit });
    if (!result.available) {
      return res.status(200).json({
        available: false,
        message: 'Redis cache is currently unavailable or disabled.',
        count: 0,
        truncated: false,
        keys: []
      });
    }
    return res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/analytics
router.get('/analytics', async (req, res, next) => {
  try {
    const stats = await adminService.getPlatformAnalytics();
    return res.status(200).json(stats);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users
router.get('/users', async (req, res, next) => {
  try {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const role = req.query.role ? String(req.query.role).trim() : 'all';
    const users = await adminService.listUsers({ search, role });
    return res.status(200).json({ users, total: users.length });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/urls
router.get('/urls', async (req, res, next) => {
  try {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status).trim() : 'all';
    const sort = req.query.sort ? String(req.query.sort).trim() : 'newest';
    const urls = await adminService.listAllUrls({ search, status, sort });
    return res.status(200).json({ urls, total: urls.length });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/urls/:code/toggle-status
router.patch('/urls/:code/toggle-status', async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) return res.status(404).json({ error: 'Short URL not found.' });

    link.isActive = !link.isActive;
    await link.save();

    if (link.isActive) {
      await redisService.cacheUrl(link);
    } else {
      await redisService.invalidateUrl(link.code, link.userId);
    }
    if (link.userId) await redisService.del(redisService.userAnalyticsKey(String(link.userId)));
    await redisService.del(redisService.adminAnalyticsKey());

    logger.info('Admin toggled link status', {
      requestId: req.requestId,
      code,
      isActive: link.isActive,
      adminId: req.user.id
    });

    return res.status(200).json({
      message: `Link ${link.isActive ? 'reactivated' : 'disabled'} by admin.`,
      isActive: link.isActive
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/urls/:code
router.delete('/urls/:code', async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) return res.status(404).json({ error: 'Short URL not found.' });

    await Url.deleteOne({ _id: link._id });
    await Click.deleteMany({ $or: [{ url: link._id }, { code }] });
    await redisService.invalidateUrl(code, link.userId);

    logger.info('Admin deleted link', {
      requestId: req.requestId,
      code,
      adminId: req.user.id
    });

    return res.status(200).json({ message: 'Link deleted by admin.', code });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
