const express = require('express');
const { requireAuth } = require('../middleware/auth');
const analyticsService = require('../services/analyticsService');

const router = express.Router();

// GET /api/analytics -> User-isolated analytics dashboard (cached per userId in Redis)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const data = await analyticsService.getUserAnalytics(req.user.id);
    return res.status(200).json(data);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
