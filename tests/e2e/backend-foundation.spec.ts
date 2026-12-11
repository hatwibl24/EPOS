import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');
const BASE_URL = 'http://127.0.0.1:3000';

const SYNTHETIC_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  'eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEiLCJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.' +
  'signatureplaceholdervalue1234567890';

function listCodeFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listCodeFiles(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripJsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function stripSqlComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '');
}

test.describe('Stage 4 – Slice 0C: Supabase Backend Foundation', () => {
  test('1. /api/auth/session rejects missing, malformed, query-string, and oversized Bearer tokens', async ({
    request,
  }) => {
    const missing = await request.get(`${BASE_URL}/api/auth/session`);
    expect(missing.status()).toBe(401);
    expect(missing.headers()['www-authenticate']).toContain('Bearer');
    const missingJson = await missing.json();
    expect(missingJson.ok).toBe(false);
    expect(missingJson.code).toBe('UNAUTHORIZED');

    const badScheme = await request.get(`${BASE_URL}/api/auth/session`, {
      headers: { Authorization: `Basic ${SYNTHETIC_JWT}` },
    });
    expect(badScheme.status()).toBe(401);

    const malformed = await request.get(`${BASE_URL}/api/auth/session`, {
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(malformed.status()).toBe(401);

    const queryToken = await request.get(
      `${BASE_URL}/api/auth/session?access_token=${SYNTHETIC_JWT}`
    );
    expect(queryToken.status()).toBe(401);

    const oversizedToken = `${'a'.repeat(6000)}.${'b'.repeat(6000)}.${'c'.repeat(5000)}`;
    const oversizedResp = await request.get(`${BASE_URL}/api/auth/session`, {
      headers: { Authorization: `Bearer ${oversizedToken}` },
    });
    expect([401, 431]).toContain(oversizedResp.status());

    const { extractBearerToken } = await import('../../api/_lib/supabaseAuth.ts');
    expect(() =>
      extractBearerToken({
        headers: { authorization: `Bearer ${oversizedToken}` },
        url: '/api/auth/session',
      })
    ).toThrow(/invalid length/i);
  });

  test('2. /api/auth/session enforces CORS allowlist, method gating, and CORS-is-not-auth', async ({
    request,
  }) => {
    const disallowedOrigin = await request.get(`${BASE_URL}/api/auth/session`, {
      headers: { Origin: 'https://untrusted.example.com' },
    });
    expect(disallowedOrigin.status()).toBe(403);

    const wrongMethod = await request.delete(`${BASE_URL}/api/auth/session`);
    expect(wrongMethod.status()).toBe(405);

    const sameOriginNoToken = await request.post(`${BASE_URL}/api/auth/session`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
      },
      data: { action: 'verify' },
    });
    expect(sameOriginNoToken.status()).toBe(401);

    const sameOriginFakeJwt = await request.post(`${BASE_URL}/api/auth/session`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SYNTHETIC_JWT}`,
      },
      data: { action: 'verify' },
    });
    // Fails closed with 401 (rejected by Supabase) when configured, or 503 when unset.
    expect([401, 503]).toContain(sameOriginFakeJwt.status());
    const body = await sameOriginFakeJwt.json();
    expect(body.ok).toBe(false);
    expect(body.authenticated).toBeUndefined();
  });

  test('3. Malformed JSON sent to /api/* returns structured 400 INVALID_JSON without stack traces', async ({
    request,
  }) => {
    const res = await request.post(`${BASE_URL}/api/auth/session`, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SYNTHETIC_JWT}`,
      },
      data: '{"action": broken',
    });
    expect(res.status()).toBe(400);
    const text = await res.text();
    expect(text).not.toMatch(/\bat\s+\S+\.(ts|js):\d+/);
    const json = JSON.parse(text);
    expect(json.ok).toBe(false);
    expect(json.code).toBe('INVALID_JSON');
  });

  test('4. Shared server validation blocks privilege escalation, secrets, prototype keys, unknown keys, and invalid UUIDs', async () => {
    const {
      assertNoClientPrivilegeFields,
      assertNoSecretFields,
      rejectUnknownKeys,
      validateUuid,
    } = await import('../../api/_lib/validation.ts');

    for (const payload of [
      { role: 'owner' },
      { nested: { isAdmin: true } },
      { ownerManagerId: '11111111-1111-4111-8111-111111111111' },
      { membershipRole: 'owner' },
      { appMetadata: { provider: 'google' } },
    ]) {
      expect(() => assertNoClientPrivilegeFields(payload)).toThrow(
        /not permitted/i
      );
    }

    for (const payload of [
      { pin: '1234' },
      { workerPin: '5678' },
      { pinHash: 'abcdef' },
      { secret: 'topsecret' },
      { accessToken: 'tok' },
      { serviceAccount: {} },
    ]) {
      expect(() => assertNoSecretFields(payload)).toThrow(/not permitted/i);
    }

    expect(() =>
      rejectUnknownKeys({ action: 'verify', extra: 1 }, ['action'])
    ).toThrow(/unexpected fields/i);

    const protoObj = JSON.parse('{"action":"verify","__proto__":{"polluted":true}}') as Record<
      string,
      unknown
    >;
    expect(() => rejectUnknownKeys(protoObj, ['action'])).toThrow(
      /unexpected fields/i
    );

    expect(validateUuid('11111111-1111-4111-8111-111111111111', 'id')).toBe(
      '11111111-1111-4111-8111-111111111111'
    );
    expect(() => validateUuid('store_123', 'id')).toThrow(/36|format/i);
    expect(() => validateUuid('../etc/passwd', 'id')).toThrow(/36|format/i);
  });

  test('5. Server admin client and foundation repository fail closed and validate Supabase URLs strictly', async () => {
    const {
      assertValidSupabaseUrl,
      createSupabaseAdminClient,
      getBackendCapabilities,
      isSupabaseAdminConfigured,
    } = await import('../../api/_lib/supabaseAuth.ts');
    const { createSupabaseFoundationRepository } = await import(
      '../../api/_lib/dataAccess.ts'
    );

    const caps = getBackendCapabilities() as unknown as Record<string, unknown>;
    expect('sessionRevocationCheck' in caps).toBe(false);
    expect(typeof caps.accessTokenVerification).toBe('boolean');
    expect(typeof caps.authServerUserLookup).toBe('boolean');
    expect(caps.jwtDenylistRevocation).toBe(false);
    expect(caps.directPostgrestRevocationEnforced).toBe(false);
    expect(caps.migrationsStatus).toBe('pending-external-apply');

    expect(
      assertValidSupabaseUrl('https://hwakghfquonfknmswsxy.supabase.co/')
    ).toBe('https://hwakghfquonfknmswsxy.supabase.co');

    for (const badUrl of [
      'http://hwakghfquonfknmswsxy.supabase.co',
      'https://evil.example.com',
      'https://127.0.0.1',
      'https://localhost:54321',
      'https://user:pass@hwakghfquonfknmswsxy.supabase.co',
      'https://hwakghfquonfknmswsxy.supabase.co/rest/v1',
      'https://hwakghfquonfknmswsxy.supabase.co?foo=bar',
      'https://your-project.supabase.co',
      '',
    ]) {
      expect(() => assertValidSupabaseUrl(badUrl)).toThrow(/invalid/i);
    }

    const prevUrl = process.env.SUPABASE_URL;
    const prevSecret = process.env.SUPABASE_SECRET_KEY;
    try {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SECRET_KEY;
      expect(isSupabaseAdminConfigured()).toBe(false);
      expect(() => createSupabaseAdminClient()).toThrow(/not configured/i);

      const repo = createSupabaseFoundationRepository();
      await expect(
        repo.getManagerProfile('not-a-uuid')
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

      await expect(
        repo.getManagerProfile('11111111-1111-4111-8111-111111111111')
      ).rejects.toMatchObject({
        status: 503,
        code: 'SUPABASE_ADMIN_NOT_CONFIGURED',
      });

      process.env.SUPABASE_URL = 'https://hwakghfquonfknmswsxy.supabase.co';
      process.env.SUPABASE_SECRET_KEY = 'sb_publishable_wrong_key_type';
      expect(isSupabaseAdminConfigured()).toBe(false);
      expect(() => createSupabaseAdminClient()).toThrow(/secret key/i);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
      else process.env.SUPABASE_SECRET_KEY = prevSecret;
    }
  });

  test('6. Isolated Firebase files/packages are removed and secret isolation holds across src/ and api/', () => {
    for (const removedRel of [
      'firebase-applet-config.json',
      'firebase-blueprint.json',
      'firestore.rules',
      'api/_lib/firebaseAuth.ts',
      'src/lib/firebase.ts',
      'src/lib/firebaseAuthService.ts',
      'src/lib/firebaseFoundationRepo.ts',
      'src/lib/firebaseValidation.ts',
      'src/contexts/FirebaseAuthContext.tsx',
    ]) {
      expect(
        fs.existsSync(path.join(ROOT, removedRel)),
        `Expected ${removedRel} to be deleted`
      ).toBe(false);
    }

    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(allDeps['@supabase/supabase-js']).toBeTruthy();
    expect(allDeps['firebase']).toBeUndefined();
    expect(allDeps['firebase-admin']).toBeUndefined();
    expect(allDeps['@firebase/eslint-plugin-security-rules']).toBeUndefined();

    const secretPrefix = ['sb', 'secret', ''].join('_');
    const serviceRoleName = ['service', 'role'].join('_');
    const srcFiles = listCodeFiles(path.join(ROOT, 'src'));
    const apiFiles = listCodeFiles(path.join(ROOT, 'api'));

    for (const file of srcFiles) {
      const raw = fs.readFileSync(file, 'utf8');
      const code = stripJsComments(raw);
      expect(raw, `${file} contains private key header`).not.toContain(
        'BEGIN PRIVATE KEY'
      );
      expect(raw, `${file} contains secret key prefix`).not.toContain(secretPrefix);
      expect(raw, `${file} hardcodes project publishable key`).not.toContain(
        'sb_publishable_bhO30sP3'
      );
      expect(raw, `${file} contains firebase reference`).not.toMatch(
        /firebase|firestore/i
      );
      expect(code, `${file} references forbidden server identifier`).not.toMatch(
        new RegExp(
          `api/_lib|SUPABASE_SECRET_KEY|DATABASE_URL|PIN_HMAC_PEPPER|${serviceRoleName}`
        )
      );
    }

    for (const file of apiFiles) {
      const raw = fs.readFileSync(file, 'utf8');
      expect(raw, `${file} contains private key header`).not.toContain(
        'BEGIN PRIVATE KEY'
      );
      expect(raw, `${file} contains embedded secret key`).not.toContain(secretPrefix);
      expect(raw, `${file} hardcodes project publishable key`).not.toContain(
        'sb_publishable_bhO30sP3'
      );
      expect(raw, `${file} contains firebase reference`).not.toMatch(
        /firebase|firestore/i
      );
    }

    const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    expect(envExample).toContain(
      'VITE_SUPABASE_URL=https://hwakghfquonfknmswsxy.supabase.co'
    );
    expect(envExample).toMatch(/^SUPABASE_URL=$/m);
    expect(envExample).toMatch(/^SUPABASE_PUBLISHABLE_KEY=$/m);
    expect(envExample).toMatch(/^SUPABASE_SECRET_KEY=$/m);
    expect(envExample).toMatch(/^DATABASE_URL=$/m);
    expect(envExample).toMatch(/^PIN_HMAC_PEPPER=$/m);
    expect(envExample).not.toMatch(/^VITE_.*(SECRET|PASSWORD|DATABASE_URL|PEPPER)/m);
    expect(envExample).not.toContain(secretPrefix + 'live');
    expect(envExample).not.toMatch(/postgres(ql)?:\/\/[^/\s]+:[^@\s]+@/i);
  });

  test('7. SQL migrations enforce default-deny RLS, private schema isolation, validation sync, and Slice 0C scope', async () => {
    const schemaSqlRaw = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/202612110001_slice0c_foundation_schema.sql'),
      'utf8'
    );
    const rlsSqlRaw = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/202612110002_slice0c_rls_and_grants.sql'),
      'utf8'
    );
    const verifySqlRaw = fs.readFileSync(
      path.join(ROOT, 'supabase/verification/slice0c_rls_verification.sql'),
      'utf8'
    );

    const schemaSql = stripSqlComments(schemaSqlRaw);
    const rlsSql = stripSqlComments(rlsSqlRaw);

    expect(verifySqlRaw).toMatch(/^\s*BEGIN;/m);
    expect(verifySqlRaw).toMatch(/^\s*ROLLBACK;/m);

    const allTables = [
      'public.managers',
      'public.businesses',
      'public.business_memberships',
      'public.stores',
      'public.branches',
      'public.audit_logs',
      'private.idempotency_keys',
      'private.branch_counters',
      'private.worker_pin_credentials',
      'private.worker_sessions',
    ];
    for (const table of allTables) {
      expect(schemaSql, `Missing CREATE TABLE for ${table}`).toContain(
        `CREATE TABLE IF NOT EXISTS ${table}`
      );
      expect(rlsSql, `Missing ENABLE RLS for ${table}`).toContain(
        `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`
      );
      expect(rlsSql, `Missing FORCE RLS for ${table}`).toContain(
        `ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`
      );
    }

    expect(schemaSql).not.toMatch(/\bGRANT\s+ALL\b/i);
    expect(rlsSql).not.toMatch(/\bGRANT\s+ALL\b/i);

    expect(rlsSql).toContain(
      'REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated, service_role;'
    );
    expect(rlsSql).toContain('FROM PUBLIC, anon, authenticated, service_role;');
    expect(rlsSql).toContain(
      'GRANT SELECT, INSERT ON TABLE public.audit_logs TO service_role;'
    );
    expect(rlsSql).not.toMatch(
      /GRANT\s+[^;]*(UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)[^;]*\bON\s+TABLE\s+public\.audit_logs\b/i
    );
    expect(schemaSql).toContain('CREATE TRIGGER trg_audit_logs_immutable');
    expect(schemaSql).toContain('CREATE TRIGGER trg_audit_logs_no_truncate');
    expect(rlsSql).not.toMatch(/\bTO\s+anon\b/i);
    expect(rlsSql).not.toMatch(/\bTO\s+public\b/i);
    expect(rlsSql).not.toMatch(/\bON\s+private\./i);
    expect(rlsSql).not.toMatch(/USING\s*\(\s*true\s*\)/i);
    expect(rlsSql).not.toMatch(/WITH\s+CHECK\s*\(\s*true\s*\)/i);

    // Every SECURITY DEFINER / helper function pins ownership to postgres.
    for (const fnSig of [
      'private.handle_business_created()',
      'private.guard_store_lifecycle()',
      'private.guard_branch_lifecycle()',
    ]) {
      expect(schemaSql).toContain(`ALTER FUNCTION ${fnSig} OWNER TO postgres;`);
      expect(schemaSql).toContain(
        `REVOKE ALL ON FUNCTION ${fnSig} FROM PUBLIC, anon, authenticated, service_role;`
      );
    }
    for (const fnSig of [
      'authz.has_verified_email()',
      'authz.verified_user_email()',
      'authz.is_business_member(uuid)',
      'authz.can_read_business(uuid, uuid)',
      'authz.is_business_owner(uuid)',
      'authz.is_active_business_owner(uuid)',
      'authz.is_active_store_owner(uuid, uuid)',
    ]) {
      expect(rlsSql).toContain(`ALTER FUNCTION ${fnSig} OWNER TO postgres;`);
      expect(rlsSql).toContain(
        `REVOKE ALL ON FUNCTION ${fnSig} FROM PUBLIC, anon, authenticated, service_role;`
      );
      expect(rlsSql).toContain(`GRANT EXECUTE ON FUNCTION ${fnSig} TO authenticated;`);
    }

    // Verification script must NEVER call SET [LOCAL] ROLE or RESET ROLE inside DO blocks.
    const verifySql = stripSqlComments(verifySqlRaw);
    const doBlocks = [...verifySql.matchAll(/DO\s+\$\$([\s\S]*?)\$\$\s*;/gi)];
    expect(doBlocks.length).toBeGreaterThanOrEqual(7);
    for (const block of doBlocks) {
      expect(block[1]).not.toMatch(/\bSET\s+(LOCAL\s+)?ROLE\b/i);
      expect(block[1]).not.toMatch(/\bRESET\s+ROLE\b/i);
    }
    const topLevelVerify = verifySql.replace(/DO\s+\$\$[\s\S]*?\$\$\s*;/gi, '');
    expect(topLevelVerify).toContain('SET LOCAL ROLE anon;');
    expect(topLevelVerify).toContain('SET LOCAL ROLE authenticated;');
    expect(topLevelVerify).toContain('SET LOCAL ROLE service_role;');
    expect(topLevelVerify).toContain('RESET ROLE;');
    expect(verifySql).toContain('current_user');
    expect(verifySql).toContain('pg_get_userbyid(p.proowner)');
    expect(verifySql).toContain('pgrst.db_schemas');
    expect(verifySql).toContain('has_table_privilege');
    expect(verifySql).toContain('has_function_privilege');
    expect(verifySql).toContain('TRUNCATE TABLE public.audit_logs;');

    // Verification script must inspect PUBLIC via grantee OID 0 ACL catalog lookups,
    // never by passing 'public' as a role argument.
    expect(verifySql).not.toMatch(
      /\b(has_[a-z_]+_privilege|pg_has_role)\s*\(\s*'public'\b/i
    );
    expect(verifySql).not.toMatch(/'public'\s*::\s*regrole/i);
    expect(verifySql).not.toMatch(/\(\s*'public'\s*\)/i);
    expect(verifySql).not.toMatch(/'public'\s*=\s*ANY\s*\(\s*roles\s*\)/i);
    expect(verifySql).toContain('pg_catalog.aclexplode(');
    expect(verifySql).toContain("pg_catalog.acldefault('n'::\"char\", n.nspowner)");
    expect(verifySql).toContain("pg_catalog.acldefault('r'::\"char\", c.relowner)");
    expect(verifySql).toContain("pg_catalog.acldefault('f'::\"char\", v_rec.proowner)");
    expect(verifySql).toContain('a.grantee = 0::oid');
    expect(verifySql).toContain('0::oid = ANY(pol.polroles)');

    expect(schemaSql).not.toMatch(/user_metadata|raw_user_meta_data/i);
    expect(rlsSql).not.toMatch(/user_metadata|raw_user_meta_data/i);

    // Every SECURITY DEFINER function must pin `SET search_path = ''`.
    for (const sql of [schemaSql, rlsSql]) {
      const definerMatches = [...sql.matchAll(/SECURITY DEFINER[\s\S]{0,80}?AS\s+\$\$/g)];
      expect(definerMatches.length).toBeGreaterThan(0);
      for (const match of definerMatches) {
        expect(match[0]).toContain("SET search_path = ''");
      }
    }

    // No Slice 1+ operational tables created prematurely.
    for (const deferred of [
      'sales',
      'sale_items',
      'payments',
      'refunds',
      'products',
      'inventory_balances',
      'inventory_movements',
      'suppliers',
      'shifts',
      'workers',
    ]) {
      expect(schemaSql).not.toMatch(
        new RegExp(`CREATE\\s+TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?(public|private)\\.${deferred}\\b`, 'i')
      );
    }

    // No plaintext `pin` column on worker_pin_credentials.
    const pinTableBlock = schemaSql.match(
      /CREATE TABLE IF NOT EXISTS private\.worker_pin_credentials\s*\(([\s\S]*?)\);/
    );
    expect(pinTableBlock).not.toBeNull();
    expect(pinTableBlock![1]).not.toMatch(/^\s*pin\s+text\b/im);

    // Synchronize constraint bounds across SQL, server validator, and client validator.
    const { FOUNDATION_CONSTRAINTS } = await import('../../api/_lib/validation.ts');
    const { CLIENT_FOUNDATION_LIMITS } = await import(
      '../../src/lib/foundationValidation.ts'
    );

    expect(FOUNDATION_CONSTRAINTS.email.minLength).toBe(CLIENT_FOUNDATION_LIMITS.emailMin);
    expect(FOUNDATION_CONSTRAINTS.email.maxLength).toBe(CLIENT_FOUNDATION_LIMITS.emailMax);
    expect(FOUNDATION_CONSTRAINTS.displayName.maxLength).toBe(
      CLIENT_FOUNDATION_LIMITS.displayNameMax
    );
    expect(FOUNDATION_CONSTRAINTS.businessName.maxLength).toBe(
      CLIENT_FOUNDATION_LIMITS.businessNameMax
    );
    expect(FOUNDATION_CONSTRAINTS.storeName.maxLength).toBe(
      CLIENT_FOUNDATION_LIMITS.storeNameMax
    );
    expect(FOUNDATION_CONSTRAINTS.branchName.maxLength).toBe(
      CLIENT_FOUNDATION_LIMITS.branchNameMax
    );
    expect(FOUNDATION_CONSTRAINTS.branchLocation.maxLength).toBe(
      CLIENT_FOUNDATION_LIMITS.branchLocationMax
    );
    expect(FOUNDATION_CONSTRAINTS.phone.maxLength).toBe(CLIENT_FOUNDATION_LIMITS.phoneMax);
    expect(FOUNDATION_CONSTRAINTS.inactivityLockMinutes.min).toBe(
      CLIENT_FOUNDATION_LIMITS.inactivityLockMin
    );
    expect(FOUNDATION_CONSTRAINTS.inactivityLockMinutes.max).toBe(
      CLIENT_FOUNDATION_LIMITS.inactivityLockMax
    );
    expect(schemaSql).toContain('BETWEEN 3 AND 254');
    expect(schemaSql).toContain('BETWEEN 1 AND 120');
    expect(schemaSql).toContain('BETWEEN 1 AND 200');
    expect(schemaSql).toContain('char_length(phone) <= 32');
    expect(schemaSql).toContain('BETWEEN 1 AND 60');
    expect(schemaSql).toContain("IN ('google', 'email')");
    expect(schemaSql).toContain("IN ('owner', 'manager')");
    expect(schemaSql).toContain("IN ('active', 'archived')");
  });

  test('8. App boots cleanly with zero console/page errors and Slice 0A endpoints remain closed', async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    expect(pageErrors).toEqual([]);
    expect(
      consoleErrors.filter((text) => !/websocket/i.test(text))
    ).toEqual([]);

    const health = await request.get(`${BASE_URL}/api/health`);
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({
      ok: true,
      status: 'ok',
      aiStatus: 'disabled',
    });

    const maOverview = await request.post(`${BASE_URL}/api/ai/ma-overview`, {
      data: {},
    });
    expect(maOverview.status()).toBe(404);

    const maChat = await request.post(`${BASE_URL}/api/ai/ma-chat`, {
      data: { message: 'hello' },
    });
    expect(maChat.status()).toBe(503);
  });
});
