const express = require('express');
const crypto = require('crypto');
const User = require('../models/User');
const {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  requireAuth
} = require('../middleware/auth');
const { uploadAvatar } = require('../middleware/upload');
const { authRateLimiter } = require('../middleware/rateLimiter');
const Url = require('../models/Url');
const env = require('../config/env');
const { logger } = require('../config/logger');
const { getBaseUrl } = require('../services/urlService');
const redisService = require('../services/redisService');

const router = express.Router();

// Short-lived, single-use OAuth exchange codes (60s TTL, Redis-backed with in-memory fallback)
const oauthExchangeCodes = new Map();

async function issueOAuthExchangeCode(user) {
  const now = Date.now();
  for (const [k, v] of oauthExchangeCodes.entries()) {
    if (v.expiresAt < now) oauthExchangeCodes.delete(k);
  }
  const code = crypto.randomBytes(24).toString('hex');
  const userId = user._id.toString();
  oauthExchangeCodes.set(code, { userId, expiresAt: now + 60 * 1000 });
  await redisService.setJson(`oauth:code:${code}`, { userId }, 60);
  return code;
}

async function consumeOAuthExchangeCode(code) {
  if (!/^[a-f0-9]{48}$/i.test(code)) return null;

  // Check in-memory first
  if (oauthExchangeCodes.has(code)) {
    const entry = oauthExchangeCodes.get(code);
    oauthExchangeCodes.delete(code);
    await redisService.del(`oauth:code:${code}`);
    if (entry.expiresAt >= Date.now()) {
      return entry.userId;
    }
    return null;
  }

  // Check Redis fallback (survives worker restarts / multiple instances)
  const redisEntry = await redisService.getJson(`oauth:code:${code}`);
  if (redisEntry && redisEntry.userId) {
    await redisService.del(`oauth:code:${code}`);
    return redisEntry.userId;
  }

  return null;
}

/**
 * Safely resolves or links a Google OAuth profile to a User record:
 * 1. Lookup by googleId first.
 * 2. Otherwise require profile.email_verified === true before linking by normalized email.
 * 3. Never overwrite existing passwordHash/passwordSalt/role or create duplicate email accounts.
 * 4. Reject mismatched googleId <-> email pairs.
 */
async function resolveGoogleOAuthUser(profile, UserModel = User) {
  const googleSub = profile && profile.sub ? String(profile.sub).trim() : '';
  const normalizedEmail = profile && profile.email ? String(profile.email).trim().toLowerCase() : '';
  const isEmailVerified = profile && profile.email_verified === true;

  if (!googleSub || !normalizedEmail) {
    const err = new Error('Missing required Google profile identifier or email.');
    err.oauthReason = 'oauth_failed';
    throw err;
  }

  // 1. Find existing user by Google ID first
  let user = await UserModel.findOne({ googleId: googleSub });
  if (user) {
    if (user.email && user.email.toLowerCase() !== normalizedEmail) {
      const err = new Error('Google ID is linked to a different email address.');
      err.oauthReason = 'account_mismatch';
      throw err;
    }
    if (!user.avatar && profile.picture) {
      const updated = await UserModel.findOneAndUpdate(
        { _id: user._id },
        { $set: { avatar: profile.picture } },
        { returnDocument: 'after' }
      );
      return updated || user;
    }
    return user;
  }

  // 2. Require verified email before linking to an existing email/password account or creating a new one
  if (!isEmailVerified) {
    const err = new Error('Google email address is not verified.');
    err.oauthReason = 'email_not_verified';
    throw err;
  }

  user = await UserModel.findOne({ email: normalizedEmail });
  if (user) {
    if (user.googleId && user.googleId !== googleSub) {
      const err = new Error('This email is already linked to a different Google account.');
      err.oauthReason = 'account_mismatch';
      throw err;
    }

    // Targeted update of only googleId (and avatar if empty) to avoid validating unrelated legacy fields
    const updates = { googleId: googleSub };
    if (!user.avatar && profile.picture) {
      updates.avatar = profile.picture;
    }

    const updated = await UserModel.findOneAndUpdate(
      {
        _id: user._id,
        $or: [{ googleId: null }, { googleId: { $exists: false } }, { googleId: googleSub }]
      },
      { $set: updates },
      { returnDocument: 'after' }
    );

    if (!updated) {
      const err = new Error('This email is already linked to a different Google account.');
      err.oauthReason = 'account_mismatch';
      throw err;
    }
    return updated;
  }

  // 3. Create new customer account for verified Google user
  let baseUsername = (profile.name || normalizedEmail.split('@')[0])
    .replace(/[^a-zA-Z0-9-_]/g, '')
    .slice(0, 20);
  if (baseUsername.length < 3) baseUsername = `user_${googleSub.slice(0, 5)}`;

  let finalUsername = baseUsername;
  let counter = 1;
  while (await UserModel.exists({ username: finalUsername })) {
    finalUsername = `${baseUsername}${counter++}`;
  }

  return UserModel.create({
    username: finalUsername,
    email: normalizedEmail,
    googleId: googleSub,
    avatar: profile.picture || '',
    role: 'customer'
  });
}

// POST /api/auth/signup -> Register a new customer account
router.post('/signup', authRateLimiter, async (req, res, next) => {
  try {
    const username = req.body.username ? String(req.body.username).trim() : '';
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : '';
    const password = req.body.password ? String(req.body.password) : '';

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email and password are required.' });
    }
    if (username.length < 3 || username.length > 30) {
      return res.status(400).json({ error: 'Username must be between 3 and 30 characters.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const escapedUsername = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingUser = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${escapedUsername}$`, 'i') } },
        { email }
      ]
    });

    if (existingUser) {
      if (existingUser.email.toLowerCase() === email) {
        return res.status(400).json({ error: 'Email is already registered. Please sign in instead.' });
      }
      return res.status(400).json({ error: 'Username is already taken. Please choose another.' });
    }

    const newUser = new User({ username, email, role: 'customer' });
    newUser.setPassword(password);
    await newUser.save();

    const token = signToken(newUser);
    setAuthCookie(res, token);

    logger.info('Customer registered', {
      requestId: req.requestId,
      userId: newUser._id.toString(),
      role: 'customer'
    });

    return res.status(201).json({
      message: 'Registration successful!',
      user: newUser.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/signin -> Customer/User login
router.post('/signin', authRateLimiter, async (req, res, next) => {
  try {
    const identifier = req.body.identifier ? String(req.body.identifier).trim() : '';
    const password = req.body.password ? String(req.body.password) : '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please provide both username/email and password.' });
    }

    const escapedId = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${escapedId}$`, 'i') } },
        { email: identifier.toLowerCase() }
      ]
    });

    if (!user || !user.verifyPassword(password)) {
      logger.warn('Failed sign-in attempt', { requestId: req.requestId });
      return res.status(400).json({ error: 'Invalid username/email or password.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    logger.info('User signed in', {
      requestId: req.requestId,
      userId: user._id.toString(),
      role: user.role
    });

    return res.status(200).json({
      message: 'Signed in successfully!',
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/admin/signin -> Admin-only login
router.post('/admin/signin', authRateLimiter, async (req, res, next) => {
  try {
    const identifier = req.body.identifier ? String(req.body.identifier).trim() : '';
    const password = req.body.password ? String(req.body.password) : '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please provide both admin email/username and password.' });
    }

    const escapedId = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${escapedId}$`, 'i') } },
        { email: identifier.toLowerCase() }
      ]
    });

    if (!user || !user.verifyPassword(password)) {
      logger.warn('Failed admin sign-in attempt', { requestId: req.requestId });
      return res.status(401).json({ error: 'Invalid admin credentials.' });
    }

    if (user.role !== 'admin') {
      logger.warn('Non-admin attempted admin login', {
        requestId: req.requestId,
        userId: user._id.toString()
      });
      return res.status(403).json({ error: 'Access denied. Admin privileges are required.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    logger.info('Admin signed in', { requestId: req.requestId, userId: user._id.toString() });

    return res.status(200).json({
      message: 'Admin signed in successfully!',
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/auth/change-password -> Change password for authenticated user/admin
router.patch('/change-password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = req.body.currentPassword ? String(req.body.currentPassword) : '';
    const newPassword = req.body.newPassword ? String(req.body.newPassword) : '';

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    if (user.passwordHash && user.passwordSalt) {
      if (!currentPassword || !user.verifyPassword(currentPassword)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
    }

    user.setPassword(newPassword);
    await user.save();

    const token = signToken(user);
    setAuthCookie(res, token);

    logger.info('Password updated', { requestId: req.requestId, userId: user._id.toString() });

    return res.status(200).json({
      message: 'Password updated successfully!',
      user: user.toSafeObject()
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/signout
router.post('/signout', (req, res) => {
  clearAuthCookie(res);
  res.status(200).json({ message: 'Signed out successfully.' });
});

// GET /api/auth/me
router.get('/me', (req, res) => {
  const hasCookieToken = Boolean(req.cookies && (req.cookies.jwt_token || req.cookies.token));
  const hasBearerToken = Boolean(req.headers.authorization && req.headers.authorization.startsWith('Bearer '));
  logger.info('Auth session check (/api/auth/me)', {
    requestId: req.requestId,
    authenticated: Boolean(req.user),
    userId: req.user ? req.user.id : 'anonymous',
    hasCookieToken,
    hasBearerToken
  });
  res.status(200).json({ user: req.user || null });
});

// POST /api/auth/oauth-exchange -> Exchange single-use OAuth code for JWT & user
router.post('/oauth-exchange', authRateLimiter, async (req, res, next) => {
  try {
    const code = req.body.code ? String(req.body.code).trim() : '';
    const userId = await consumeOAuthExchangeCode(code);
    if (!userId) {
      logger.warn('OAuth exchange rejected (invalid/expired/reused code)', { requestId: req.requestId });
      return res.status(400).json({ error: 'Invalid or expired OAuth exchange code.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Authenticated user not found.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    logger.info('OAuth exchange completed', {
      requestId: req.requestId,
      userId: user._id.toString()
    });

    return res.status(200).json({
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/profile
router.get('/profile', requireAuth, async (req, res, next) => {
  try {
    const userLinksCount = await Url.countDocuments({ userId: req.user.id });
    const userLinks = await Url.find({ userId: req.user.id }).select('clicks').lean();
    const totalClicks = userLinks.reduce((sum, u) => sum + (u.clicks || 0), 0);

    return res.status(200).json({
      user: req.user,
      stats: { totalLinks: userLinksCount, totalClicks }
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/auth/profile
router.patch('/profile', requireAuth, async (req, res, next) => {
  try {
    const newUsername = req.body.username ? String(req.body.username).trim() : '';
    if (!newUsername) return res.status(400).json({ error: 'Username cannot be empty.' });
    if (newUsername.length < 3 || newUsername.length > 30) {
      return res.status(400).json({ error: 'Username must be between 3 and 30 characters.' });
    }
    if (!/^[a-zA-Z0-9-_\s]+$/.test(newUsername)) {
      return res.status(400).json({
        error: 'Username can only contain letters, numbers, spaces, hyphens, and underscores.'
      });
    }

    const escaped = newUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await User.findOne({
      _id: { $ne: req.user.id },
      username: { $regex: new RegExp(`^${escaped}$`, 'i') }
    });
    if (existing) {
      return res.status(400).json({ error: 'Username is already taken. Please choose another.' });
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { username: newUsername },
      { returnDocument: 'after' }
    );

    const token = signToken(updatedUser);
    setAuthCookie(res, token);

    return res.status(200).json({
      message: 'Profile updated successfully!',
      user: updatedUser.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/avatar
router.post('/avatar', requireAuth, (req, res, next) => {
  uploadAvatar.single('avatar')(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Avatar image must be smaller than 2MB.' });
      }
      return res.status(400).json({ error: err.message || 'File upload failed.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Please select an image file to upload.' });
    }
    try {
      const avatarUrl = `/uploads/avatars/${req.file.filename}`;
      const updatedUser = await User.findByIdAndUpdate(
        req.user.id,
        { avatar: avatarUrl },
        { returnDocument: 'after' }
      );
      return res.status(200).json({
        message: 'Avatar uploaded successfully!',
        avatar: avatarUrl,
        user: updatedUser.toSafeObject()
      });
    } catch (dbErr) {
      next(dbErr);
    }
  });
});

// GET /api/auth/google
router.get('/google', async (req, res) => {
  const clientUrl = env.CLIENT_URL;
  const clientId = env.GOOGLE_CLIENT_ID;
  const callbackUrl = env.GOOGLE_CALLBACK_URL || `${getBaseUrl(req)}/api/auth/google/callback`;

  logger.info('Google OAuth initiated', {
    requestId: req.requestId,
    hasClientId: Boolean(clientId && clientId !== 'your-google-client-id.apps.googleusercontent.com'),
    callbackUrl
  });

  if (clientId && clientId !== 'your-google-client-id.apps.googleusercontent.com') {
    const scope = encodeURIComponent('openid profile email');
    const redirectUri = encodeURIComponent(callbackUrl);
    const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=${scope}&prompt=select_account`;
    return res.redirect(googleAuthUrl);
  }

  try {
    let googleUser = await User.findOne({ email: 'alex.google@example.com' });
    if (!googleUser) {
      googleUser = await User.create({
        username: 'Alex (Google)',
        email: 'alex.google@example.com',
        googleId: 'google-oauth-demo-id-109283',
        avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=alex',
        role: 'customer'
      });
    }
    const token = signToken(googleUser);
    setAuthCookie(res, token);
    const exchangeCode = await issueOAuthExchangeCode(googleUser);
    const clientRedirect = req.query.redirect || `${clientUrl}/?auth=google_success&oauth_code=${exchangeCode}`;
    return res.redirect(clientRedirect);
  } catch (err) {
    logger.error('Google OAuth demo error', { requestId: req.requestId, error: err.message });
    return res.redirect(`${clientUrl}/?auth=error`);
  }
});

// GET /api/auth/google/callback
router.get('/google/callback', async (req, res) => {
  const clientUrl = env.CLIENT_URL;
  const code = req.query.code;
  const oauthError = req.query.error;
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const callbackUrl = env.GOOGLE_CALLBACK_URL || `${getBaseUrl(req)}/api/auth/google/callback`;

  logger.info('Google OAuth callback reached', {
    requestId: req.requestId,
    hasAuthCode: Boolean(code),
    oauthError: oauthError || null,
    callbackUrl
  });

  if (oauthError || !code || !clientId || !clientSecret) {
    const reason = oauthError ? 'oauth_denied' : 'oauth_failed';
    logger.warn('Google OAuth callback missing code or returned error', {
      requestId: req.requestId,
      oauthError: oauthError || 'missing_code_or_credentials'
    });
    return res.redirect(`${clientUrl}/?auth=error&reason=${reason}`);
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackUrl,
        grant_type: 'authorization_code'
      })
    });
    const tokenData = await tokenRes.json();
    logger.info('Google OAuth token exchange response', {
      requestId: req.requestId,
      ok: tokenRes.ok,
      status: tokenRes.status,
      hasAccessToken: Boolean(tokenData && tokenData.access_token),
      errorType: tokenData && tokenData.error ? tokenData.error : null
    });

    if (!tokenRes.ok || !tokenData.access_token) {
      return res.redirect(`${clientUrl}/?auth=error&reason=token_exchange_failed`);
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const profile = await profileRes.json();
    logger.info('Google OAuth userinfo response', {
      requestId: req.requestId,
      ok: profileRes.ok,
      hasEmail: Boolean(profile && profile.email),
      emailVerified: Boolean(profile && profile.email_verified === true)
    });

    if (!profile || !profile.email) {
      return res.redirect(`${clientUrl}/?auth=error&reason=oauth_failed`);
    }

    const user = await resolveGoogleOAuthUser(profile);

    const token = signToken(user);
    setAuthCookie(res, token);
    const exchangeCode = await issueOAuthExchangeCode(user);

    logger.info('Google OAuth JWT & cookie issued', {
      requestId: req.requestId,
      userId: user._id.toString(),
      crossSiteSecureCookie: Boolean(env.isProduction && env.CLIENT_URL.startsWith('https://'))
    });

    return res.redirect(`${clientUrl}/?auth=google_success&oauth_code=${exchangeCode}`);
  } catch (err) {
    const reason = err.oauthReason || 'oauth_failed';
    logger.error('Google OAuth callback error', {
      requestId: req.requestId,
      reason,
      error: err.message
    });
    return res.redirect(`${clientUrl}/?auth=error&reason=${encodeURIComponent(reason)}`);
  }
});

// POST /api/auth/google
router.post('/google', async (req, res, next) => {
  try {
    const { email, name, googleId, avatar } = req.body;
    const targetEmail = (email || 'google.user@example.com').trim().toLowerCase();
    const targetGoogleId = googleId || `google-demo-${Date.now()}`;
    const targetName = name || 'Google User';

    let user = await User.findOne({
      $or: [{ googleId: targetGoogleId }, { email: targetEmail }]
    });

    if (user) {
      if (!user.googleId) user.googleId = targetGoogleId;
      if (avatar && !user.avatar) user.avatar = avatar;
      await user.save();
    } else {
      let baseUsername = targetName.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 20);
      if (baseUsername.length < 3) baseUsername = `g_user_${Date.now().toString().slice(-4)}`;

      let finalUsername = baseUsername;
      let counter = 1;
      while (await User.exists({ username: finalUsername })) {
        finalUsername = `${baseUsername}${counter++}`;
      }

      user = await User.create({
        username: finalUsername,
        email: targetEmail,
        googleId: targetGoogleId,
        avatar: avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=' + finalUsername,
        role: 'customer'
      });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(200).json({
      message: 'Signed in with Google successfully!',
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.resolveGoogleOAuthUser = resolveGoogleOAuthUser;
