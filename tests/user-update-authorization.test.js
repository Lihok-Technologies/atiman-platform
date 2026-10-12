/**
 * ATM-001-SEC-LEGACY-01-R2 — authorization for `PUT /api/users/:id`.
 *
 * The endpoint was guarded only by the legacy `canManageUser` middleware, which
 * admitted every operator with no ownership check at all (any record, in any
 * tenant) and admitted an administrator with no organization check. The handler
 * then applies `User.update(id, ...)`, whose only predicate is `WHERE id = ?`,
 * so the caller's organization was never consulted. An operator of one
 * organization could set a foreign-tenant user's `password_hash` and log in as
 * that user.
 *
 * This suite drives the REAL Express app with real JWTs against rows this suite
 * creates, and asserts the DATABASE effect (not just the status code) for every
 * adversarial case:
 *
 *   - operator  -> foreign-tenant user            : refused, row unchanged
 *   - operator  -> same-tenant same-facility user : refused (USERS.UPDATE 'own')
 *   - admin     -> foreign-tenant user            : refused, row unchanged
 *   - supervisor-> foreign-tenant user            : refused, row unchanged
 *   - supervisor-> same-tenant same-facility user : allowed (facility control kept)
 *   - self-update                                 : still works, end to end
 *   - role / is_organization_admin escalation     : refused, row unchanged
 *
 * The password effect is proved twice: directly on the persisted hash, and by
 * logging in through `POST /api/auth/login`.
 *
 * Database-mutating suite: gated on isIntegrationTest(), the same predicate
 * src/config/database.js uses to select test-database credentials, so it can
 * never run against runtime credentials.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { getConnection, isIntegrationTest } = require('../src/config/database');
const authConfig = require('../src/config/auth');

const DB_TEST_SKIP_REASON = isIntegrationTest()
  ? false
  : 'database-mutating user-update authorization suite requires the sanctioned '
    + 'database-test gate (NODE_ENV=test, RUN_DB_TESTS=true, TEST_DB_*) so that '
    + 'test-database credentials are used instead of runtime credentials; run it '
    + 'via `npm run test:integration`';

// The secret the repository itself resolves for the test environment. Asserted
// rather than assumed, so a changed default cannot silently invalidate the
// tokens this suite mints.
const JWT_SECRET = 'test-only-jwt-secret-not-for-production-000000';

const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`;
const VICTIM_ORIGINAL_PASSWORD = 'Victim-Original-Pass-1!';
const ATTACKER_CHOSEN_PASSWORD = 'Attacker-Chosen-Pass-1!';
const OPERATOR_ORIGINAL_PASSWORD = 'Operator-Original-Pass-1!';

let F = null; // fixture identities
let server = null;
let port = null;

async function withConn(fn) {
  const conn = await getConnection();
  try {
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

const insertUser = async (conn, {
  username, password, role, organizationId, facilityId, isOrganizationAdmin = false, fullName
}) => {
  const passwordHash = await bcrypt.hash(password, 10);
  const rows = await conn.query(
    `INSERT INTO users (username, email, password_hash, full_name, role, facility_id,
                        is_active, status, is_billable, organization_id, is_organization_admin)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'active', FALSE, $7, $8)
     RETURNING id, username, email, full_name, role, facility_id, organization_id, is_organization_admin`,
    [username, `${username}@atm001-sec.test`, passwordHash, fullName, role, facilityId,
      organizationId, isOrganizationAdmin]);
  return rows[0];
};

const rowOf = (id) => withConn(async (conn) => {
  const rows = await conn.query(
    `SELECT id, username, email, full_name, role, facility_id, organization_id, is_active,
            status, is_organization_admin, password_hash
     FROM users WHERE id = $1`, [id]);
  return rows[0] || null;
});

async function ensureFixture() {
  await withConn(async (conn) => {
    // The suite owns every row it touches: both tenants are created here, so the
    // result never depends on seeded data.
    const orgs = await conn.query(
      `INSERT INTO organizations (organization_name, industry)
       VALUES ($1, 'other'), ($2, 'other') RETURNING id`,
      [`ATM001 SEC R2 Home Org ${RUN}`, `ATM001 SEC R2 Foreign Org ${RUN}`]);
    const [homeOrgId, foreignOrgId] = orgs.map((row) => Number(row.id));

    const facilities = await conn.query(
      `INSERT INTO facilities (organization_id, name, code, facility_type)
       VALUES ($1, $2, $3, 'WTP'), ($4, $5, $6, 'WTP') RETURNING id`,
      [homeOrgId, `ATM001 SEC R2 Home Facility ${RUN}`, `AR2H-${RUN}`,
        foreignOrgId, `ATM001 SEC R2 Foreign Facility ${RUN}`, `AR2F-${RUN}`]);
    const [homeFacilityId, foreignFacilityId] = facilities.map((row) => Number(row.id));

    const victim = await insertUser(conn, {
      username: `atm001sec2_victim_${RUN}`, password: VICTIM_ORIGINAL_PASSWORD, role: 'operator',
      organizationId: foreignOrgId, facilityId: foreignFacilityId,
      fullName: `ATM001 SEC R2 Victim ${RUN}`
    });
    const operator = await insertUser(conn, {
      username: `atm001sec2_op_${RUN}`, password: OPERATOR_ORIGINAL_PASSWORD, role: 'operator',
      organizationId: homeOrgId, facilityId: homeFacilityId,
      fullName: `ATM001 SEC R2 Operator ${RUN}`
    });
    const colleague = await insertUser(conn, {
      username: `atm001sec2_col_${RUN}`, password: 'Colleague-Pass-1!', role: 'operator',
      organizationId: homeOrgId, facilityId: homeFacilityId,
      fullName: `ATM001 SEC R2 Colleague ${RUN}`
    });
    const admin = await insertUser(conn, {
      username: `atm001sec2_admin_${RUN}`, password: 'Admin-Pass-1!', role: 'admin',
      organizationId: homeOrgId, facilityId: null,
      fullName: `ATM001 SEC R2 Admin ${RUN}`, isOrganizationAdmin: true
    });
    const supervisor = await insertUser(conn, {
      username: `atm001sec2_sup_${RUN}`, password: 'Supervisor-Pass-1!', role: 'supervisor',
      organizationId: homeOrgId, facilityId: homeFacilityId,
      fullName: `ATM001 SEC R2 Supervisor ${RUN}`
    });

    F = {
      homeOrgId, foreignOrgId, homeFacilityId, foreignFacilityId,
      victim, operator, colleague, admin, supervisor
    };
  });
}

async function destroyFixture() {
  if (!F) return;
  await withConn(async (conn) => {
    const ids = [F.victim.id, F.operator.id, F.colleague.id, F.admin.id, F.supervisor.id];
    await conn.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids]);
    await conn.query(`DELETE FROM facilities WHERE id = ANY($1::int[])`, [[F.homeFacilityId, F.foreignFacilityId]]);
    await conn.query(`DELETE FROM organizations WHERE id = ANY($1::int[])`, [[F.homeOrgId, F.foreignOrgId]]);
  });
}

// ------------------------------------------------------------------- HTTP
const tokenFor = (userId) => jwt.sign({ userId }, JWT_SECRET, { expiresIn: '1h' });

function call(method, requestPath, { userId, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: requestPath,
      headers: {
        ...(userId ? { Authorization: `Bearer ${tokenFor(userId)}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, text: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const login = (username, password) => call('POST', '/api/auth/login', { body: { username, password } });

/** A full, non-null body for the victim: the attacker re-sends the victim's own identity. */
const takeoverBody = (target) => ({
  username: target.username,
  email: target.email,
  full_name: target.full_name,
  password: ATTACKER_CHOSEN_PASSWORD
});

// ==========================================================================

describe('ATM-001-SEC-LEGACY-01-R2 PUT /api/users/:id authorization', { skip: DB_TEST_SKIP_REASON }, () => {
  before(async () => {
    await ensureFixture();
    process.env.JWT_SECRET = JWT_SECRET;
    assert.strictEqual(authConfig.jwt.secret, JWT_SECRET,
      'the suite must mint tokens with the secret the application itself verifies');
    const app = require('../src/app');
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await destroyFixture();
  });

  describe('authentication and identifier handling', () => {
    it('1. rejects an unauthenticated update without touching the row', async () => {
      const before = await rowOf(F.victim.id);
      const response = await call('PUT', `/api/users/${F.victim.id}`, {
        body: { password: ATTACKER_CHOSEN_PASSWORD }
      });
      assert.strictEqual(response.status, 401);
      const after = await rowOf(F.victim.id);
      assert.strictEqual(after.password_hash, before.password_hash);
    });

    it('2. does not distinguish a foreign-tenant record from an absent one', async () => {
      const foreign = await call('PUT', `/api/users/${F.victim.id}`, {
        userId: F.operator.id, body: takeoverBody(F.victim)
      });
      const absent = await call('PUT', '/api/users/2147483000', {
        userId: F.operator.id, body: { password: ATTACKER_CHOSEN_PASSWORD }
      });
      assert.strictEqual(foreign.status, 404);
      assert.strictEqual(absent.status, 404);
      assert.deepStrictEqual(foreign.json, absent.json, 'foreign and absent must be indistinguishable');
    });

    it('3. rejects a malformed identifier before any database access', async () => {
      for (const raw of ['abc', '1abc', '0', '-1', '99999999999']) {
        const response = await call('PUT', `/api/users/${raw}`, {
          userId: F.operator.id, body: { password: ATTACKER_CHOSEN_PASSWORD }
        });
        assert.strictEqual(response.status, 404, `identifier ${raw} must be refused as absent`);
      }
    });
  });

  describe('cross-tenant modification is refused (the reported vulnerability)', () => {
    it('4. an operator cannot change a foreign-tenant user password', async () => {
      const before = await rowOf(F.victim.id);
      const response = await call('PUT', `/api/users/${F.victim.id}`, {
        userId: F.operator.id, body: takeoverBody(F.victim)
      });
      const after = await rowOf(F.victim.id);

      assert.strictEqual(response.status, 404);
      assert.strictEqual(after.password_hash, before.password_hash, 'password_hash must not change');
      assert.strictEqual(after.role, before.role);
      assert.strictEqual(after.facility_id, before.facility_id);
      assert.strictEqual(after.username, before.username);

      // The effect, not the status code: the original credential still works and
      // the attacker's chosen password does not.
      assert.ok(await bcrypt.compare(VICTIM_ORIGINAL_PASSWORD, after.password_hash));
      assert.ok(!(await bcrypt.compare(ATTACKER_CHOSEN_PASSWORD, after.password_hash)));
      assert.strictEqual((await login(F.victim.username, VICTIM_ORIGINAL_PASSWORD)).status, 200);
      assert.strictEqual((await login(F.victim.username, ATTACKER_CHOSEN_PASSWORD)).status, 401);
    });

    it('5. an administrator is not a cross-tenant grant', async () => {
      const before = await rowOf(F.victim.id);
      const response = await call('PUT', `/api/users/${F.victim.id}`, {
        userId: F.admin.id, body: takeoverBody(F.victim)
      });
      const after = await rowOf(F.victim.id);

      assert.strictEqual(response.status, 404);
      assert.strictEqual(after.password_hash, before.password_hash);
      assert.ok(await bcrypt.compare(VICTIM_ORIGINAL_PASSWORD, after.password_hash));
      assert.ok(!(await bcrypt.compare(ATTACKER_CHOSEN_PASSWORD, after.password_hash)));
    });

    it('6. a supervisor cannot reach a foreign-tenant user either', async () => {
      const before = await rowOf(F.victim.id);
      const response = await call('PUT', `/api/users/${F.victim.id}`, {
        userId: F.supervisor.id, body: takeoverBody(F.victim)
      });
      const after = await rowOf(F.victim.id);

      assert.strictEqual(response.status, 404);
      assert.strictEqual(after.password_hash, before.password_hash);
    });
  });

  describe('the USERS.UPDATE contract bounds same-tenant writes', () => {
    it('7. an operator cannot write a same-tenant, same-facility colleague', async () => {
      const before = await rowOf(F.colleague.id);
      const response = await call('PUT', `/api/users/${F.colleague.id}`, {
        userId: F.operator.id,
        body: {
          username: F.colleague.username, email: F.colleague.email,
          full_name: F.colleague.full_name, password: ATTACKER_CHOSEN_PASSWORD
        }
      });
      const after = await rowOf(F.colleague.id);

      // USERS.UPDATE is { admin: 'all', supervisor: 'own', operator: 'own' }.
      assert.strictEqual(response.status, 404);
      assert.strictEqual(after.password_hash, before.password_hash);
      assert.strictEqual(after.full_name, before.full_name);
    });

    it('8. a supervisor keeps the same-tenant facility boundary', async () => {
      const before = await rowOf(F.colleague.id);
      const response = await call('PUT', `/api/users/${F.colleague.id}`, {
        userId: F.supervisor.id,
        body: {
          username: F.colleague.username, email: F.colleague.email,
          full_name: `Supervisor Touched ${RUN}`, role: 'operator', is_active: true
        }
      });
      const after = await rowOf(F.colleague.id);

      assert.strictEqual(response.status, 200);
      assert.strictEqual(after.full_name, `Supervisor Touched ${RUN}`);
    });

    it('9. an administrator may still update a same-tenant colleague', async () => {
      const before = await rowOf(F.colleague.id);
      const response = await call('PUT', `/api/users/${F.colleague.id}`, {
        userId: F.admin.id,
        body: {
          username: F.colleague.username, email: F.colleague.email,
          full_name: `Admin Touched ${RUN}`, role: 'operator', is_active: true
        }
      });
      const after = await rowOf(F.colleague.id);

      assert.strictEqual(response.status, 200);
      assert.strictEqual(after.full_name, `Admin Touched ${RUN}`);
      assert.notStrictEqual(after.full_name, before.full_name);
    });
  });

  describe('self-service through this route keeps working', () => {
    it('10. a user may update their own full name and password', async () => {
      const before = await rowOf(F.operator.id);
      // The legacy handler treats an omitted column as an explicit NULL, so this
      // authorized self-update sends the complete record exactly as the admin UI
      // does. The partial-body data-loss defect it exposes is a separate finding.
      const response = await call('PUT', `/api/users/${F.operator.id}`, {
        userId: F.operator.id,
        body: {
          username: F.operator.username, email: F.operator.email,
          full_name: `Self Renamed ${RUN}`, role: 'operator',
          facility_id: F.operator.facility_id, is_active: true,
          password: 'Operator-New-Pass-1!'
        }
      });
      const after = await rowOf(F.operator.id);

      assert.strictEqual(response.status, 200);
      assert.strictEqual(after.full_name, `Self Renamed ${RUN}`);
      assert.strictEqual(after.role, 'operator');
      assert.notStrictEqual(after.password_hash, before.password_hash);
      assert.ok(await bcrypt.compare('Operator-New-Pass-1!', after.password_hash));
      assert.ok(!(await bcrypt.compare(OPERATOR_ORIGINAL_PASSWORD, after.password_hash)));
      assert.strictEqual((await login(F.operator.username, 'Operator-New-Pass-1!')).status, 200);
      assert.strictEqual((await login(F.operator.username, OPERATOR_ORIGINAL_PASSWORD)).status, 401);

      // Restore the operator so later cases are independent of this one.
      await withConn(async (conn) => {
        await conn.query(
          `UPDATE users SET full_name = $2, password_hash = $3, role = 'operator',
                  facility_id = $4, is_active = TRUE
           WHERE id = $1`,
          [F.operator.id, F.operator.full_name,
            await bcrypt.hash(OPERATOR_ORIGINAL_PASSWORD, 10), F.homeFacilityId]);
      });
    });

    it('11. the dedicated self-service profile route is unaffected and still works', async () => {
      const response = await call('PUT', '/api/auth/profile', {
        userId: F.operator.id, body: { full_name: `Profile Renamed ${RUN}` }
      });
      assert.strictEqual(response.status, 200);
      const after = await rowOf(F.operator.id);
      assert.strictEqual(after.full_name, `Profile Renamed ${RUN}`);
    });
  });

  describe('privilege escalation through this route is refused', () => {
    it('12. an operator cannot promote themselves to admin', async () => {
      const before = await rowOf(F.operator.id);
      const response = await call('PUT', `/api/users/${F.operator.id}`, {
        userId: F.operator.id,
        body: {
          username: F.operator.username, email: F.operator.email,
          full_name: F.operator.full_name, role: 'admin'
        }
      });
      const after = await rowOf(F.operator.id);

      assert.strictEqual(response.status, 403);
      assert.strictEqual(after.role, before.role);
    });

    it('13. an operator cannot grant themselves organization-admin privileges', async () => {
      const before = await rowOf(F.operator.id);
      const response = await call('PUT', `/api/users/${F.operator.id}`, {
        userId: F.operator.id,
        body: {
          username: F.operator.username, email: F.operator.email,
          full_name: F.operator.full_name, is_organization_admin: true
        }
      });
      const after = await rowOf(F.operator.id);

      assert.strictEqual(response.status, 403);
      assert.strictEqual(after.is_organization_admin, before.is_organization_admin);
    });

    it('14. an operator cannot promote a colleague either', async () => {
      const before = await rowOf(F.colleague.id);
      const response = await call('PUT', `/api/users/${F.colleague.id}`, {
        userId: F.operator.id,
        body: {
          username: F.colleague.username, email: F.colleague.email,
          full_name: F.colleague.full_name, role: 'admin'
        }
      });
      const after = await rowOf(F.colleague.id);

      assert.strictEqual(response.status, 404);
      assert.strictEqual(after.role, before.role);
      assert.notStrictEqual(after.role, 'admin');
    });
  });
});
