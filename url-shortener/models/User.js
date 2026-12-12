const mongoose = require('mongoose');
const crypto = require('crypto');

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: [true, 'Username is required'],
      unique: true,
      trim: true,
      minlength: [3, 'Username must be at least 3 characters'],
      maxlength: [30, 'Username cannot exceed 30 characters']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please enter a valid email address']
    },
    passwordHash: {
      type: String,
      default: null
    },
    passwordSalt: {
      type: String,
      default: null
    },
    googleId: {
      type: String,
      default: null,
      sparse: true
    },
    avatar: {
      type: String,
      default: ''
    },
    role: {
      type: String,
      enum: ['customer', 'admin', 'PLATFORM_ADMIN'],
      default: 'customer'
    }
  },
  {
    timestamps: true
  }
);

// Method to set password with secure pbkdf2 salt and hash
userSchema.methods.setPassword = function (password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  this.passwordSalt = salt;
  this.passwordHash = hash;
};

// Method to verify password against pbkdf2 hash
userSchema.methods.verifyPassword = function (password) {
  if (!this.passwordHash || !this.passwordSalt) return false;
  const derived = crypto.pbkdf2Sync(password, this.passwordSalt, 1000, 64, 'sha512').toString('hex');
  return derived === this.passwordHash;
};

// Return sanitized user object without security credentials
userSchema.methods.toSafeObject = function () {
  return {
    id: this._id.toString(),
    _id: this._id.toString(),
    username: this.username || (this.email ? this.email.split('@')[0] : 'User'),
    email: this.email,
    role: this.role || 'customer',
    avatar: this.avatar,
    hasGoogleAuth: Boolean(this.googleId),
    hasPasswordAuth: Boolean(this.passwordHash && this.passwordSalt),
    createdAt: this.createdAt
  };
};

module.exports = mongoose.model('User', userSchema);
