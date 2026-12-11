-- =============================================================================
-- Stage 4 – Slice 0C: Post-Migration RLS & Security Verification Script
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
--
-- Non-migration verification script wrapped in BEGIN ... ROLLBACK so zero test
-- rows remain after execution. Every `SET LOCAL ROLE` and `RESET ROLE` executes
-- strictly at the top level outside PL/pgSQL `DO` blocks, and each section
-- asserts `current_user` before running checks.
--
-- Run ONLY after applying in order:
--   1. supabase/migrations/202612110001_slice0c_foundation_schema.sql
--   2. supabase/migrations/202612110002_slice0c_rls_and_grants.sql
--
-- Deterministic disposable UUIDs (rolled back cleanly):
--   Manager A (verified owner):    11111111-1111-4111-8111-111111111111
--   Manager B (verified outsider): 22222222-2222-4222-8222-222222222222
--   Manager C (unverified email):  33333333-3333-4333-8333-333333333333
--   Business A:                    aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
--   Store A:                       bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
--   Branch A:                      cccccccc-cccc-4ccc-8ccc-cccccccccccc
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Section 0: Privileged Catalog, Grant, Ownership & PostgREST Exposure Audit
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_count integer;
  v_schema text;
  v_cfg text;
  v_rec record;
  v_expected_priv boolean;
  v_actual_priv boolean;
  v_pgrst_checked boolean := false;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FAIL: Run verification starting as postgres or supabase_admin (actual: %).', current_user;
  END IF;

  -- 0.1 Confirm ENABLE + FORCE ROW LEVEL SECURITY on all 10 tables.
  SELECT count(*)
  INTO v_count
  FROM (
    VALUES
      ('public', 'managers'),
      ('public', 'businesses'),
      ('public', 'business_memberships'),
      ('public', 'stores'),
      ('public', 'branches'),
      ('public', 'audit_logs'),
      ('private', 'idempotency_keys'),
      ('private', 'branch_counters'),
      ('private', 'worker_pin_credentials'),
      ('private', 'worker_sessions')
  ) AS expected(schema_name, table_name)
  LEFT JOIN pg_namespace n ON n.nspname = expected.schema_name
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = expected.table_name
  WHERE c.oid IS NULL OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity;

  IF v_count > 0 THEN
    RAISE EXCEPTION 'FAIL: % table(s) missing ENABLE/FORCE ROW LEVEL SECURITY.', v_count;
  END IF;

  -- 0.2 Confirm schema existence and USAGE/CREATE privileges.
  --     PUBLIC is inspected directly via pg_catalog.aclexplode (grantee OID 0)
  --     instead of passing 'public' to role-based has_schema_privilege().
  SELECT count(*)
  INTO v_count
  FROM pg_catalog.pg_namespace
  WHERE nspname IN ('public', 'private', 'authz');

  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: Expected schemas public, private, and authz to exist (found %).', v_count;
  END IF;

  FOR v_rec IN
    SELECT n.nspname AS schema_name, a.privilege_type
    FROM pg_catalog.pg_namespace n
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(n.nspacl, pg_catalog.acldefault('n'::"char", n.nspowner))
    ) AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE n.nspname IN ('private', 'authz')
      AND a.grantee = 0::oid
  LOOP
    RAISE EXCEPTION 'FAIL: PUBLIC (grantee OID 0) unexpectedly holds % on schema %.',
      v_rec.privilege_type, v_rec.schema_name;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace n
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(n.nspacl, pg_catalog.acldefault('n'::"char", n.nspowner))
    ) AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE n.nspname = 'public'
      AND a.grantee = 0::oid
      AND a.privilege_type = 'CREATE'
  ) THEN
    RAISE EXCEPTION 'FAIL: PUBLIC (grantee OID 0) unexpectedly holds CREATE on schema public.';
  END IF;

  IF pg_catalog.has_schema_privilege('anon', 'private', 'USAGE')
     OR pg_catalog.has_schema_privilege('authenticated', 'private', 'USAGE')
     OR pg_catalog.has_schema_privilege('service_role', 'private', 'USAGE')
     OR pg_catalog.has_schema_privilege('anon', 'private', 'CREATE')
     OR pg_catalog.has_schema_privilege('authenticated', 'private', 'CREATE')
     OR pg_catalog.has_schema_privilege('service_role', 'private', 'CREATE') THEN
    RAISE EXCEPTION 'FAIL: Unexpected privilege detected on schema private.';
  END IF;

  IF pg_catalog.has_schema_privilege('anon', 'authz', 'USAGE')
     OR pg_catalog.has_schema_privilege('service_role', 'authz', 'USAGE')
     OR NOT pg_catalog.has_schema_privilege('authenticated', 'authz', 'USAGE')
     OR pg_catalog.has_schema_privilege('anon', 'authz', 'CREATE')
     OR pg_catalog.has_schema_privilege('authenticated', 'authz', 'CREATE')
     OR pg_catalog.has_schema_privilege('service_role', 'authz', 'CREATE') THEN
    RAISE EXCEPTION 'FAIL: Unexpected privilege detected on schema authz.';
  END IF;

  IF pg_catalog.has_schema_privilege('anon', 'public', 'CREATE')
     OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'FAIL: anon or authenticated unexpectedly has CREATE on schema public.';
  END IF;

  -- 0.3 Confirm authz holds zero tables and zero sequences.
  SELECT count(*)
  INTO v_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'authz'
    AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f');

  IF v_count > 0 THEN
    RAISE EXCEPTION 'FAIL: Schema authz must remain data-free (found % relation/sequence object(s)).', v_count;
  END IF;

  -- 0.4 Confirm zero anon, PUBLIC (grantee OID 0), private/authz, or
  --     unconditional-true RLS policies via pg_catalog.pg_policy.
  SELECT count(*)
  INTO v_count
  FROM pg_catalog.pg_policy pol
  JOIN pg_catalog.pg_class c ON c.oid = pol.polrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('private', 'authz')
     OR (
       n.nspname = 'public'
       AND c.relname IN ('managers', 'businesses', 'business_memberships', 'stores', 'branches', 'audit_logs')
       AND (
         0::oid = ANY(pol.polroles)
         OR EXISTS (
           SELECT 1
           FROM pg_catalog.pg_roles r
           WHERE r.rolname = 'anon'
             AND r.oid = ANY(pol.polroles)
         )
         OR lower(btrim(coalesce(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), ''), E' \t\r\n()')) = 'true'
         OR lower(btrim(coalesce(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), ''), E' \t\r\n()')) = 'true'
       )
     );

  IF v_count > 0 THEN
    RAISE EXCEPTION 'FAIL: Found % overly broad, anon/PUBLIC, unconditional, or private/authz-schema RLS policy/policies.', v_count;
  END IF;

  -- 0.5a Confirm PUBLIC (grantee OID 0) holds zero effective table-level or
  --      column-level ACL privileges on all 10 foundation tables via direct
  --      pg_catalog.aclexplode inspection.
  FOR v_rec IN
    SELECT
      t.schema_name,
      t.table_name,
      a.privilege_type
    FROM (
      VALUES
        ('public', 'managers'),
        ('public', 'businesses'),
        ('public', 'business_memberships'),
        ('public', 'stores'),
        ('public', 'branches'),
        ('public', 'audit_logs'),
        ('private', 'idempotency_keys'),
        ('private', 'branch_counters'),
        ('private', 'worker_pin_credentials'),
        ('private', 'worker_sessions')
    ) AS t(schema_name, table_name)
    JOIN pg_catalog.pg_namespace n ON n.nspname = t.schema_name
    JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(c.relacl, pg_catalog.acldefault('r'::"char", c.relowner))
    ) AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE a.grantee = 0::oid
  LOOP
    RAISE EXCEPTION 'FAIL: PUBLIC (grantee OID 0) unexpectedly holds table privilege % on %.%.',
      v_rec.privilege_type, v_rec.schema_name, v_rec.table_name;
  END LOOP;

  FOR v_rec IN
    SELECT
      t.schema_name,
      t.table_name,
      att.attname AS column_name,
      a.privilege_type
    FROM (
      VALUES
        ('public', 'managers'),
        ('public', 'businesses'),
        ('public', 'business_memberships'),
        ('public', 'stores'),
        ('public', 'branches'),
        ('public', 'audit_logs'),
        ('private', 'idempotency_keys'),
        ('private', 'branch_counters'),
        ('private', 'worker_pin_credentials'),
        ('private', 'worker_sessions')
    ) AS t(schema_name, table_name)
    JOIN pg_catalog.pg_namespace n ON n.nspname = t.schema_name
    JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
    JOIN pg_catalog.pg_attribute att
      ON att.attrelid = c.oid
     AND att.attnum > 0
     AND NOT att.attisdropped
     AND att.attacl IS NOT NULL
    CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl)
      AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE a.grantee = 0::oid
  LOOP
    RAISE EXCEPTION 'FAIL: PUBLIC (grantee OID 0) unexpectedly holds column privilege % on %.%.%.',
      v_rec.privilege_type, v_rec.schema_name, v_rec.table_name, v_rec.column_name;
  END LOOP;

  -- 0.5b Confirm exact 3 roles (anon, authenticated, service_role) x 10 tables
  --      x 7 privileges matrix.
  FOR v_rec IN
    SELECT r.grantee, t.fq_table, p.priv
    FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(grantee)
    CROSS JOIN (
      VALUES
        ('public.managers'),
        ('public.businesses'),
        ('public.business_memberships'),
        ('public.stores'),
        ('public.branches'),
        ('public.audit_logs'),
        ('private.idempotency_keys'),
        ('private.branch_counters'),
        ('private.worker_pin_credentials'),
        ('private.worker_sessions')
    ) AS t(fq_table)
    CROSS JOIN (
      VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    ) AS p(priv)
  LOOP
    v_expected_priv :=
      (v_rec.grantee = 'authenticated' AND (
        (v_rec.fq_table IN ('public.managers', 'public.businesses', 'public.stores', 'public.branches')
          AND v_rec.priv IN ('SELECT', 'INSERT', 'UPDATE'))
        OR (v_rec.fq_table IN ('public.business_memberships', 'public.audit_logs')
          AND v_rec.priv = 'SELECT')
      ))
      OR
      (v_rec.grantee = 'service_role' AND (
        (v_rec.fq_table = 'public.managers'
          AND v_rec.priv IN ('SELECT', 'INSERT', 'UPDATE'))
        OR (v_rec.fq_table IN ('public.businesses', 'public.stores', 'public.branches', 'public.audit_logs')
          AND v_rec.priv IN ('SELECT', 'INSERT'))
        OR (v_rec.fq_table = 'public.business_memberships'
          AND v_rec.priv = 'SELECT')
      ));

    v_actual_priv := pg_catalog.has_table_privilege(v_rec.grantee::name, v_rec.fq_table, v_rec.priv);
    IF v_actual_priv IS DISTINCT FROM v_expected_priv THEN
      RAISE EXCEPTION 'FAIL: Table privilege mismatch for grantee=% table=% priv=% (expected %, got %).',
        v_rec.grantee, v_rec.fq_table, v_rec.priv, v_expected_priv, v_actual_priv;
    END IF;
  END LOOP;

  -- 0.6 Confirm function inventory, postgres ownership, pinned empty search_path,
  --     SECURITY DEFINER set, and exact EXECUTE grants.
  SELECT count(*)
  INTO v_count
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e'
  WHERE n.nspname = 'public'
    AND d.objid IS NULL
    AND p.prosecdef;

  IF v_count > 0 THEN
    RAISE EXCEPTION 'FAIL: Found % unexpected non-extension SECURITY DEFINER function(s) in schema public.', v_count;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('private', 'authz');

  IF v_count <> 16 THEN
    RAISE EXCEPTION 'FAIL: Expected exactly 16 functions across private (9) and authz (7), found %.', v_count;
  END IF;

  FOR v_rec IN
    SELECT
      p.oid,
      n.nspname AS schema_name,
      p.proname AS func_name,
      p.prosecdef AS is_definer,
      p.proowner,
      p.proacl,
      pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
      p.proconfig
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('private', 'authz')
  LOOP
    IF v_rec.owner_name <> 'postgres' THEN
      RAISE EXCEPTION 'FAIL: Function %.% owner must be postgres (actual: %).',
        v_rec.schema_name, v_rec.func_name, v_rec.owner_name;
    END IF;

    IF v_rec.proconfig IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM unnest(v_rec.proconfig) AS entry
         WHERE entry IN ('search_path=', 'search_path=""')
       ) THEN
      RAISE EXCEPTION 'FAIL: Function %.% does not pin an empty search_path (proconfig: %).',
        v_rec.schema_name, v_rec.func_name, coalesce(array_to_string(v_rec.proconfig, ', '), '<null>');
    END IF;

    IF v_rec.is_definer AND NOT (
      (v_rec.schema_name = 'private' AND v_rec.func_name IN (
        'handle_business_created', 'guard_store_lifecycle', 'guard_branch_lifecycle'
      ))
      OR
      (v_rec.schema_name = 'authz' AND v_rec.func_name IN (
        'has_verified_email', 'verified_user_email', 'is_business_member',
        'can_read_business', 'is_business_owner', 'is_active_business_owner',
        'is_active_store_owner'
      ))
    ) THEN
      RAISE EXCEPTION 'FAIL: Unexpected SECURITY DEFINER function %.%.',
        v_rec.schema_name, v_rec.func_name;
    END IF;

    -- Direct ACL check for PUBLIC (grantee OID 0), expanding NULL proacl via
    -- acldefault('f', proowner) because PostgreSQL defaults function EXECUTE to PUBLIC.
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(
        coalesce(v_rec.proacl, pg_catalog.acldefault('f'::"char", v_rec.proowner))
      ) AS a(grantor, grantee, privilege_type, is_grantable)
      WHERE a.grantee = 0::oid
    ) THEN
      RAISE EXCEPTION 'FAIL: PUBLIC (grantee OID 0) unexpectedly holds an ACL privilege on function %.%.',
        v_rec.schema_name, v_rec.func_name;
    END IF;

    IF v_rec.schema_name = 'private' THEN
      IF pg_catalog.has_function_privilege('anon', v_rec.oid, 'EXECUTE')
         OR pg_catalog.has_function_privilege('authenticated', v_rec.oid, 'EXECUTE')
         OR pg_catalog.has_function_privilege('service_role', v_rec.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: Unexpected EXECUTE grant on private trigger function private.%.', v_rec.func_name;
      END IF;
    ELSIF v_rec.schema_name = 'authz' THEN
      IF pg_catalog.has_function_privilege('anon', v_rec.oid, 'EXECUTE')
         OR pg_catalog.has_function_privilege('service_role', v_rec.oid, 'EXECUTE')
         OR NOT pg_catalog.has_function_privilege('authenticated', v_rec.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: Unexpected EXECUTE grant on authz helper function authz.%.', v_rec.func_name;
      END IF;
    END IF;
  END LOOP;

  -- 0.7 Confirm `private` and `authz` are not exposed via PostgREST role config.
  FOR v_cfg IN
    SELECT substring(entry FROM '^pgrst\.db_schemas=(.*)$')
    FROM pg_db_role_setting s
    JOIN pg_roles r ON r.oid = s.setrole
    CROSS JOIN unnest(coalesce(s.setconfig, ARRAY[]::text[])) AS entry
    WHERE r.rolname IN ('authenticator', 'anon', 'authenticated', 'service_role')
      AND s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
      AND entry LIKE 'pgrst.db_schemas=%'
    UNION ALL
    SELECT current_setting('pgrst.db_schemas', true)
    WHERE nullif(current_setting('pgrst.db_schemas', true), '') IS NOT NULL
  LOOP
    v_pgrst_checked := true;
    FOREACH v_schema IN ARRAY string_to_array(v_cfg, ',')
    LOOP
      IF lower(btrim(v_schema, ' "''')) IN ('private', 'authz') THEN
        RAISE EXCEPTION 'FAIL: Schema % is exposed in pgrst.db_schemas (%).', btrim(v_schema), v_cfg;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT v_pgrst_checked THEN
    RAISE NOTICE 'INFO: No pgrst.db_schemas override found in pg_db_role_setting; also confirm exposed_schemas excludes private and authz in Supabase Dashboard / API settings.';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    IF has_schema_privilege('authenticator', 'private', 'USAGE')
       OR has_schema_privilege('authenticator', 'authz', 'USAGE') THEN
      RAISE EXCEPTION 'FAIL: Role authenticator unexpectedly has direct USAGE on private or authz.';
    END IF;
  END IF;

  -- 0.8 Confirm both audit_logs immutability triggers exist and are enabled.
  SELECT count(*)
  INTO v_count
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'audit_logs'
    AND NOT t.tgisinternal
    AND t.tgenabled <> 'D'
    AND t.tgname IN ('trg_audit_logs_immutable', 'trg_audit_logs_no_truncate');

  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL: Expected enabled trg_audit_logs_immutable and trg_audit_logs_no_truncate triggers on public.audit_logs (found %).', v_count;
  END IF;

  -- 0.9 Seed three disposable auth.users records (rolled back at end of script).
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (
      '00000000-0000-0000-0000-000000000000',
      '11111111-1111-4111-8111-111111111111',
      'authenticated', 'authenticated', 'mgr-a@example.test', '',
      now(), '{"provider":"google"}'::jsonb, '{}'::jsonb, now(), now()
    ),
    (
      '00000000-0000-0000-0000-000000000000',
      '22222222-2222-4222-8222-222222222222',
      'authenticated', 'authenticated', 'mgr-b@example.test', '',
      now(), '{"provider":"google"}'::jsonb, '{}'::jsonb, now(), now()
    ),
    (
      '00000000-0000-0000-0000-000000000000',
      '33333333-3333-4333-8333-333333333333',
      'authenticated', 'authenticated', 'mgr-c@example.test', '',
      NULL, '{"provider":"email"}'::jsonb, '{"email_verified":true}'::jsonb, now(), now()
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- Section 1: Unauthenticated Role (`anon`) Must Be Denied Everywhere
-- -----------------------------------------------------------------------------
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_blocked boolean;
  v_target text;
BEGIN
  IF current_user <> 'anon' THEN
    RAISE EXCEPTION 'FAIL: Section 1 expected current_user=anon (actual: %).', current_user;
  END IF;

  FOREACH v_target IN ARRAY ARRAY[
    'public.managers',
    'public.businesses',
    'public.business_memberships',
    'public.stores',
    'public.branches',
    'public.audit_logs',
    'private.idempotency_keys',
    'private.branch_counters',
    'private.worker_pin_credentials',
    'private.worker_sessions'
  ]
  LOOP
    v_blocked := false;
    BEGIN
      EXECUTE format('SELECT 1 FROM %s LIMIT 1', v_target);
    EXCEPTION WHEN insufficient_privilege THEN
      v_blocked := true;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FAIL: anon was permitted to query %.', v_target;
    END IF;
  END LOOP;

  v_blocked := false;
  BEGIN
    EXECUTE 'SELECT authz.has_verified_email()';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: anon was permitted to execute authz.has_verified_email().';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 2: Unverified Manager C (Spoofed user_metadata.email_verified = true)
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
DECLARE
  v_blocked boolean := false;
BEGIN
  IF current_user <> 'authenticated'
     OR (SELECT auth.uid()) IS DISTINCT FROM '33333333-3333-4333-8333-333333333333'::uuid THEN
    RAISE EXCEPTION 'FAIL: Section 2 context mismatch (role=%, uid=%).', current_user, (SELECT auth.uid());
  END IF;

  BEGIN
    INSERT INTO public.managers (id, email, display_name, auth_provider)
    VALUES ('33333333-3333-4333-8333-333333333333', 'mgr-c@example.test', 'Unverified Manager', 'email');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;

  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Unverified manager bypassed verified-email check via spoofed user_metadata.';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 3: Verified Manager A — Authorized Provisioning & Self-Boundary Tests
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
DECLARE
  v_returned_id uuid;
  v_count integer;
  v_blocked boolean;
  v_private_tbl text;
BEGIN
  IF current_user <> 'authenticated'
     OR (SELECT auth.uid()) IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::uuid THEN
    RAISE EXCEPTION 'FAIL: Section 3 context mismatch (role=%, uid=%).', current_user, (SELECT auth.uid());
  END IF;

  -- Email mismatch must be rejected.
  v_blocked := false;
  BEGIN
    INSERT INTO public.managers (id, email, display_name, auth_provider)
    VALUES ('11111111-1111-4111-8111-111111111111', 'wrong@example.test', 'Manager A', 'google');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager A inserted a profile with a mismatched email address.';
  END IF;

  -- Legitimate tenant creation with RETURNING.
  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES ('11111111-1111-4111-8111-111111111111', 'mgr-a@example.test', 'Manager A', 'google');

  INSERT INTO public.businesses (id, name, owner_manager_id)
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Tenant A Retail', '11111111-1111-4111-8111-111111111111')
  RETURNING id INTO v_returned_id;

  IF v_returned_id IS DISTINCT FROM 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid THEN
    RAISE EXCEPTION 'FAIL: Business INSERT ... RETURNING did not return the created row.';
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.business_memberships
  WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND manager_id = '11111111-1111-4111-8111-111111111111'
    AND role = 'owner'
    AND status = 'active';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: Owner membership was not auto-provisioned for Manager A.';
  END IF;

  INSERT INTO public.stores (id, business_id, owner_manager_id, store_name, currency, inactivity_lock_minutes)
  VALUES (
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '11111111-1111-4111-8111-111111111111',
    'Accra Main', 'GHS', 5
  );

  INSERT INTO public.branches (id, business_id, store_id, owner_manager_id, name, location, is_primary)
  VALUES (
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '11111111-1111-4111-8111-111111111111',
    'Osu Flagship', 'Oxford Street', true
  );

  -- Direct reads against every private.* table must fail.
  FOREACH v_private_tbl IN ARRAY ARRAY[
    'private.idempotency_keys',
    'private.branch_counters',
    'private.worker_pin_credentials',
    'private.worker_sessions'
  ]
  LOOP
    v_blocked := false;
    BEGIN
      EXECUTE format('SELECT 1 FROM %s LIMIT 1', v_private_tbl);
    EXCEPTION WHEN insufficient_privilege THEN
      v_blocked := true;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FAIL: authenticated manager accessed %.', v_private_tbl;
    END IF;
  END LOOP;

  -- Direct audit_logs INSERT, business_memberships UPDATE, and stores DELETE must fail.
  v_blocked := false;
  BEGIN
    INSERT INTO public.audit_logs (business_id, actor_type, actor_id, action, entity_type, entity_id)
    VALUES (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'manager',
      '11111111-1111-4111-8111-111111111111', 'forged.event', 'store',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated manager inserted directly into public.audit_logs.';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.business_memberships
    SET status = 'revoked'
    WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated manager updated public.business_memberships directly.';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.stores WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated manager deleted from public.stores.';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 4: Verified Manager B — Cross-Tenant Isolation & Escalation Denial
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
DECLARE
  v_count integer;
  v_updated integer;
  v_blocked boolean;
BEGIN
  IF current_user <> 'authenticated'
     OR (SELECT auth.uid()) IS DISTINCT FROM '22222222-2222-4222-8222-222222222222'::uuid THEN
    RAISE EXCEPTION 'FAIL: Section 4 context mismatch (role=%, uid=%).', current_user, (SELECT auth.uid());
  END IF;

  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES ('22222222-2222-4222-8222-222222222222', 'mgr-b@example.test', 'Manager B', 'google');

  SELECT count(*) INTO v_count FROM public.managers WHERE id = '11111111-1111-4111-8111-111111111111';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-manager profile read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.businesses WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant business read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.business_memberships WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant membership read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.stores WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant store read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.branches WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant branch read leaked to Manager B.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.business_memberships (business_id, manager_id, role, status)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'owner', 'active');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager B escalated privileges via business_memberships INSERT.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.stores (business_id, owner_manager_id, store_name, currency, inactivity_lock_minutes)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'Rogue Store', 'GHS', 3);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager B created a store inside Manager A business.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.branches (business_id, store_id, owner_manager_id, name, location)
    VALUES (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '22222222-2222-4222-8222-222222222222',
      'Rogue Branch', 'Elsewhere'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager B created a branch inside Manager A store.';
  END IF;

  UPDATE public.stores SET store_name = 'Hijacked' WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN
    RAISE EXCEPTION 'FAIL: Manager B updated Manager A store.';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 5: Verified Manager A — Archive Store & Frozen Lifecycle Enforcement
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
DECLARE
  v_updated integer;
  v_blocked boolean;
BEGIN
  IF current_user <> 'authenticated'
     OR (SELECT auth.uid()) IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::uuid THEN
    RAISE EXCEPTION 'FAIL: Section 5 context mismatch (role=%, uid=%).', current_user, (SELECT auth.uid());
  END IF;

  UPDATE public.stores
  SET status = 'archived'
  WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'FAIL: Manager A could not archive own active store.';
  END IF;

  UPDATE public.stores
  SET store_name = 'Tampered Name'
  WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN
    RAISE EXCEPTION 'FAIL: Archived store was modified by Manager A.';
  END IF;

  UPDATE public.branches
  SET name = 'Tampered Branch'
  WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN
    RAISE EXCEPTION 'FAIL: Branch inside archived store was modified by Manager A.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.branches (business_id, store_id, owner_manager_id, name, location)
    VALUES (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '11111111-1111-4111-8111-111111111111',
      'Post-Archive Branch', 'Accra'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager A added a branch inside an archived store.';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 6: Narrowed `service_role` Runtime Enforcement
-- -----------------------------------------------------------------------------
SET LOCAL ROLE service_role;

DO $$
DECLARE
  v_count integer;
  v_blocked boolean;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION 'FAIL: Section 6 expected current_user=service_role (actual: %).', current_user;
  END IF;

  -- Permitted Slice 0C server-side read and append-only audit log write.
  SELECT count(*) INTO v_count
  FROM public.stores
  WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: service_role could not read seeded store row.';
  END IF;

  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id)
  VALUES (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'system',
    '11111111-1111-4111-8111-111111111111',
    'store.archived',
    'store',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

  SELECT count(*) INTO v_count
  FROM public.audit_logs
  WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: service_role could not read inserted audit_logs row.';
  END IF;

  -- Denied mutations on public.audit_logs (UPDATE, DELETE, TRUNCATE).
  v_blocked := false;
  BEGIN
    UPDATE public.audit_logs SET action = 'tampered' WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role was permitted to UPDATE public.audit_logs.';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.audit_logs WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role was permitted to DELETE from public.audit_logs.';
  END IF;

  v_blocked := false;
  BEGIN
    TRUNCATE TABLE public.audit_logs;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role was permitted to TRUNCATE public.audit_logs.';
  END IF;

  -- Denied excess verbs on other Slice 0C tables.
  v_blocked := false;
  BEGIN
    INSERT INTO public.business_memberships (business_id, manager_id, role, status)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'manager', 'active');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role unexpectedly held INSERT on public.business_memberships.';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.stores SET store_name = 'Disallowed Update' WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role unexpectedly held UPDATE on public.stores.';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.stores WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role unexpectedly held DELETE on public.stores.';
  END IF;

  v_blocked := false;
  BEGIN
    EXECUTE 'SELECT 1 FROM private.worker_pin_credentials LIMIT 1';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: service_role unexpectedly accessed private.worker_pin_credentials in Slice 0C.';
  END IF;
END;
$$;

RESET ROLE;

-- -----------------------------------------------------------------------------
-- Section 7: Owner-Level Trigger Defense-in-Depth (`audit_logs` & Archive Freeze)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_blocked boolean;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FAIL: Section 7 expected postgres or supabase_admin after restoring the privileged role (actual: %).', current_user;
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.audit_logs SET action = 'owner.tamper' WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: trg_audit_logs_immutable did not block owner UPDATE.';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.audit_logs WHERE business_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: trg_audit_logs_immutable did not block owner DELETE.';
  END IF;

  v_blocked := false;
  BEGIN
    TRUNCATE TABLE public.audit_logs;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: trg_audit_logs_no_truncate did not block owner TRUNCATE.';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.stores SET store_name = 'Owner Tamper' WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: trg_stores_guard did not block owner UPDATE on archived store.';
  END IF;

  RAISE NOTICE 'PASS: All Stage 4 Slice 0C RLS, privilege matrix, ownership, search_path, PostgREST config, archive-freeze, and audit-immutability checks passed.';
END;
$$;

ROLLBACK;
