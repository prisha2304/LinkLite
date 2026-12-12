const Url = require('../models/Url');
const Click = require('../models/Click');
const User = require('../models/User');
const redisService = require('./redisService');

async function getPlatformAnalytics() {
  const cached = await redisService.getAdminAnalytics();
  if (cached) {
    return { ...cached, cacheHit: true };
  }

  const [totalUsers, totalCustomers, totalAdmins, allUrls] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ role: { $ne: 'admin' } }),
    User.countDocuments({ role: 'admin' }),
    Url.find({})
      .select('_id code clicks isActive expiryDate maxClicks isOneTime isUsed')
      .lean()
  ]);

  const totalLinks = allUrls.length;
  const totalClicks = allUrls.reduce((sum, u) => sum + (u.clicks || 0), 0);

  const now = new Date();
  let activeLinksCount = 0;
  let expiredLinksCount = 0;
  let disabledLinksCount = 0;

  allUrls.forEach((u) => {
    if (!u.isActive) disabledLinksCount++;
    else if (u.expiryDate && new Date(u.expiryDate) < now) expiredLinksCount++;
    else if (u.maxClicks && u.clicks >= u.maxClicks) expiredLinksCount++;
    else if (u.isOneTime && u.isUsed) expiredLinksCount++;
    else activeLinksCount++;
  });

  const clicksByDateMap = {};
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setUTCHours(0, 0, 0, 0);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    clicksByDateMap[d.toISOString().split('T')[0]] = 0;
  }

  const urlIds = allUrls.map((u) => u._id);
  const urlCodes = allUrls.map((u) => u.code);
  const agg = await Click.getAnalyticsForUrls(urlIds, urlCodes, sevenDaysAgo);

  agg.clicksByDate.forEach((entry) => {
    if (clicksByDateMap[entry._id] !== undefined) {
      clicksByDateMap[entry._id] = entry.count;
    }
  });

  const devices = { Desktop: 0, Mobile: 0, Tablet: 0 };
  agg.devices.forEach((entry) => {
    devices[entry._id] = entry.count;
  });

  const browsers = {};
  agg.browsers.forEach((entry) => {
    browsers[entry._id] = entry.count;
  });

  const payload = {
    totalUsers,
    totalCustomers,
    totalAdmins,
    totalLinks,
    totalClicks,
    activeLinksCount,
    expiredLinksCount,
    disabledLinksCount,
    clicksByDate: Object.entries(clicksByDateMap).map(([date, count]) => ({ date, count })),
    topReferrers: agg.topReferrers,
    devices,
    browsers
  };

  await redisService.cacheAdminAnalytics(payload);
  return { ...payload, cacheHit: false };
}

async function listUsers({ search = '', role = 'all' }) {
  const query = {};
  if (role === 'admin') {
    query.role = 'admin';
  } else if (role === 'customer') {
    query.$or = [{ role: 'customer' }, { role: { $exists: false } }];
  }
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [{ username: regex }, { email: regex }];
  }

  const users = await User.find(query)
    .select('-passwordHash -passwordSalt')
    .sort({ createdAt: -1 })
    .lean();

  const urlStats = await Url.aggregate([
    { $match: { userId: { $ne: null } } },
    {
      $group: {
        _id: '$userId',
        linkCount: { $sum: 1 },
        totalClicks: { $sum: '$clicks' }
      }
    }
  ]);

  const statsMap = new Map();
  urlStats.forEach((s) => {
    statsMap.set(String(s._id), { linkCount: s.linkCount, totalClicks: s.totalClicks });
  });

  return users.map((u) => {
    const st = statsMap.get(String(u._id)) || { linkCount: 0, totalClicks: 0 };
    return {
      id: String(u._id),
      _id: String(u._id),
      username: u.username,
      email: u.email,
      role: u.role || 'customer',
      avatar: u.avatar || '',
      hasGoogleAuth: Boolean(u.googleId),
      createdAt: u.createdAt,
      linkCount: st.linkCount,
      totalClicks: st.totalClicks
    };
  });
}

async function listAllUrls({ search = '', status = 'all', sort = 'newest' }) {
  const conditions = [];
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    conditions.push({ $or: [{ originalUrl: regex }, { code: regex }] });
  }

  const now = new Date();
  if (status === 'active') {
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
  } else if (status === 'disabled') {
    conditions.push({ isActive: false });
  } else if (status === 'expired') {
    conditions.push({
      $or: [
        { expiryDate: { $lte: now } },
        { $expr: { $and: [{ $ne: ['$maxClicks', null] }, { $gte: ['$clicks', '$maxClicks'] }] } },
        { isOneTime: true, isUsed: true }
      ]
    });
  }

  const query = conditions.length === 0 ? {} : conditions.length === 1 ? conditions[0] : { $and: conditions };

  let sortOptions = { createdAt: -1 };
  if (sort === 'oldest') sortOptions = { createdAt: 1 };
  else if (sort === 'most-clicks') sortOptions = { clicks: -1 };
  else if (sort === 'alias-asc') sortOptions = { code: 1 };

  const rawUrls = await Url.find(query)
    .select('-passwordHash -passwordSalt')
    .sort(sortOptions)
    .lean();

  const validUserIds = [
    ...new Set(
      rawUrls
        .map((u) => (u.userId ? String(u.userId) : null))
        .filter((id) => id && /^[0-9a-fA-F]{24}$/.test(id))
    )
  ];

  const owners = validUserIds.length > 0
    ? await User.find({ _id: { $in: validUserIds } })
        .select('username email role')
        .lean()
    : [];

  const ownerMap = new Map(owners.map((o) => [String(o._id), o]));

  return rawUrls.map((u) => {
    const uid = u.userId ? String(u.userId) : null;
    return {
      ...u,
      userId: uid && ownerMap.has(uid) ? ownerMap.get(uid) : null
    };
  });
}

module.exports = {
  getPlatformAnalytics,
  listUsers,
  listAllUrls
};
