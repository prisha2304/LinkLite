const mongoose = require('mongoose');

const clickSchema = new mongoose.Schema(
  {
    url: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Url',
      default: null,
      index: true
    },
    code: {
      type: String,
      required: [true, 'Short code is required'],
      trim: true,
      index: true
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    referrer: {
      type: String,
      trim: true,
      default: 'Direct / None'
    },
    browser: {
      type: String,
      trim: true,
      default: 'Other'
    },
    device: {
      type: String,
      trim: true,
      default: 'Desktop'
    },
    country: {
      type: String,
      trim: true,
      default: 'Local / Unknown'
    }
  },
  {
    timestamps: true
  }
);

// Compound indexes for per-link and time-range analytics aggregations
clickSchema.index({ code: 1, timestamp: -1 });
clickSchema.index({ url: 1, timestamp: -1 });

/**
 * Aggregates click statistics (last 7 days, top referrers, devices, browsers)
 * for a given set of Url IDs and short codes.
 */
clickSchema.statics.getAnalyticsForUrls = async function (urlIds, urlCodes, sinceDate) {
  if (urlIds.length === 0 && urlCodes.length === 0) {
    return { clicksByDate: [], topReferrers: [], devices: [], browsers: [] };
  }

  const [result] = await this.aggregate([
    {
      $match: {
        $or: [{ url: { $in: urlIds } }, { code: { $in: urlCodes } }]
      }
    },
    {
      $facet: {
        clicksByDate: [
          { $match: { timestamp: { $gte: sinceDate } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$timestamp' } },
              count: { $sum: 1 }
            }
          }
        ],
        topReferrers: [
          {
            $group: {
              _id: { $ifNull: ['$referrer', 'Direct / None'] },
              count: { $sum: 1 }
            }
          },
          { $sort: { count: -1 } },
          { $limit: 5 },
          { $project: { _id: 0, referrer: '$_id', count: 1 } }
        ],
        devices: [
          {
            $group: {
              _id: { $ifNull: ['$device', 'Desktop'] },
              count: { $sum: 1 }
            }
          }
        ],
        browsers: [
          {
            $group: {
              _id: { $ifNull: ['$browser', 'Other'] },
              count: { $sum: 1 }
            }
          }
        ]
      }
    }
  ]);

  return result || { clicksByDate: [], topReferrers: [], devices: [], browsers: [] };
};

module.exports = mongoose.model('Click', clickSchema);
