const Url = require('../models/Url');
const Click = require('../models/Click');
const redisService = require('./redisService');

async function getUserAnalytics(userId) {
  const cached = await redisService.getUserAnalytics(userId);
  if (cached) {
    return { ...cached, cacheHit: true };
  }

  const relevantUrls = await Url.find({ userId })
    .select('_id code clicks isActive expiryDate maxClicks isOneTime isUsed')
    .lean();

  const totalLinks = relevantUrls.length;
  const totalClicks = relevantUrls.reduce((sum, u) => sum + (u.clicks || 0), 0);

  const now = new Date();
  let activeLinksCount = 0;
  let expiredLinksCount = 0;
  let disabledLinksCount = 0;

  relevantUrls.forEach((u) => {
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

  const urlIds = relevantUrls.map((u) => u._id);
  const urlCodes = relevantUrls.map((u) => u.code);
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
    totalLinks,
    totalClicks,
    activeLinksCount,
    expiredLinksCount,
    disabledLinksCount,
    clicksByDate: Object.entries(clicksByDateMap).map(([date, count]) => ({ date, count })),
    topReferrers: agg.topReferrers,
    devices,
    browsers,
    locationNote: 'Geographic location tracking is unavailable for local / private network requests.'
  };

  await redisService.cacheUserAnalytics(userId, payload);
  return { ...payload, cacheHit: false };
}

module.exports = {
  getUserAnalytics
};
