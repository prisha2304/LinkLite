const { spawn } = require('child_process');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');

const PORT = 3094;
const BASE = `http://127.0.0.1:${PORT}`;

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Server did not start in time');
}

async function run() {
  // Force Google demo fallback (unset GOOGLE_CLIENT_ID) to test full OAuth redirect -> oauth_code -> exchange -> /api/auth/me
  const srv = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      CLIENT_URL: 'http://localhost:5173',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer();

    // 1. Trigger /api/auth/google -> must redirect with ?auth=google_success&oauth_code=<48-hex> (NO JWT in URL!)
    const gRes = await fetch(`${BASE}/api/auth/google`, { redirect: 'manual' });
    assert(gRes.status === 302, `Expected 302 from /api/auth/google, got ${gRes.status}`);
    const loc = gRes.headers.get('location') || '';
    const parsedLoc = new URL(loc);
    const oauthCode = parsedLoc.searchParams.get('oauth_code');
    assert(parsedLoc.searchParams.get('auth') === 'google_success', 'Missing auth=google_success');
    assert(/^[a-f0-9]{48}$/i.test(oauthCode || ''), 'Missing valid 48-char oauth_code');
    assert(!loc.includes('eyJ'), 'JWT must NEVER appear in redirect URL');
    console.log('✓ 1. /api/auth/google redirected with single-use oauth_code (no JWT in URL)');

    // 2. Exchange oauth_code via POST /api/auth/oauth-exchange
    const ex1 = await fetch(`${BASE}/api/auth/oauth-exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode })
    });
    const ex1Data = await ex1.json();
    assert(ex1.status === 200 && ex1Data.token && ex1Data.user?.email, 'OAuth exchange failed');
    console.log('✓ 2. POST /api/auth/oauth-exchange returned JWT token and user');

    // 3. Reuse of same oauth_code MUST fail (single-use enforcement)
    const ex2 = await fetch(`${BASE}/api/auth/oauth-exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode })
    });
    assert(ex2.status === 400, `Expected 400 on reused oauth_code, got ${ex2.status}`);
    console.log('✓ 3. Reusing oauth_code rejected with 400 (single-use verified)');

    // 4. GET /api/auth/me with Bearer token (simulating cross-origin browser with third-party cookies blocked)
    const meRes = await fetch(`${BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${ex1Data.token}` }
    });
    const meData = await meRes.json();
    assert(meRes.status === 200 && meData.user && meData.user.email === ex1Data.user.email, '/api/auth/me failed with Bearer token');
    console.log('✓ 4. GET /api/auth/me authenticated user via Bearer token without cookies');

    console.log('\nALL GOOGLE OAUTH REGRESSION TESTS PASSED!');
  } finally {
    srv.kill();
    await connectDB();
    await User.deleteOne({ email: 'alex.google@example.com' }).catch(() => {});
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
