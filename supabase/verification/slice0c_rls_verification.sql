-- =============================================================================
-- Stage 4 – Slice 0C: Post-Migration RLS & Private Schema Verification Script
-- NOTE: Non-migration verification script wrapped in BEGIN ... ROLLBACK so zero
--       test rows are left behind in `pos-production` (`hwakghfquonfknmswsxy`).
-- Run ONLY after applying:
--   1. supabase/migrations/202612110001_slice0c_foundation_schema.sql
--   2. supabase/migrations/202612110002_slice0c_rls_and_grants.sql
-- =============================================================================

BEGIN;

-- 1. Confirm ENABLE + FORCE RLS on all 6 public tables and all 4 private tables.
DO $$
DECLARE
  v_missing integer;
BEGIN
  SELECT count(*)
  INTO v_missing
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

  IF v_missing > 0 THEN
    RAISE EXCEPTION 'FAIL: % table(s) missing ENABLE/FORCE ROW LEVEL SECURITY.', v_missing;
  END IF;
END;
$$;

-- 2. Confirm `private` schema grants zero USAGE to PUBLIC, anon, authenticated.
DO $$
BEGIN
  IF has_schema_privilege('anon', 'private', 'USAGE')
     OR has_schema_privilege('authenticated', 'private', 'USAGE') THEN
    RAISE EXCEPTION 'FAIL: anon or authenticated unexpectedly has USAGE on private schema.';
  END IF;

  IF has_schema_privilege('anon', 'authz', 'USAGE') THEN
    RAISE EXCEPTION 'FAIL: anon unexpectedly has USAGE on authz schema.';
  END IF;
END;
$$;

-- 3. Confirm zero policies exist for `anon` or on any `private.*` table.
DO $$
DECLARE
  v_bad_policies integer;
BEGIN
  SELECT count(*)
  INTO v_bad_policies
  FROM pg_policies
  WHERE schemaname = 'private'
     OR 'anon' = ANY(roles)
     OR 'public' = ANY(roles);

  IF v_bad_policies > 0 THEN
    RAISE EXCEPTION 'FAIL: Found % overly broad or private-schema RLS policy/policies.', v_bad_policies;
  END IF;
END;
$$;

-- 4. Confirm zero DELETE grants for anon/authenticated on public foundation tables.
DO $$
DECLARE
  v_bad_grants integer;
BEGIN
  SELECT count(*)
  INTO v_bad_grants
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public'
    AND table_name IN ('managers', 'businesses', 'business_memberships', 'stores', 'branches', 'audit_logs')
    AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    AND (
      grantee IN ('PUBLIC', 'anon')
      OR privilege_type = 'DELETE'
      OR (table_name IN ('business_memberships', 'audit_logs') AND privilege_type IN ('INSERT', 'UPDATE'))
    );

  IF v_bad_grants > 0 THEN
    RAISE EXCEPTION 'FAIL: Found % unexpected table grant(s).', v_bad_grants;
  END IF;
END;
$$;

-- 5. Behavioral isolation test using three disposable auth.users entries
--    (rolled back at the end of this script):
--      - Manager A (verified)
--      - Manager B (verified, separate tenant)
--      - Manager C (unverified email)
DO $$
DECLARE
  v_mgr_a uuid := '11111111-1111-4111-8111-111111111111';
  v_mgr_b uuid := '22222222-2222-4222-8222-222222222222';
  v_mgr_c uuid := '33333333-3333-4333-8333-333333333333';
  v_biz_a uuid;
  v_store_a uuid;
  v_branch_a uuid;
  v_count integer;
  v_updated integer;
  v_blocked boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_mgr_a, 'authenticated', 'authenticated', 'mgr-a@example.test', now(), '{"provider":"google"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_mgr_b, 'authenticated', 'authenticated', 'mgr-b@example.test', now(), '{"provider":"google"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_mgr_c, 'authenticated', 'authenticated', 'mgr-c@example.test', NULL,  '{"provider":"email"}'::jsonb, '{"email_verified":true}'::jsonb, now(), now());

  -- Unauthenticated (`anon`) must be blocked from reading managers.
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.managers;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: anon was permitted to query public.managers.';
  END IF;
  RESET ROLE;

  -- Unverified Manager C (even with spoofed user_metadata.email_verified=true) must be denied.
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_c::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_mgr_c::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  v_blocked := false;
  BEGIN
    INSERT INTO public.managers (id, email, display_name, auth_provider)
    VALUES (v_mgr_c, 'mgr-c@example.test', 'Unverified Manager', 'email');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: unverified manager was allowed to insert profile via spoofed metadata.';
  END IF;

  -- Verified Manager A creates own profile, business (with RETURNING), store, and branch.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_mgr_a::text, true);
  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES (v_mgr_a, 'mgr-a@example.test', 'Manager A', 'google');

  INSERT INTO public.businesses (name, owner_manager_id)
  VALUES ('Tenant A Retail', v_mgr_a)
  RETURNING id INTO v_biz_a;

  SELECT count(*) INTO v_count
  FROM public.business_memberships
  WHERE business_id = v_biz_a AND manager_id = v_mgr_a AND role = 'owner' AND status = 'active';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: Owner membership was not auto-provisioned for Manager A.';
  END IF;

  INSERT INTO public.stores (business_id, owner_manager_id, store_name, currency, inactivity_lock_minutes)
  VALUES (v_biz_a, v_mgr_a, 'Accra Main', 'GHS', 5)
  RETURNING id INTO v_store_a;

  INSERT INTO public.branches (business_id, store_id, owner_manager_id, name, location, is_primary)
  VALUES (v_biz_a, v_store_a, v_mgr_a, 'Osu Flagship', 'Oxford Street', true)
  RETURNING id INTO v_branch_a;

  -- Manager A must be denied direct private schema queries.
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM private.worker_pin_credentials;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated manager accessed private.worker_pin_credentials.';
  END IF;

  -- Manager A must be denied inserting or mutating audit_logs directly.
  v_blocked := false;
  BEGIN
    INSERT INTO public.audit_logs (business_id, actor_type, actor_id, action, entity_type, entity_id)
    VALUES (v_biz_a, 'manager', v_mgr_a, 'forged.event', 'store', v_store_a::text);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated manager inserted directly into public.audit_logs.';
  END IF;

  -- Manager B (different verified tenant) sees zero rows belonging to Manager A.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_mgr_b::text, true);
  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES (v_mgr_b, 'mgr-b@example.test', 'Manager B', 'google');

  SELECT count(*) INTO v_count FROM public.businesses WHERE id = v_biz_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant business read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.stores WHERE id = v_store_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant store read leaked to Manager B.';
  END IF;

  SELECT count(*) INTO v_count FROM public.branches WHERE id = v_branch_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Cross-tenant branch read leaked to Manager B.';
  END IF;

  -- Manager B cannot self-insert into Manager A's business_memberships (role escalation).
  v_blocked := false;
  BEGIN
    INSERT INTO public.business_memberships (business_id, manager_id, role, status)
    VALUES (v_biz_a, v_mgr_b, 'owner', 'active');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager B escalated privileges via business_memberships INSERT.';
  END IF;

  -- Manager B cannot create a branch inside Manager A's store.
  v_blocked := false;
  BEGIN
    INSERT INTO public.branches (business_id, store_id, owner_manager_id, name, location)
    VALUES (v_biz_a, v_store_a, v_mgr_b, 'Rogue Branch', 'Elsewhere');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Manager B created a branch inside Manager A store.';
  END IF;

  -- Manager A archives store; subsequent store update and branch update must affect 0 rows / fail.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_mgr_a::text, true);
  UPDATE public.stores SET status = 'archived' WHERE id = v_store_a;

  UPDATE public.stores SET store_name = 'Tampered Name' WHERE id = v_store_a;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN
    RAISE EXCEPTION 'FAIL: Archived store was modified by Manager A.';
  END IF;

  UPDATE public.branches SET name = 'Tampered Branch' WHERE id = v_branch_a;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN
    RAISE EXCEPTION 'FAIL: Branch inside archived store was modified by Manager A.';
  END IF;

  -- Privileged audit_logs insert succeeds, but UPDATE/DELETE raises immutability error.
  RESET ROLE;
  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id)
  VALUES (v_biz_a, v_store_a, v_branch_a, 'system', v_mgr_a, 'store.archived', 'store', v_store_a::text);

  v_blocked := false;
  BEGIN
    DELETE FROM public.audit_logs WHERE business_id = v_biz_a;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: Immutable audit_logs row was deleted.';
  END IF;

  RAISE NOTICE 'PASS: All Stage 4 Slice 0C RLS, private schema, isolation, archive freeze, and audit immutability checks passed.';
END;
$$;

ROLLBACK;
