const mongoose = require('mongoose');

const urlSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: [true, 'Short code is required'],
      unique: true,
      trim: true,
      match: [
        /^[a-zA-Z0-9-_]{3,30}$/,
        'Code must be 3-30 alphanumeric characters, hyphens, or underscores'
      ]
    },
    originalUrl: {
      type: String,
      required: [true, 'Original URL is required'],
      trim: true,
      validate: {
        validator: (value) => {
          try {
            const parsed = new URL(value);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'Please provide a valid HTTP or HTTPS URL'
      }
    },
    clicks: {
      type: Number,
      default: 0,
      min: [0, 'Clicks cannot be negative']
    },
    expiryDate: {
      type: Date,
      default: null
    },
    maxClicks: {
      type: Number,
      default: null,
      min: [1, 'maxClicks must be at least 1']
    },
    isPasswordProtected: {
      type: Boolean,
      default: false
    },
    passwordHash: {
      type: String,
      default: null
    },
    passwordSalt: {
      type: String,
      default: null
    },
    isOneTime: {
      type: Boolean,
      default: false
    },
    isUsed: {
      type: Boolean,
      default: false
    },
    isActive: {
      type: Boolean,
      default: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

// Compound index for user-scoped URL listings and analytics sorted by creation time
urlSchema.index({ userId: 1, createdAt: 1 });

// Keep isPasswordProtected consistent with passwordHash before saving
urlSchema.pre('save', function () {
  this.isPasswordProtected = Boolean(this.passwordHash);
});

// Virtual relationship to Click documents referencing this URL
urlSchema.virtual('clickLogs', {
  ref: 'Click',
  localField: '_id',
  foreignField: 'url'
});

module.exports = mongoose.model('Url', urlSchema);
