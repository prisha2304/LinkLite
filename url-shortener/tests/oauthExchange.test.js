
const { spawn } = require('child_process');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');
const { resolveGoogleOAuthUser } = require('../routes/authRoutes');

const PORT = 3094;
const BASE = `http://127.0.0.1:${PORT}`;

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function waitForServer(srv) {
  for (let i = 0; i < 30; i++) {
    if (srv.exitCode !== null) {
      throw new Error(
        `Test server exited before becoming ready. Exit code: ${srv.exitCode}`
      );
    }

    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // Server may still be starting.
    }

    await new Promise((r) => setTimeout(r, 400));
  }

  throw new Error('Server did not start in time. Check [SERVER ERROR] logs above.');
}

function createInMemoryUserModel(initialUsers = []) {
  const records = initialUsers.map((u) => ({
    ...u,
    save: async function () {
      return this;
    }
  }));

  return {
    records,

    async findOne(query) {
      return (
        records.find((r) => {
          if (query.googleId !== undefined) {
            return r.googleId === query.googleId;
          }

          if (query.email !== undefined) {
            return r.email === query.email;
          }

          return false;
        }) || null
      );
    },

    async findOneAndUpdate(filter, update) {
      const target = records.find((r) => {
        if (filter._id !== undefined && r._id !== filter._id) {
          return false;
        }

        if (filter.$or) {
          return filter.$or.some((cond) => {
            if (cond.googleId === null) {
              return r.googleId === null;
            }

            if (cond.googleId && cond.googleId.$exists === false) {
              return r.googleId === undefined;
            }

            if (cond.googleId !== undefined) {
              return r.googleId === cond.googleId;
            }

            return false;
          });
        }

        return true;
      });

      if (!target) return null;

      if (update && update.$set) {
        Object.assign(target, update.$set);
      }

      return target;
    },

    async exists(query) {
      return records.some((r) => {
        if (query.username !== undefined) {
          return r.username === query.username;
        }

        return false;
      });
    },

    async create(doc) {
      const created = {
        _id: `mock_${records.length + 1}`,
        ...doc,
        save: async function () {
          return this;
        }
      };

      records.push(created);
      return created;
    }
  };
}

async function runAccountLinkingUnitTests() {
  // Case A: Existing email/password user + verified Google email.
  const mockA = createInMemoryUserModel([
    {
      _id: 'user_existing_1',
      username: 'mainuser',
      email: 'main@example.com',
      passwordHash: 'existing_hash_123',
      passwordSalt: 'existing_salt_123',
      googleId: null,
      avatar: '',
      role: 'customer'
    }
  ]);

  const linkedUser = await resolveGoogleOAuthUser(
    {
      sub: 'google_sub_111',
      email: 'MAIN@example.com',
      email_verified: true,
      picture: 'https://lh3.googleusercontent.com/avatar.png',
      name: 'Main User'
    },
    mockA
  );

  assert(
    linkedUser._id === 'user_existing_1',
    'Should reuse existing user without creating duplicate'
  );
  assert(mockA.records.length === 1, 'Should not create duplicate user');
  assert(linkedUser.googleId === 'google_sub_111', 'Should link googleId');
  assert(
    linkedUser.passwordHash === 'existing_hash_123',
    'Must preserve existing passwordHash'
  );
  assert(
    linkedUser.passwordSalt === 'existing_salt_123',
    'Must preserve existing passwordSalt'
  );
  assert(linkedUser.role === 'customer', 'Must preserve existing role');

  console.log(
    '✓ Unit 1: Verified email safely links Google ID and preserves password, role & account'
  );

  // Case B: Unverified Google email must be rejected.
  const mockB = createInMemoryUserModel([
    {
      _id: 'user_existing_2',
      username: 'victim',
      email: 'victim@example.com',
      passwordHash: 'hash_abc',
      passwordSalt: 'salt_abc',
      googleId: null,
      role: 'customer'
    }
  ]);

  let unverifiedRejected = false;

  try {
    await resolveGoogleOAuthUser(
      {
        sub: 'google_sub_222',
        email: 'victim@example.com',
        email_verified: false
      },
      mockB
    );
  } catch (err) {
    unverifiedRejected = err.oauthReason === 'email_not_verified';
  }

  assert(unverifiedRejected, 'Unverified Google email must be rejected');
  assert(
    mockB.records[0].googleId === null,
    'Unverified email must NOT link googleId'
  );

  console.log('✓ Unit 2: Unverified Google email rejected without linking');

  // Case C: Returning Google ID login.
  const returningUser = await resolveGoogleOAuthUser(
    {
      sub: 'google_sub_111',
      email: 'main@example.com',
      email_verified: true
    },
    mockA
  );

  assert(
    returningUser._id === 'user_existing_1',
    'Should find existing user by googleId first'
  );

  console.log('✓ Unit 3: Google ID lookup succeeds on subsequent logins');

  // Case D: Email already linked to a different Google ID.
  let mismatchRejected = false;

  try {
    await resolveGoogleOAuthUser(
      {
        sub: 'google_sub_DIFFERENT',
        email: 'main@example.com',
        email_verified: true
      },
      mockA
    );
  } catch (err) {
    mismatchRejected = err.oauthReason === 'account_mismatch';
  }

  assert(
    mismatchRejected,
    'Mismatched Google ID for existing linked email must be rejected'
  );

  // Case E: Google ID linked to a different email.
  let reverseMismatch = false;

  try {
    await resolveGoogleOAuthUser(
      {
        sub: 'google_sub_111',
        email: 'other@example.com',
        email_verified: true
      },
      mockA
    );
  } catch (err) {
    reverseMismatch = err.oauthReason === 'account_mismatch';
  }

  assert(
    reverseMismatch,
    'Mismatched email for existing googleId must be rejected'
  );

  console.log('✓ Unit 4: Mismatched Google ID / email linking rejected');

  // Case F: Legacy PLATFORM_ADMIN account missing username.
  const roleEnum = User.schema.path('role').enumValues;

  assert(
    roleEnum.includes('PLATFORM_ADMIN'),
    'User schema role enum must include PLATFORM_ADMIN'
  );

  const legacyAdminModel = createInMemoryUserModel([
    {
      _id: 'legacy_platform_admin_1',
      email: 'platform.admin@example.com',
      passwordHash: 'admin_hash_xyz',
      passwordSalt: 'admin_salt_xyz',
      googleId: null,
      avatar: '',
      role: 'PLATFORM_ADMIN',
      save: async () => {
        throw new Error(
          'save() must NOT be called for legacy OAuth linking (would fail missing username validation)'
        );
      }
    }
  ]);

  const linkedAdmin = await resolveGoogleOAuthUser(
    {
      sub: 'google_sub_admin_999',
      email: 'platform.admin@example.com',
      email_verified: true,
      picture: 'https://lh3.googleusercontent.com/admin.png'
    },
    legacyAdminModel
  );

  assert(
    linkedAdmin._id === 'legacy_platform_admin_1',
    'Must preserve existing PLATFORM_ADMIN account ID'
  );
  assert(
    linkedAdmin.role === 'PLATFORM_ADMIN',
    'Must preserve PLATFORM_ADMIN role (never downgrade)'
  );
  assert(
    linkedAdmin.googleId === 'google_sub_admin_999',
    'Must link googleId'
  );
  assert(
    linkedAdmin.passwordHash === 'admin_hash_xyz',
    'Must preserve passwordHash'
  );
  assert(
    linkedAdmin.passwordSalt === 'admin_salt_xyz',
    'Must preserve passwordSalt'
  );

  console.log(
    '✓ Unit 5: Legacy PLATFORM_ADMIN (missing username) links Google safely without downgrading role'
  );
}

async function run() {
  await runAccountLinkingUnitTests();

  console.log('\nStarting test server...');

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

  // Log server output to reveal startup failures.
  srv.stdout.on('data', (data) => {
    process.stdout.write(`[SERVER] ${data}`);
  });

  srv.stderr.on('data', (data) => {
    process.stderr.write(`[SERVER ERROR] ${data}`);
  });

  srv.on('error', (err) => {
    console.error('[SERVER SPAWN ERROR]', err);
  });

  srv.on('exit', (code, signal) => {
    console.log(`[SERVER EXIT] code=${code}, signal=${signal}`);
  });

  try {
    await waitForServer(srv);

    console.log('✓ Test server is ready');

    const gRes = await fetch(`${BASE}/api/auth/google`, {
      redirect: 'manual'
    });

    assert(
      gRes.status === 302,
      `Expected 302 from /api/auth/google, got ${gRes.status}`
    );

    const loc = gRes.headers.get('location') || '';
    const parsedLoc = new URL(loc);
    const oauthCode = parsedLoc.searchParams.get('oauth_code');

    assert(
      parsedLoc.searchParams.get('auth') === 'google_success',
      'Missing auth=google_success'
    );
    assert(
      /^[a-f0-9]{48}$/i.test(oauthCode || ''),
      'Missing valid 48-char oauth_code'
    );
    assert(!loc.includes('eyJ'), 'JWT must NEVER appear in redirect URL');

    console.log(
      '✓ 1. /api/auth/google redirected with single-use oauth_code (no JWT in URL)'
    );

    const ex1 = await fetch(`${BASE}/api/auth/oauth-exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode })
    });

    const ex1Data = await ex1.json();

    assert(
      ex1.status === 200 && ex1Data.token && ex1Data.user?.email,
      'OAuth exchange failed'
    );

    console.log(
      '✓ 2. POST /api/auth/oauth-exchange returned JWT token and user'
    );

    const ex2 = await fetch(`${BASE}/api/auth/oauth-exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode })
    });

    assert(
      ex2.status === 400,
      `Expected 400 on reused oauth_code, got ${ex2.status}`
    );

    console.log(
      '✓ 3. Reusing oauth_code rejected with 400 (single-use verified)'
    );

    const meRes = await fetch(`${BASE}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${ex1Data.token}`
      }
    });

    const meData = await meRes.json();

    assert(
      meRes.status === 200 &&
      meData.user &&
      meData.user.email === ex1Data.user.email,
      '/api/auth/me failed with Bearer token'
    );

    console.log(
      '✓ 4. GET /api/auth/me authenticated user via Bearer token without cookies'
    );

    console.log('\nALL GOOGLE OAUTH LINKING & REGRESSION TESTS PASSED!');
  } finally {
    console.log('\nStopping test server...');

    if (srv && srv.exitCode === null && !srv.killed) {
      srv.kill();
    }

    await connectDB();

    await User.deleteOne({
      email: 'alex.google@example.com'
    }).catch(() => { });

    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:');
  console.error(err);
  process.exit(1);
});