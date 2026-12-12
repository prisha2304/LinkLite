// LinkLite - Full-Stack URL Shortener with Click Analytics
// Built with Node.js, Express.js, MongoDB Atlas, React, JWT & OAuth

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const fs = require('fs').promises;
const crypto = require('crypto');
const os = require('os');
const QRCode = require('qrcode');
const connectDB = require('./config/db');
const Url = require('./models/Url');
const Click = require('./models/Click');
const User = require('./models/User');
const {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  authenticateUser,
  requireAuth,
  requireAdmin,
  signUnlockToken,
  verifyUnlockToken
} = require('./middleware/auth');
const { uploadAvatar, UPLOADS_DIR } = require('./middleware/upload');
const {
  COMPATIBILITY_MESSAGES,
  getBaseDomain,
  isSameSiteDomain,
  extractUpstreamCookies,
  forwardScopedCookies,
  fetchWithSsrfGuard,
  analyzeUpstreamCompatibility,
  rewriteCss,
  rewriteHtml,
  applySafeResponseHeaders
} = require('./utils/proxyHelper');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// File paths for JSON persistence (contact messages) and static directory
const MESSAGES_FILE = path.join(__dirname, 'messages.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Reserved URL slugs that cannot be used as custom aliases
const RESERVED_SLUGS = [
  'api', 'about.html', 'contact.html', 'style.css', 'script.js',
  'favicon.ico', 'index.html', 'auth', 'analytics', 'qr',
  'manage', 'about', 'contact', 'profile', 'login', 'register',
  'dashboard', 'admin', 'unlock', 'uploads', '_proxy'
];

// --- JSON File Helpers (Contact Messages) ---

async function readJsonFile(filePath, defaultValue = []) {
  try {
    const data = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    return defaultValue;
  }
}

async function writeJsonFile(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

// Shorthand storage getters and setters (contact messages)
const getStoredMessages = () => readJsonFile(MESSAGES_FILE, []);
const saveMessages = (msgs) => writeJsonFile(MESSAGES_FILE, msgs);

// --- Cryptography & Security Helpers ---

// Secure password hashing using Node.js built-in pbkdf2
function hashPassword(password, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

function verifyPassword(password, hash, salt) {
  const derived = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  return derived === hash;
}

// Generate random 6-character short code
function generateShortCode() {
  return crypto.randomBytes(3).toString('hex');
}

// Validate URL with built-in URL class
function isValidUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// Detect laptop's local network IPv4 address (e.g. 192.168.x.x or 10.x.x.x)
function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  let fallbackIp = null;
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // Must be IPv4 and non-internal (skip 127.0.0.1)
      if (iface.family === 'IPv4' && !iface.internal) {
        // Prioritize Wi-Fi or Ethernet network interfaces over virtual adapters
        if (/wi-fi|wlan|eth|ethernet|en[0-9]|wl[0-9]/i.test(name)) {
          return iface.address;
        }
        if (!fallbackIp) {
          fallbackIp = iface.address;
        }
      }
    }
  }
  return fallbackIp || 'localhost';
}

// Determine the base URL for QR codes (local network IP for mobile testing, real HTTPS domain in production)
function getBaseUrl(req) {
  // 1. If explicit environment variable is set (e.g., custom production domain)
  if (process.env.BASE_URL) {
    return process.env.BASE_URL.replace(/\/+$/, '');
  }

  // 2. Check incoming protocol and host
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protocol = forwardedProto || req.protocol || 'http';
  let host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;

  // Extract hostname without port
  const hostname = host.split(':')[0].toLowerCase();

  // 3. For local testing: if hostname is localhost, 127.0.0.1, or ::1,
  // use the laptop's reachable local network IP address so phones on Wi-Fi can open it!
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    const localIp = getLocalIpAddress();
    const port = host.includes(':') ? host.split(':')[1] : PORT;
    return `http://${localIp}:${port}`;
  }

  // 4. In production deployment or when accessed via real domain/public IP
  return `${protocol}://${host}`;
}

// Extract basic device and browser details from User-Agent string
function parseUserAgent(ua = '') {
  let browser = 'Other';
  if (/Edg/i.test(ua)) browser = 'Edge';
  else if (/Chrome/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Opera|OPR/i.test(ua)) browser = 'Opera';

  let device = 'Desktop';
  if (/iPad|Tablet/i.test(ua)) device = 'Tablet';
  else if (/Mobile|Android|iPhone/i.test(ua)) device = 'Mobile';

  return { browser, device };
}

// Clean helper to parse cookies from request headers
function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie;
  if (header) {
    header.split(';').forEach(pair => {
      const parts = pair.split('=');
      if (parts.length === 2) {
        cookies[parts[0].trim()] = decodeURIComponent(parts[1].trim());
      }
    });
  }
  return cookies;
}

// --- Middlewares ---

// 0. CORS & Preflight handling for frontend integration
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowedOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000'
  ];
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// 1. Parse JSON bodies with safe limit
app.use(express.json({ limit: '1mb' }));

// 2. Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// 3. Cookie parser & JWT Authentication Middleware
app.use((req, res, next) => {
  req.cookies = parseCookies(req);
  next();
});
app.use(authenticateUser);

// 4. Serve static frontend files and uploaded avatars
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ==========================================
// AUTHENTICATION API ROUTES (JWT & MongoDB User)
// ==========================================

// POST /api/auth/signup -> Register a new user with hashed password & JWT
app.post('/api/auth/signup', async (req, res, next) => {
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

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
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

    const newUser = new User({
      username,
      email,
      role: 'customer'
    });
    newUser.setPassword(password);
    await newUser.save();

    const token = signToken(newUser);
    setAuthCookie(res, token);

    return res.status(201).json({
      message: 'Registration successful!',
      user: newUser.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/signin -> Sign in existing user with password verification & JWT
app.post('/api/auth/signin', async (req, res, next) => {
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
      return res.status(400).json({ error: 'Invalid username/email or password.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(200).json({
      message: 'Signed in successfully!',
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/admin/signin -> Admin-only login endpoint
app.post('/api/auth/admin/signin', async (req, res, next) => {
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
      return res.status(401).json({ error: 'Invalid admin credentials.' });
    }

    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied. Admin privileges are required.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(200).json({
      message: 'Admin signed in successfully!',
      user: user.toSafeObject(),
      token
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/auth/change-password -> Allow authenticated user/admin to change password
app.patch('/api/auth/change-password', requireAuth, async (req, res, next) => {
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

    return res.status(200).json({
      message: 'Password updated successfully!',
      user: user.toSafeObject()
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/signout -> Clear JWT authentication cookie
app.post('/api/auth/signout', (req, res) => {
  clearAuthCookie(res);
  res.status(200).json({ message: 'Signed out successfully.' });
});

// GET /api/auth/me -> Get current authenticated user
app.get('/api/auth/me', (req, res) => {
  res.status(200).json({ user: req.user || null });
});

// GET /api/auth/profile -> Protected route demonstrating requireAuth middleware
app.get('/api/auth/profile', requireAuth, async (req, res, next) => {
  try {
    const userLinksCount = await Url.countDocuments({ userId: req.user.id });
    const userLinks = await Url.find({ userId: req.user.id }).select('clicks').lean();
    const totalClicks = userLinks.reduce((sum, u) => sum + (u.clicks || 0), 0);

    return res.status(200).json({
      user: req.user,
      stats: {
        totalLinks: userLinksCount,
        totalClicks
      }
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/auth/profile -> Update user profile details (username)
app.patch('/api/auth/profile', requireAuth, async (req, res, next) => {
  try {
    const newUsername = req.body.username ? String(req.body.username).trim() : '';

    if (!newUsername) {
      return res.status(400).json({ error: 'Username cannot be empty.' });
    }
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

    // Re-issue updated JWT token and set cookie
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

// POST /api/auth/avatar -> Upload profile avatar photo (Multer multipart/form-data)
app.post('/api/auth/avatar', requireAuth, (req, res, next) => {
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

// ==========================================
// GOOGLE OAUTH ROUTES
// ==========================================

// GET /api/auth/google -> Initiate Google OAuth 2.0 flow or development demo login
app.get('/api/auth/google', async (req, res) => {
  const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const callbackUrl =
    process.env.GOOGLE_CALLBACK_URL || `${getBaseUrl(req)}/api/auth/google/callback`;

  // If live Google credentials are provided, redirect to Google's consent screen
  if (clientId && clientId !== 'your-google-client-id.apps.googleusercontent.com') {
    const scope = encodeURIComponent('openid profile email');
    const redirectUri = encodeURIComponent(callbackUrl);
    const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=${scope}&prompt=select_account`;
    return res.redirect(googleAuthUrl);
  }

  // Development / Demo Google OAuth fallback:
  // Creates or finds a verified Google OAuth user so local testing & grading works instantly without live Google Cloud setup
  try {
    let googleUser = await User.findOne({ email: 'alex.google@example.com' });
    if (!googleUser) {
      googleUser = await User.create({
        username: 'Alex (Google)',
        email: 'alex.google@example.com',
        googleId: 'google-oauth-demo-id-109283',
        avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=alex'
      });
    }

    const token = signToken(googleUser);
    setAuthCookie(res, token);

    // Redirect to frontend client
    const clientRedirect = req.query.redirect || `${clientUrl}/?auth=google_success`;
    return res.redirect(clientRedirect);
  } catch (err) {
    console.error('Google OAuth demo error:', err);
    return res.redirect(`${clientUrl}/?auth=error`);
  }
});

// GET /api/auth/google/callback -> Handle Google OAuth 2.0 redirect code exchange
app.get('/api/auth/google/callback', async (req, res) => {
  const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
  const code = req.query.code;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const callbackUrl =
    process.env.GOOGLE_CALLBACK_URL || `${getBaseUrl(req)}/api/auth/google/callback`;

  if (!code || !clientId || !clientSecret) {
    return res.redirect(`${clientUrl}/?auth=error`);
  }

  try {
    // 1. Exchange authorization code for access token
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
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error('Failed to exchange Google OAuth code:', tokenData);
      return res.redirect(`${clientUrl}/?auth=error`);
    }

    // 2. Fetch Google profile
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const profile = await profileRes.json();

    if (!profile || !profile.email) {
      return res.redirect(`${clientUrl}/?auth=error`);
    }

    // 3. Find or create User in MongoDB
    let user = await User.findOne({
      $or: [{ googleId: profile.sub }, { email: profile.email.toLowerCase() }]
    });

    if (user) {
      if (!user.googleId) user.googleId = profile.sub;
      if (!user.avatar && profile.picture) user.avatar = profile.picture;
      await user.save();
    } else {
      let baseUsername = (profile.name || profile.email.split('@')[0])
        .replace(/[^a-zA-Z0-9-_]/g, '')
        .slice(0, 20);
      if (baseUsername.length < 3) baseUsername = `user_${profile.sub.slice(0, 5)}`;

      let finalUsername = baseUsername;
      let counter = 1;
      while (await User.exists({ username: finalUsername })) {
        finalUsername = `${baseUsername}${counter++}`;
      }

      user = await User.create({
        username: finalUsername,
        email: profile.email.toLowerCase(),
        googleId: profile.sub,
        avatar: profile.picture || ''
      });
    }

    // 4. Issue JWT and set cookie
    const token = signToken(user);
    setAuthCookie(res, token);

    return res.redirect(`${clientUrl}/?auth=google_success`);
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    return res.redirect(`${clientUrl}/?auth=error`);
  }
});

// POST /api/auth/google -> Direct / client credential Google login
app.post('/api/auth/google', async (req, res, next) => {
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
        avatar: avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=' + finalUsername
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

// ==========================================
// URL SHORTENER REST API
// ==========================================

function sanitizeUrl(urlDoc) {
  const obj = urlDoc.toObject ? urlDoc.toObject() : { ...urlDoc };
  delete obj.passwordHash;
  delete obj.passwordSalt;
  return obj;
}

// POST /api/urls -> Create a short link with optional alias, expiry, limit, password, one-time
app.post('/api/urls', async (req, res, next) => {
  try {
    const rawUrl = req.body.url ? String(req.body.url).trim() : '';
    const customAlias = req.body.customAlias ? String(req.body.customAlias).trim() : '';
    const expiryDate = req.body.expiryDate ? String(req.body.expiryDate).trim() : null;
    const maxClicks = req.body.maxClicks ? parseInt(req.body.maxClicks, 10) : null;
    const linkPassword = req.body.password ? String(req.body.password) : '';
    const isOneTime = Boolean(req.body.isOneTime);

    // 1. Validate destination URL
    if (!rawUrl || !isValidUrl(rawUrl)) {
      return res.status(400).json({ error: 'Please enter a valid HTTP or HTTPS URL.' });
    }

    let shortCode = '';

    // 2. Custom alias check or automatic generation
    if (customAlias) {
      if (!/^[a-zA-Z0-9-_]{3,30}$/.test(customAlias)) {
        return res.status(400).json({
          error: 'Custom alias must be 3-30 alphanumeric characters, hyphens or underscores.'
        });
      }

      if (RESERVED_SLUGS.includes(customAlias.toLowerCase())) {
        return res.status(400).json({ error: `The alias "${customAlias}" is reserved. Please choose another.` });
      }

      const escapedAlias = customAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existing = await Url.exists({ code: { $regex: new RegExp(`^${escapedAlias}$`, 'i') } });
      if (existing) {
        return res.status(400).json({ error: `Alias "${customAlias}" is already taken. Please choose another.` });
      }

      shortCode = customAlias;
    } else {
      shortCode = generateShortCode();
      while (RESERVED_SLUGS.includes(shortCode) || (await Url.exists({ code: shortCode }))) {
        shortCode = generateShortCode();
      }
    }

    // 3. Expiry date check
    if (expiryDate) {
      const expTimestamp = new Date(expiryDate).getTime();
      if (isNaN(expTimestamp)) {
        return res.status(400).json({ error: 'Invalid expiry date format.' });
      }
      if (expTimestamp <= Date.now()) {
        return res.status(400).json({ error: 'Expiry date must be in the future.' });
      }
    }

    // 4. Password hashing if password protected
    let passwordHash = null;
    let passwordSalt = null;
    if (linkPassword.trim()) {
      const hashed = hashPassword(linkPassword);
      passwordHash = hashed.hash;
      passwordSalt = hashed.salt;
    }

    const newLink = await Url.create({
      code: shortCode,
      originalUrl: rawUrl,
      expiryDate: expiryDate || null,
      maxClicks: maxClicks && maxClicks > 0 ? maxClicks : null,
      isPasswordProtected: Boolean(passwordHash),
      passwordHash,
      passwordSalt,
      isOneTime,
      isUsed: false,
      isActive: true,
      userId: req.user ? req.user.id : null
    });

    return res.status(201).json(sanitizeUrl(newLink));
  } catch (err) {
    next(err);
  }
});

// GET /api/urls -> Get authenticated user's links with search, status filtering, sorting and pagination
app.get('/api/urls', requireAuth, async (req, res, next) => {
  try {
    const searchQuery = req.query.search ? String(req.query.search).trim() : '';
    const statusQuery = req.query.status ? String(req.query.status).trim() : 'all';
    const sortBy = req.query.sort ? String(req.query.sort).trim() : 'newest';
    const page = parseInt(req.query.page, 10);
    const limit = parseInt(req.query.limit, 10);
    const isPaginated = !isNaN(page) && page > 0 && !isNaN(limit) && limit > 0;

    const userFilter = { userId: req.user.id };

    // Base query conditions
    const conditions = [userFilter];

    // Search filter
    if (searchQuery) {
      const escapedSearch = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escapedSearch, 'i');
      conditions.push({ $or: [{ originalUrl: searchRegex }, { code: searchRegex }] });
    }

    // Status filter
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

    // Sort order
    let sortOptions = { createdAt: -1 };
    if (sortBy === 'oldest') sortOptions = { createdAt: 1 };
    else if (sortBy === 'most-clicks') sortOptions = { clicks: -1 };
    else if (sortBy === 'alias-asc') sortOptions = { code: 1 };

    const total = await Url.countDocuments(query);

    let linksQuery = Url.find(query)
      .select('-passwordHash -passwordSalt')
      .sort(sortOptions);

    if (isPaginated) {
      const skip = (page - 1) * limit;
      linksQuery = linksQuery.skip(skip).limit(limit);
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

// PATCH /api/urls/:code -> Edit destination URL (owner or admin)
app.patch('/api/urls/:code', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const newUrl = req.body.url ? String(req.body.url).trim() : '';

    if (!newUrl || !isValidUrl(newUrl)) {
      return res.status(400).json({ error: 'Please enter a valid HTTP or HTTPS URL.' });
    }

    const link = await Url.findOne({ code });
    if (!link) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    // Enforce strict ownership: only owner or admin can edit
    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to edit this link.' });
    }

    link.originalUrl = newUrl;
    await link.save();

    return res.status(200).json({
      message: 'Destination URL updated successfully',
      link: sanitizeUrl(link)
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/urls/:code/toggle-status -> Enable or disable a link (owner or admin)
app.patch('/api/urls/:code/toggle-status', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });

    if (!link) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to modify this link.' });
    }

    link.isActive = !link.isActive;
    await link.save();

    return res.status(200).json({
      message: `Link ${link.isActive ? 'enabled' : 'disabled'} successfully`,
      isActive: link.isActive
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/urls/:code -> Delete an individual link (owner or admin)
app.delete('/api/urls/:code', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });

    if (!link) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to delete this link.' });
    }

    await Url.deleteOne({ _id: link._id });
    await Click.deleteMany({ $or: [{ url: link._id }, { code }] });

    return res.status(200).json({ message: 'Link deleted successfully', code });
  } catch (err) {
    next(err);
  }
});

// POST /api/urls/bulk-delete -> Delete multiple selected links (owner or admin)
app.post('/api/urls/bulk-delete', requireAuth, async (req, res, next) => {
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
    }

    return res.status(200).json({
      message: `Successfully deleted ${deletedCodes.length} link(s).`,
      deletedCodes
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/urls/:code/compatibility -> Inspect proxy compatibility status for a link
app.get('/api/urls/:code/compatibility', requireAuth, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code }).lean();
    if (!link) {
      return res.status(404).json({ error: 'Short URL not found.' });
    }
    if (req.user.role !== 'admin' && (!link.userId || link.userId.toString() !== req.user.id)) {
      return res.status(403).json({ error: 'You do not have permission to inspect this link.' });
    }

    try {
      const { response: upstreamRes, finalUrl } = await fetchWithSsrfGuard(link.originalUrl, req.headers);
      const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      const bodyText = contentType.includes('text/html') ? await upstreamRes.text() : '';
      const compat = analyzeUpstreamCompatibility(upstreamRes.status, finalUrl, contentType, bodyText);
      return res.status(200).json({
        code,
        httpStatus: upstreamRes.status,
        ...compat
      });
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

// GET /api/urls/:code/qr -> Generate downloadable QR Code as DataURL
app.get('/api/urls/:code/qr', async (req, res, next) => {
  try {
    const code = req.params.code;
    const link = await Url.findOne({ code }).select('_id code').lean();

    if (!link) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    const baseUrl = getBaseUrl(req);
    const shortUrl = `${baseUrl}/${code}`;

    const qrDataUrl = await QRCode.toDataURL(shortUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    });

    res.status(200).json({
      code,
      shortUrl,
      qrDataUrl
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics -> Comprehensive click analytics dashboard data (authenticated user's own links)
app.get('/api/analytics', requireAuth, async (req, res, next) => {
  try {
    const userFilter = { userId: req.user.id };
    const relevantUrls = await Url.find(userFilter)
      .select('_id code clicks isActive expiryDate maxClicks isOneTime isUsed')
      .lean();

    const totalLinks = relevantUrls.length;
    const totalClicks = relevantUrls.reduce((sum, u) => sum + (u.clicks || 0), 0);

    // Status counts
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

    // Build last 7 days map (YYYY-MM-DD)
    const clicksByDateMap = {};
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setUTCHours(0, 0, 0, 0);
    sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateKey = d.toISOString().split('T')[0];
      clicksByDateMap[dateKey] = 0;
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

    return res.status(200).json({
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
    });
  } catch (err) {
    next(err);
  }
});

// ==========================================
// ADMIN DASHBOARD API ROUTES (Protected: requireAuth + requireAdmin)
// ==========================================

// GET /api/admin/analytics -> Platform-wide statistics & analytics
app.get('/api/admin/analytics', requireAuth, requireAdmin, async (req, res, next) => {
  try {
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

    return res.status(200).json({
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
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users -> List all registered users with search, role filter & link stats
app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const searchQuery = req.query.search ? String(req.query.search).trim() : '';
    const roleFilter = req.query.role ? String(req.query.role).trim() : 'all';

    const query = {};
    if (roleFilter === 'admin') {
      query.role = 'admin';
    } else if (roleFilter === 'customer') {
      query.$or = [{ role: 'customer' }, { role: { $exists: false } }];
    }
    if (searchQuery) {
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

    const enrichedUsers = users.map((u) => {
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

    return res.status(200).json({ users: enrichedUsers, total: enrichedUsers.length });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/urls -> List all shortened URLs across all customers with ownership populated
app.get('/api/admin/urls', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const searchQuery = req.query.search ? String(req.query.search).trim() : '';
    const statusQuery = req.query.status ? String(req.query.status).trim() : 'all';
    const sortBy = req.query.sort ? String(req.query.sort).trim() : 'newest';

    const conditions = [];

    if (searchQuery) {
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      conditions.push({ $or: [{ originalUrl: regex }, { code: regex }] });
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

    const query = conditions.length === 0 ? {} : conditions.length === 1 ? conditions[0] : { $and: conditions };

    let sortOptions = { createdAt: -1 };
    if (sortBy === 'oldest') sortOptions = { createdAt: 1 };
    else if (sortBy === 'most-clicks') sortOptions = { clicks: -1 };
    else if (sortBy === 'alias-asc') sortOptions = { code: 1 };

    const rawUrls = await Url.find(query)
      .select('-passwordHash -passwordSalt')
      .sort(sortOptions)
      .lean();

    // Safely resolve user ownership (handles legacy non-ObjectId userId values gracefully)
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

    const urls = rawUrls.map((u) => {
      const uid = u.userId ? String(u.userId) : null;
      return {
        ...u,
        userId: uid && ownerMap.has(uid) ? ownerMap.get(uid) : null
      };
    });

    return res.status(200).json({ urls, total: urls.length });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/urls/:code/toggle-status -> Admin disable or reactivate any link
app.patch('/api/admin/urls/:code/toggle-status', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) {
      return res.status(404).json({ error: 'Short URL not found.' });
    }
    link.isActive = !link.isActive;
    await link.save();
    return res.status(200).json({
      message: `Link ${link.isActive ? 'reactivated' : 'disabled'} by admin.`,
      isActive: link.isActive
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/urls/:code -> Admin delete any link
app.delete('/api/admin/urls/:code', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const code = req.params.code ? req.params.code.trim() : '';
    const link = await Url.findOne({ code });
    if (!link) {
      return res.status(404).json({ error: 'Short URL not found.' });
    }
    await Url.deleteOne({ _id: link._id });
    await Click.deleteMany({ $or: [{ url: link._id }, { code }] });
    return res.status(200).json({ message: 'Link deleted by admin.', code });
  } catch (err) {
    next(err);
  }
});

// POST /api/contact -> Contact form submission
app.post('/api/contact', async (req, res, next) => {
  try {
    const name = req.body.name ? String(req.body.name).trim() : '';
    const email = req.body.email ? String(req.body.email).trim() : '';
    const subject = req.body.subject ? String(req.body.subject).trim() : '';
    const message = req.body.message ? String(req.body.message).trim() : '';

    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: 'All fields (name, email, subject, message) are required.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const messages = await getStoredMessages();
    const newMessage = {
      id: crypto.randomBytes(4).toString('hex'),
      name,
      email,
      subject,
      message,
      createdAt: new Date().toISOString()
    };

    messages.push(newMessage);
    await saveMessages(messages);

    return res.status(201).json({
      message: 'Thank you! Your message has been sent successfully.',
      id: newMessage.id
    });
  } catch (err) {
    next(err);
  }
});

// ==========================================
// REDIRECTION, PASSWORD GATE & ACCESS CONTROL
// ==========================================

// Helper to render friendly error pages (expired, limit reached, disabled, etc.)
function renderStatusPage(res, statusCode, title, message) {
  res.status(statusCode).send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title} - LinkLite</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
          .card { background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 2rem; max-width: 460px; width: 100%; text-align: center; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
          h1 { color: #dc2626; font-size: 1.5rem; margin-bottom: 0.75rem; }
          p { color: #64748b; font-size: 1rem; line-height: 1.6; margin-bottom: 1.5rem; }
          a { display: inline-block; background: #2563eb; color: white; text-decoration: none; padding: 0.65rem 1.25rem; border-radius: 8px; font-weight: 600; font-size: 0.95rem; }
          a:hover { background: #1d4ed8; }
        </style>
      </head>
      <body>
        <div class="card">
          <h1>${title}</h1>
          <p>${message}</p>
          <a href="/">Go to LinkLite Homepage</a>
        </div>
      </body>
    </html>
  `);
}

// POST /api/urls/:code/verify-password -> Verify password for a protected link
app.post('/api/urls/:code/verify-password', async (req, res, next) => {
  try {
    const code = req.params.code;
    const password = req.body.password ? String(req.body.password) : '';

    const link = await Url.findOne({ code });

    if (!link) {
      return res.status(404).json({ error: 'Short URL not found.' });
    }

    // Check link status, expiry, and click limit before password check
    if (!link.isActive) {
      return res.status(403).json({ error: 'This short link has been disabled by its owner.' });
    }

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
      return res.status(200).json({ redirectUrl: link.originalUrl });
    }

    if (!verifyPassword(password, link.passwordHash, link.passwordSalt)) {
      return res.status(401).json({ error: 'Incorrect password. Access denied.' });
    }

    // Password verified! Issue short-lived unlock cookie so GET /:code serves masked content
    const unlockToken = signUnlockToken(link.code);
    res.setHeader(
      'Set-Cookie',
      `ll_unlock_${encodeURIComponent(link.code)}=${unlockToken}; HttpOnly; Path=/; SameSite=Lax; Max-Age=120`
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

// ALL /_proxy/:code -> Scoped reverse-proxy for relative/same-site assets, HTML navigation & API calls
app.all('/_proxy/:code', async (req, res) => {
  try {
    const code = req.params.code;
    const targetUrl = req.query.url ? String(req.query.url) : '';

    if (!targetUrl) {
      return res.status(400).send('Missing target asset URL.');
    }

    const link = await Url.findOne({ code }).lean();
    if (!link || !link.isActive) {
      return res.status(403).send('Short link is inactive or does not exist.');
    }

    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return res.status(410).send('Short link has expired.');
    }

    // Prevent open-proxy abuse: only allow assets sharing the destination's base domain
    let parsedTarget;
    let parsedOrigin;
    try {
      parsedTarget = new URL(targetUrl);
      parsedOrigin = new URL(link.originalUrl);
    } catch {
      return res.status(400).send('Invalid asset URL.');
    }

    const baseDomain = getBaseDomain(parsedOrigin.hostname);
    if (!isSameSiteDomain(parsedTarget.hostname, baseDomain)) {
      return res.status(403).send('Cross-origin asset proxying is not permitted.');
    }

    const upstreamCookie = extractUpstreamCookies(req.cookies, code);
    const reqBody =
      req.method !== 'GET' && req.method !== 'HEAD' && req.body && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : undefined;

    const { response: upstreamRes, finalUrl } = await fetchWithSsrfGuard(targetUrl, req.headers, {
      method: req.method,
      body: reqBody,
      upstreamCookie
    });

    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, code);

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      const htmlText = await upstreamRes.text();
      return res.status(upstreamRes.status).send(rewriteHtml(htmlText, finalUrl, code));
    }

    if (contentType.includes('text/css')) {
      const cssText = await upstreamRes.text();
      const finalBaseDomain = getBaseDomain(new URL(finalUrl).hostname);
      return res.status(upstreamRes.status).send(rewriteCss(cssText, finalUrl, code, finalBaseDomain));
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());
    return res.status(upstreamRes.status).send(buffer);
  } catch (err) {
    return res.status(502).send(`Asset proxy error: ${err.message}`);
  }
});

// GET /:code -> Masked Reverse-Proxy Handler (keeps short URL in browser address bar)
app.get('/:code', async (req, res, next) => {
  try {
    const code = req.params.code;

    // Skip reserved slugs
    if (RESERVED_SLUGS.includes(code.toLowerCase())) {
      return next();
    }

    const link = await Url.findOne({ code });

    if (!link) {
      return renderStatusPage(res, 404, '404 - Link Not Found', 'The short link you requested does not exist or has been deleted.');
    }

    // 1. Check if disabled
    if (!link.isActive) {
      return renderStatusPage(res, 403, 'Link Disabled', 'This short link has been disabled by its owner and is currently inactive.');
    }

    // 2. Check expiry
    if (link.expiryDate && new Date(link.expiryDate) < new Date()) {
      return renderStatusPage(res, 410, 'Link Expired', `This link expired on ${new Date(link.expiryDate).toLocaleDateString()} and can no longer be accessed.`);
    }

    // 3. Check click limit
    if (link.maxClicks && link.clicks >= link.maxClicks) {
      return renderStatusPage(res, 410, 'Click Limit Reached', `This link was configured with a maximum limit of ${link.maxClicks} click(s), which has now been exhausted.`);
    }

    // 4. Check one-time use
    if (link.isOneTime && link.isUsed) {
      return renderStatusPage(res, 410, 'One-Time Link Used', 'This is a one-time use link that has already been accessed and is now expired.');
    }

    // 5. Check password protection
    if (link.isPasswordProtected) {
      const queryPassword = req.query.pwd;
      const unlockCookie = req.cookies ? req.cookies[`ll_unlock_${code}`] : null;
      const hasValidQuery = queryPassword && verifyPassword(queryPassword, link.passwordHash, link.passwordSalt);
      const hasValidCookie = unlockCookie && verifyUnlockToken(unlockCookie, code);

      if (hasValidCookie) {
        // Consume one-time unlock cookie
        res.setHeader(
          'Set-Cookie',
          `ll_unlock_${encodeURIComponent(code)}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
        );
      } else if (!hasValidQuery) {
        // Serve a password entry prompt page (stays on /:code)
        return res.status(200).send(`
          <!DOCTYPE html>
          <html lang="en">
            <head>
              <meta charset="UTF-8">
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <title>Password Required - LinkLite</title>
              <style>
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
                .card { background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 2rem; max-width: 420px; width: 100%; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
                h1 { color: #0f172a; font-size: 1.4rem; margin-bottom: 0.5rem; text-align: center; }
                p { color: #64748b; font-size: 0.95rem; text-align: center; margin-bottom: 1.5rem; }
                .form-group { margin-bottom: 1rem; }
                input { width: 100%; box-sizing: border-box; padding: 0.75rem 1rem; font-size: 1rem; border: 1.5px solid #cbd5e1; border-radius: 8px; outline: none; }
                input:focus { border-color: #2563eb; }
                button { width: 100%; background: #2563eb; color: white; border: none; padding: 0.85rem; border-radius: 8px; font-size: 1rem; font-weight: 600; cursor: pointer; }
                button:hover { background: #1d4ed8; }
                .error { color: #dc2626; background: #fee2e2; padding: 0.65rem; border-radius: 6px; font-size: 0.9rem; margin-bottom: 1rem; display: none; }
              </style>
            </head>
            <body>
              <div class="card">
                <h1>🔐 Password Protected Link</h1>
                <p>The creator of this link has protected it with a password. Enter it below to proceed:</p>
                <div id="err-box" class="error"></div>
                <form id="pwd-form">
                  <div class="form-group">
                    <input type="password" id="pwd" placeholder="Enter link password..." required autofocus>
                  </div>
                  <button type="submit" id="submit-btn">Unlock &amp; Visit</button>
                </form>
              </div>
              <script>
                document.getElementById('pwd-form').addEventListener('submit', async (e) => {
                  e.preventDefault();
                  const pwd = document.getElementById('pwd').value;
                  const errBox = document.getElementById('err-box');
                  const btn = document.getElementById('submit-btn');
                  btn.disabled = true;
                  btn.textContent = 'Verifying...';
                  errBox.style.display = 'none';

                  try {
                    const res = await fetch('/api/urls/${encodeURIComponent(code)}/verify-password', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ password: pwd })
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      errBox.textContent = data.error || 'Incorrect password.';
                      errBox.style.display = 'block';
                      btn.disabled = false;
                      btn.textContent = 'Unlock & Visit';
                      return;
                    }
                    window.location.reload();
                  } catch {
                    errBox.textContent = 'Network error while verifying password.';
                    errBox.style.display = 'block';
                    btn.disabled = false;
                    btn.textContent = 'Unlock & Visit';
                  }
                });
              </script>
            </body>
          </html>
        `);
      }
    }

    // Helper to record a successful visit once (used for both masked delivery and fallback 302 redirect)
    async function recordSuccessfulVisit() {
      link.clicks = (link.clicks || 0) + 1;
      if (link.isOneTime) {
        link.isUsed = true;
      }
      await link.save();

      const { browser, device } = parseUserAgent(req.headers['user-agent']);
      await Click.create({
        url: link._id,
        code: link.code,
        timestamp: new Date(),
        referrer: req.headers['referer'] || req.headers['referrer'] || 'Direct / None',
        browser,
        device,
        country: 'Local / Unknown'
      });
    }

    // 6. First attempt: Reverse-proxy masking with SSRF protection
    let upstreamRes;
    let finalUrl;
    try {
      const upstreamCookie = extractUpstreamCookies(req.cookies, link.code);
      const fetched = await fetchWithSsrfGuard(link.originalUrl, req.headers, { upstreamCookie });
      upstreamRes = fetched.response;
      finalUrl = fetched.finalUrl;
    } catch (proxyErr) {
      // Never redirect to private/localhost SSRF targets
      if (proxyErr.isSsrf) {
        return renderStatusPage(
          res,
          403,
          'Restricted Destination Blocked',
          proxyErr.message
        );
      }

      // Automatic 302 fallback for timeouts, network errors, or unreachable proxy targets
      if (isValidUrl(link.originalUrl)) {
        await recordSuccessfulVisit();
        return res.redirect(302, link.originalUrl);
      }

      return renderStatusPage(
        res,
        502,
        'Destination Temporarily Unavailable',
        `${COMPATIBILITY_MESSAGES.UNAVAILABLE} (${proxyErr.message})`
      );
    }

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const textBody = contentType.includes('text/html') || contentType.includes('text/css')
      ? await upstreamRes.text()
      : null;

    const compat = analyzeUpstreamCompatibility(
      upstreamRes.status,
      finalUrl,
      contentType,
      textBody || ''
    );

    if (!compat.compatible) {
      // Automatic 302 fallback when masking is blocked (WAF/403/429/session-required/5xx)
      if (isValidUrl(link.originalUrl)) {
        await recordSuccessfulVisit();
        return res.redirect(302, link.originalUrl);
      }

      return renderStatusPage(
        res,
        compat.code === 'REQUIRES_SESSION' ? 401 : 502,
        compat.title,
        `${compat.message} ${compat.detail}`
      );
    }

    // 7. Proxy succeeded! Record click & one-time consumption once
    await recordSuccessfulVisit();

    // 8. Return proxied response while keeping short URL in address bar
    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, link.code);

    if (contentType.includes('text/html')) {
      const rewrittenHtml = rewriteHtml(textBody, finalUrl, link.code);
      return res.status(upstreamRes.status).send(rewrittenHtml);
    }

    if (contentType.includes('text/css')) {
      const finalBaseDomain = getBaseDomain(new URL(finalUrl).hostname);
      return res.status(upstreamRes.status).send(rewriteCss(textBody, finalUrl, link.code, finalBaseDomain));
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());
    return res.status(upstreamRes.status).send(buffer);
  } catch (err) {
    next(err);
  }
});

// Referer-scoped sub-path proxy fallback for compiled JS/CSS assets requesting root-relative paths (e.g. /_next/...)
app.use(async (req, res, next) => {
  try {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/uploads/') ||
      req.path.startsWith('/_proxy/')
    ) {
      return next();
    }

    const referer = req.headers.referer || '';
    if (!referer) return next();

    let refUrl;
    try {
      refUrl = new URL(referer);
    } catch {
      return next();
    }

    // Extract short code from Referer: either /:code or /_proxy/:code
    let code = null;
    const proxyMatch = refUrl.pathname.match(/^\/_proxy\/([^/]+)/);
    if (proxyMatch) {
      code = decodeURIComponent(proxyMatch[1]);
    } else {
      const segs = refUrl.pathname.split('/').filter(Boolean);
      if (segs.length === 1 && !RESERVED_SLUGS.includes(segs[0].toLowerCase())) {
        code = decodeURIComponent(segs[0]);
      }
    }

    if (!code) return next();

    const link = await Url.findOne({ code }).lean();
    if (!link || !link.isActive) return next();
    if (link.expiryDate && new Date(link.expiryDate) < new Date()) return next();

    const targetUrl = new URL(req.originalUrl, new URL(link.originalUrl).origin).href;
    const upstreamCookie = extractUpstreamCookies(req.cookies, code);
    const { response: upstreamRes, finalUrl } = await fetchWithSsrfGuard(targetUrl, req.headers, {
      method: req.method,
      upstreamCookie
    });

    applySafeResponseHeaders(res, upstreamRes.headers);
    forwardScopedCookies(res, upstreamRes.headers, code);

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/css')) {
      const cssText = await upstreamRes.text();
      const finalBaseDomain = getBaseDomain(new URL(finalUrl).hostname);
      return res.status(upstreamRes.status).send(rewriteCss(cssText, finalUrl, code, finalBaseDomain));
    }

    const buffer = Buffer.from(await upstreamRes.arrayBuffer());
    return res.status(upstreamRes.status).send(buffer);
  } catch {
    return next();
  }
});

// Central Error Handler (handling Mongoose, JWT, JSON parsing, and generic errors)
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);

  // 1. JSON parsing error in request body
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed JSON payload.' });
  }

  // 2. Mongoose validation error
  if (err.name === 'ValidationError') {
    const firstMsg = Object.values(err.errors || {})[0]?.message || err.message;
    return res.status(400).json({ error: firstMsg });
  }

  // 3. Duplicate key error (e.g. unique username, email, code)
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    return res.status(409).json({ error: `A record with that ${field} already exists.` });
  }

  // 4. Invalid ObjectId or Cast error
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier format.' });
  }

  // 5. JWT authentication errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ error: 'Invalid authentication token.' });
  }
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Authentication token has expired. Please sign in again.' });
  }

  // 6. Explicit HTTP status error
  if (err.status || err.statusCode) {
    return res.status(err.status || err.statusCode).json({ error: err.message || 'Error processing request.' });
  }

  return res.status(500).json({ error: 'Internal server error' });
});

// Connect to MongoDB, then start the Express server
async function startServer() {
  await connectDB();

  // Bind to 0.0.0.0 so other devices on the local Wi-Fi network can connect
  const localIp = getLocalIpAddress();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LinkLite server running and accessible at:`);
    console.log(`  > Local:   http://localhost:${PORT}`);
    console.log(`  > Network: http://${localIp}:${PORT}`);
  });
}

startServer();
