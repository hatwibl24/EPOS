-- =============================================================================
-- Stage 4 – Slice 1: Atomic Idempotency & RPC Verification Script
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
--
-- Wrapped in BEGIN ... ROLLBACK so zero test rows remain after execution.
-- Run ONLY after applying:
--   1. supabase/migrations/202612110001_slice0c_foundation_schema.sql
--   2. supabase/migrations/202612110002_slice0c_rls_and_grants.sql
--   3. supabase/migrations/202612120001_slice1_atomic_idempotency_rpcs.sql
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_count integer;
  v_rec record;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FAIL: Run verification starting as postgres or supabase_admin (actual: %).', current_user;
  END IF;

  -- Confirm private.manager_idempotency_records exists with ENABLE + FORCE RLS.
  SELECT count(*)
  INTO v_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'private'
    AND c.relname = 'manager_idempotency_records'
    AND c.relrowsecurity
    AND c.relforcerowsecurity;

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: private.manager_idempotency_records missing ENABLE/FORCE RLS.';
  END IF;

  -- Confirm PUBLIC (grantee OID 0), anon, authenticated, and service_role hold
  -- zero privileges on private.manager_idempotency_records.
  FOR v_rec IN
    SELECT a.grantee, a.privilege_type
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(c.relacl, pg_catalog.acldefault('r'::"char", c.relowner))
    ) AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE n.nspname = 'private'
      AND c.relname = 'manager_idempotency_records'
      AND a.grantee = 0::oid
  LOOP
    RAISE EXCEPTION 'FAIL: PUBLIC unexpectedly holds % on private.manager_idempotency_records.', v_rec.privilege_type;
  END LOOP;

  IF pg_catalog.has_table_privilege('anon', 'private.manager_idempotency_records', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'private.manager_idempotency_records', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'private.manager_idempotency_records', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'private.manager_idempotency_records', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: Unexpected table grant on private.manager_idempotency_records.';
  END IF;

  -- Confirm all 3 RPCs exist, are owned by postgres, pin empty search_path,
  -- and grant EXECUTE solely to service_role (zero PUBLIC/anon/authenticated).
  SELECT count(*)
  INTO v_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'slice1_create_business_atomic',
      'slice1_create_store_atomic',
      'slice1_create_branch_atomic'
    )
    AND p.prosecdef;

  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: Expected 3 SECURITY DEFINER Slice 1 RPCs in public, found %.', v_count;
  END IF;

  FOR v_rec IN
    SELECT
      p.oid,
      p.proname,
      pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
      p.proconfig,
      p.proacl,
      p.proowner
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'slice1_create_business_atomic',
        'slice1_create_store_atomic',
        'slice1_create_branch_atomic'
      )
  LOOP
    IF v_rec.owner_name <> 'postgres' THEN
      RAISE EXCEPTION 'FAIL: RPC public.% owner must be postgres (actual: %).', v_rec.proname, v_rec.owner_name;
    END IF;
    IF v_rec.proconfig IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM unnest(v_rec.proconfig) AS e WHERE e IN ('search_path=', 'search_path=""')
       ) THEN
      RAISE EXCEPTION 'FAIL: RPC public.% does not pin empty search_path.', v_rec.proname;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(
        coalesce(v_rec.proacl, pg_catalog.acldefault('f'::"char", v_rec.proowner))
      ) AS a(grantor, grantee, privilege_type, is_grantable)
      WHERE a.grantee = 0::oid
    ) THEN
      RAISE EXCEPTION 'FAIL: PUBLIC unexpectedly holds EXECUTE on public.%.', v_rec.proname;
    END IF;
    IF pg_catalog.has_function_privilege('anon', v_rec.oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_rec.oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_rec.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: Execute privilege matrix invalid for public.%.', v_rec.proname;
    END IF;
  END LOOP;

  -- Seed two verified managers and one unverified manager in auth.users.
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (
      '00000000-0000-0000-0000-000000000000',
      '11111111-1111-4111-8111-111111111111',
      'authenticated', 'authenticated', 's1-a@example.test', '',
      now(), '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now()
    ),
    (
      '00000000-0000-0000-0000-000000000000',
      '22222222-2222-4222-8222-222222222222',
      'authenticated', 'authenticated', 's1-b@example.test', '',
      now(), '{"provider":"google"}'::jsonb, '{}'::jsonb, now(), now()
    ),
    (
      '00000000-0000-0000-0000-000000000000',
      '33333333-3333-4333-8333-333333333333',
      'authenticated', 'authenticated', 's1-c@example.test', '',
      NULL, '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now()
    );
END;
$$;

-- Verify anon and authenticated cannot execute any Slice 1 RPC.
SET LOCAL ROLE anon;
DO $$
DECLARE
  v_blocked boolean := false;
BEGIN
  BEGIN
    PERFORM public.slice1_create_business_atomic(
      '11111111-1111-4111-8111-111111111111'::uuid,
      'Denied Anon Biz',
      repeat('a', 64),
      repeat('b', 64)
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: anon was permitted to call slice1_create_business_atomic.';
  END IF;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_blocked boolean := false;
BEGIN
  BEGIN
    PERFORM public.slice1_create_business_atomic(
      '11111111-1111-4111-8111-111111111111'::uuid,
      'Denied Auth Biz',
      repeat('a', 64),
      repeat('b', 64)
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated was permitted to call slice1_create_business_atomic.';
  END IF;
END;
$$;
RESET ROLE;

-- Exercise atomic creation, replay, payload mismatch, tenant isolation, and rollback as service_role.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_mgr_a uuid := '11111111-1111-4111-8111-111111111111'::uuid;
  v_mgr_b uuid := '22222222-2222-4222-8222-222222222222'::uuid;
  v_mgr_c uuid := '33333333-3333-4333-8333-333333333333'::uuid;
  v_res1 jsonb;
  v_res2 jsonb;
  v_biz_id uuid;
  v_store_res1 jsonb;
  v_store_res2 jsonb;
  v_store_id uuid;
  v_branch_res1 jsonb;
  v_branch_res2 jsonb;
  v_branch_id uuid;
  v_blocked boolean;
  v_count integer;
  v_key_biz text := repeat('1', 64);
  v_hash_biz text := repeat('2', 64);
  v_key_store text := repeat('3', 64);
  v_hash_store text := repeat('4', 64);
  v_key_branch text := repeat('5', 64);
  v_hash_branch text := repeat('6', 64);
BEGIN
  -- Profile required before business creation.
  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_business_atomic(v_mgr_a, 'No Profile Biz', v_key_biz, v_hash_biz);
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM LIKE 'SLICE1_PROFILE_REQUIRED:%' THEN
      v_blocked := true;
    END IF;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Expected SLICE1_PROFILE_REQUIRED when profile is absent.';
  END IF;

  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES
    (v_mgr_a, 's1-a@example.test', 'Manager A', 'email'),
    (v_mgr_b, 's1-b@example.test', 'Manager B', 'google');

  -- Unverified email rejected inside RPC.
  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_business_atomic(v_mgr_c, 'Unverified Biz', v_key_biz, v_hash_biz);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Expected unverified manager rejection.';
  END IF;

  -- Atomic business creation + replay + changed-payload key reuse rejection.
  v_res1 := public.slice1_create_business_atomic(v_mgr_a, 'Alpha Holdings', v_key_biz, v_hash_biz);
  IF (v_res1->>'replayed')::boolean IS NOT false THEN
    RAISE EXCEPTION 'FAIL: First business creation should not report replayed=true.';
  END IF;
  v_biz_id := (v_res1->'business'->>'id')::uuid;

  v_res2 := public.slice1_create_business_atomic(v_mgr_a, 'Alpha Holdings', v_key_biz, v_hash_biz);
  IF (v_res2->>'replayed')::boolean IS NOT true OR (v_res2->'business'->>'id')::uuid <> v_biz_id THEN
    RAISE EXCEPTION 'FAIL: Replay of business creation did not return identical business.';
  END IF;

  SELECT count(*) INTO v_count FROM public.businesses WHERE owner_manager_id = v_mgr_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected 1 business row after replay, found %.', v_count;
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_business_atomic(v_mgr_a, 'Mutated Holdings', v_key_biz, repeat('9', 64));
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM LIKE 'SLICE1_IDEMPOTENCY_KEY_REUSED:%' THEN
      v_blocked := true;
    END IF;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Expected SLICE1_IDEMPOTENCY_KEY_REUSED for business.';
  END IF;

  -- Subtransaction rollback leaves zero stores when primary branch fails validation/constraints.
  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_store_atomic(
      v_mgr_a,
      v_biz_id,
      'Rolled Back Store',
      'UGX',
      5,
      repeat('7', 64),
      repeat('8', 64),
      '{"name": "", "location": "No Name"}'::jsonb
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Expected validation exception for invalid primary branch.';
  END IF;
  SELECT count(*) INTO v_count FROM public.stores WHERE business_id = v_biz_id;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Failed store creation left % store row(s) behind.', v_count;
  END IF;

  -- Atomic store + primary branch creation + replay + cross-tenant denial.
  v_store_res1 := public.slice1_create_store_atomic(
    v_mgr_a,
    v_biz_id,
    'Kampala Store',
    'UGX',
    5,
    v_key_store,
    v_hash_store,
    '{"name": "Main Branch", "location": "Kampala Rd", "phone": "+256700000111"}'::jsonb
  );
  v_store_id := (v_store_res1->'store'->>'id')::uuid;
  IF (v_store_res1->>'replayed')::boolean IS NOT false THEN
    RAISE EXCEPTION 'FAIL: First store creation should have replayed=false.';
  END IF;

  v_store_res2 := public.slice1_create_store_atomic(
    v_mgr_a,
    v_biz_id,
    'Kampala Store',
    'UGX',
    5,
    v_key_store,
    v_hash_store,
    '{"name": "Main Branch", "location": "Kampala Rd", "phone": "+256700000111"}'::jsonb
  );
  IF (v_store_res2->>'replayed')::boolean IS NOT true OR (v_store_res2->'store'->>'id')::uuid <> v_store_id THEN
    RAISE EXCEPTION 'FAIL: Store replay failed.';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_store_atomic(
      v_mgr_b,
      v_biz_id,
      'Intruder Store',
      'UGX',
      5,
      repeat('a', 64),
      repeat('b', 64),
      NULL
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant store creation was not denied.';
  END IF;

  -- Atomic branch creation + replay + second primary branch denial.
  v_branch_res1 := public.slice1_create_branch_atomic(
    v_mgr_a,
    v_biz_id,
    v_store_id,
    'Acacia Branch',
    'Plot 2 Acacia Ave',
    NULL,
    false,
    v_key_branch,
    v_hash_branch
  );
  v_branch_id := (v_branch_res1->'branch'->>'id')::uuid;

  v_branch_res2 := public.slice1_create_branch_atomic(
    v_mgr_a,
    v_biz_id,
    v_store_id,
    'Acacia Branch',
    'Plot 2 Acacia Ave',
    NULL,
    false,
    v_key_branch,
    v_hash_branch
  );
  IF (v_branch_res2->>'replayed')::boolean IS NOT true OR (v_branch_res2->'branch'->>'id')::uuid <> v_branch_id THEN
    RAISE EXCEPTION 'FAIL: Branch replay failed.';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.slice1_create_branch_atomic(
      v_mgr_a,
      v_biz_id,
      v_store_id,
      'Second Primary',
      'Somewhere',
      NULL,
      true,
      repeat('c', 64),
      repeat('d', 64)
    );
  EXCEPTION WHEN unique_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Duplicate active primary branch was not blocked.';
  END IF;

  SELECT count(*) INTO v_count FROM public.audit_logs WHERE business_id = v_biz_id;
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'FAIL: Expected 4 atomic audit_logs rows (business + store + primary branch + extra branch), found %.', v_count;
  END IF;
END;
$$;
RESET ROLE;

ROLLBACK;
