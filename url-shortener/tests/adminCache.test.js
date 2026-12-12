const { spawn } = require('child_process');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const redisService = require('../services/redisService');
const { signToken } = require('../middleware/auth');

const PORT = 3093;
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

async function runUnitTest() {
  let getCalled = false;
  let delCalled = false;
  let setCalled = false;
  let keysCalled = false;

  redisService.client = {
    async *scanIterator(opts) {
      assert(opts.MATCH === 'url:code:*', 'SCAN must only match url:code:*');
      // redis v6 scanIterator yields arrays of keys per SCAN cursor
      yield ['url:code:abc123', 'url:code:gfg'];
      yield [];
    },
    type: async (k) => {
      if (typeof k !== 'string') throw new TypeError("arguments[1] must be of type 'string | Buffer', got object instead");
      return 'string';
    },
    ttl: async (k) => {
      if (typeof k !== 'string') throw new TypeError("arguments[1] must be of type 'string | Buffer', got object instead");
      return k === 'url:code:abc123' ? 250 : 120;
    },
    get: async () => { getCalled = true; return null; },
    del: async () => { delCalled = true; },
    set: async () => { setCalled = true; },
    keys: async () => { keysCalled = true; return []; }
  };
  redisService.connected = true;

  const res = await redisService.inspectCachedUrlKeys({ limit: 50 });
  assert(res.available === true && res.count === 2 && res.truncated === false, 'Expected 2 keys');
  assert(res.keys[0].key === 'url:code:abc123' && res.keys[0].type === 'string' && res.keys[0].ttlSeconds === 250, 'Unexpected key metadata');
  assert(!('value' in res.keys[0]) && !('originalUrl' in res.keys[0]), 'Must never return cached values');
  assert(!getCalled && !delCalled && !setCalled && !keysCalled, 'Must never call GET, DEL, SET, or KEYS *');

  redisService.client = null;
  redisService.connected = false;
  console.log('✓ Unit: inspectCachedUrlKeys uses scanIterator(url:code:*), returns only key/type/ttlSeconds, read-only');
}

async function runHttpTests() {
  const srv = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), REDIS_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer();

    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${BASE}/api/admin/cache`);
    assert(unauth.status === 401, `Expected 401 for unauthenticated user, got ${unauth.status}`);
    console.log('✓ HTTP 1: Unauthenticated GET /api/admin/cache rejected with 401');

    // 2. Customer -> 403
    // Use existing customer ID format or sign token for a non-admin role?
    // authenticateUser fetches User.findById, so let's register/use a temp customer or test with invalid/customer
    const ts = Date.now().toString().slice(-6);
    const reg = await fetch(`${BASE}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `c_${ts}`, email: `c_${ts}@example.com`, password: 'Password123!' })
    });
    const regData = await reg.json();
    assert(reg.status === 201, 'Customer signup failed');

    const custRes = await fetch(`${BASE}/api/admin/cache`, {
      headers: { Authorization: `Bearer ${regData.token}` }
    });
    assert(custRes.status === 403, `Expected 403 for customer user, got ${custRes.status}`);
    console.log('✓ HTTP 2: Customer GET /api/admin/cache rejected with 403');

    // 3. Admin -> 200
    const adminLogin = await fetch(`${BASE}/api/auth/admin/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: process.env.ADMIN_EMAIL || 'admin@linklite.com',
        password: process.env.ADMIN_PASSWORD || 'LinkLite@Admin2026'
      })
    });
    const adminData = await adminLogin.json();
    assert(adminLogin.status === 200, 'Admin login failed');

    const adminRes = await fetch(`${BASE}/api/admin/cache`, {
      headers: { Authorization: `Bearer ${adminData.token}` }
    });
    const adminBody = await adminRes.json();
    assert(adminRes.status === 200 && adminBody.available === false && Array.isArray(adminBody.keys), 'Expected 200 graceful response for admin');
    console.log('✓ HTTP 3: Admin GET /api/admin/cache returned 200');

    // Clean up temporary test customer
    const mongoose = require('mongoose');
    const connectDB = require('../config/db');
    const User = require('../models/User');
    await connectDB();
    await User.deleteOne({ email: `c_${ts}@example.com` });
    await mongoose.disconnect();
  } finally {
    srv.kill();
  }
}

(async () => {
  await runUnitTest();
  await runHttpTests();
  console.log('\nALL ADMIN CACHE DIAGNOSTIC TESTS PASSED!');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
