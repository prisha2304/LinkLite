const jwt = require('jsonwebtoken');
const User = require('../models/User');
const env = require('../config/env');

const JWT_SECRET = env.JWT_SECRET;
const JWT_EXPIRES_IN = '7d';

function getCookieFlags(maxAgeSeconds) {
  const useCrossSiteSecure = env.isProduction && env.CLIENT_URL.startsWith('https://');
  const sameSite = useCrossSiteSecure ? 'SameSite=None; Secure' : 'SameSite=Lax';
  return `HttpOnly; Path=/; ${sameSite}; Max-Age=${maxAgeSeconds}`;
}

/**
 * Sign a JWT token for a user
 */
function signToken(user) {
  const payload = {
    id: user._id ? user._id.toString() : user.id,
    username: user.username,
    email: user.email,
    role: user.role || 'customer'
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

/**
 * Helper to set standard HttpOnly JWT cookie
 */
function setAuthCookie(res, token) {
  res.setHeader('Set-Cookie', `jwt_token=${token}; ${getCookieFlags(7 * 24 * 60 * 60)}`);
}

/**
 * Helper to clear JWT cookie on signout
 */
function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `jwt_token=; ${getCookieFlags(0)}`);
}

/**
 * Optional authentication middleware:
 * Attaches user to req.user if a valid JWT or cookie is provided,
 * while allowing anonymous requests to proceed with req.user = null.
 */
async function authenticateUser(req, res, next) {
  try {
    let token = null;

    // 1. Authorization: Bearer <token>
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1].trim();
    }

    // 2. HttpOnly Cookie fallback
    if (!token && req.cookies) {
      token = req.cookies.jwt_token || req.cookies.token;
    }

    if (!token) {
      req.user = null;
      return next();
    }

    // Verify JWT
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || !decoded.id) {
      req.user = null;
      return next();
    }

    // Fetch user from MongoDB
    const user = await User.findById(decoded.id);
    if (!user) {
      req.user = null;
      return next();
    }

    req.user = user.toSafeObject();
    req.token = token;
    next();
  } catch (err) {
    // If token is invalid or expired, continue as unauthenticated
    req.user = null;
    next();
  }
}

/**
 * Strict authentication guard middleware:
 * Rejects unauthenticated requests with 401.
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  next();
}

/**
 * Role-based authorization middleware:
 * Rejects requests whose authenticated user does not have one of the allowed roles.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Access denied. You do not have permission to access this resource.'
      });
    }
    next();
  };
}

const requireAdmin = requireRole('admin', 'PLATFORM_ADMIN');

function signUnlockToken(code) {
  return jwt.sign({ unlockCode: code }, JWT_SECRET, { expiresIn: '2m' });
}

function verifyUnlockToken(token, code) {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded && decoded.unlockCode === code;
  } catch {
    return false;
  }
}

module.exports = {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  authenticateUser,
  requireAuth,
  requireRole,
  requireAdmin,
  signUnlockToken,
  verifyUnlockToken
};
