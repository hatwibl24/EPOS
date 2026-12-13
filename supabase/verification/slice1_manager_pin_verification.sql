-- =============================================================================
-- Stage 4 – Slice 1 Hardening: Server-Side Manager Override PIN Verification
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
-- Executes inside a single transaction and rolls back cleanly (zero leftovers).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Section 1: Schema, ACL, and RLS Hardening on private.manager_pin_credentials
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_rls boolean;
  v_force_rls boolean;
  v_has_plaintext_pin boolean;
  v_policy_count integer;
  v_fn_count integer;
  v_fn regprocedure;
  v_fn_owner text;
  v_fn_secdef boolean;
  v_fn_config text[];
  v_public_acl boolean;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FAIL: Run verification as postgres or supabase_admin (actual: %).', current_user;
  END IF;

  SELECT c.relrowsecurity, c.relforcerowsecurity
  INTO v_rls, v_force_rls
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'private'
    AND c.relname = 'manager_pin_credentials';

  IF NOT coalesce(v_rls, false) OR NOT coalesce(v_force_rls, false) THEN
    RAISE EXCEPTION 'private.manager_pin_credentials must have ENABLE and FORCE ROW LEVEL SECURITY.';
  END IF;

  SELECT count(*)
  INTO v_policy_count
  FROM pg_catalog.pg_policy pol
  JOIN pg_catalog.pg_class c ON c.oid = pol.polrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'private'
    AND c.relname = 'manager_pin_credentials';

  IF v_policy_count <> 0 THEN
    RAISE EXCEPTION 'private.manager_pin_credentials must have zero RLS policies, found %.', v_policy_count;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'private'
      AND table_name = 'manager_pin_credentials'
      AND column_name = 'pin'
  )
  INTO v_has_plaintext_pin;

  IF v_has_plaintext_pin THEN
    RAISE EXCEPTION 'Plaintext pin column must not exist on private.manager_pin_credentials.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(c.relacl, pg_catalog.acldefault('r'::"char", c.relowner))
    ) AS a(grantor, grantee, privilege_type, is_grantable)
    WHERE n.nspname = 'private'
      AND c.relname = 'manager_pin_credentials'
      AND a.grantee = 0::oid
  )
  INTO v_public_acl;

  IF v_public_acl THEN
    RAISE EXCEPTION 'PUBLIC (grantee OID 0) must hold zero privileges on private.manager_pin_credentials.';
  END IF;

  IF pg_catalog.has_table_privilege('anon', 'private.manager_pin_credentials', 'SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'private.manager_pin_credentials', 'SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('service_role', 'private.manager_pin_credentials', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Direct table grants on private.manager_pin_credentials are forbidden.';
  END IF;

  SELECT count(*)
  INTO v_fn_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'slice1_get_manager_pin_status',
      'slice1_set_manager_pin_credential',
      'slice1_begin_manager_pin_verification',
      'slice1_complete_manager_pin_verification'
    );

  IF v_fn_count <> 4 THEN
    RAISE EXCEPTION 'Expected 4 Slice 1 manager PIN RPCs in public, found %.', v_fn_count;
  END IF;

  FOR v_fn IN
    SELECT oid::regprocedure
    FROM pg_catalog.pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN (
        'slice1_get_manager_pin_status',
        'slice1_set_manager_pin_credential',
        'slice1_begin_manager_pin_verification',
        'slice1_complete_manager_pin_verification'
      )
  LOOP
    SELECT pg_catalog.pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig
    INTO v_fn_owner, v_fn_secdef, v_fn_config
    FROM pg_catalog.pg_proc p
    WHERE p.oid = v_fn;

    IF v_fn_owner <> 'postgres' THEN
      RAISE EXCEPTION 'Function % must be owned by postgres, got %.', v_fn, v_fn_owner;
    END IF;

    IF NOT coalesce(v_fn_secdef, false) THEN
      RAISE EXCEPTION 'Function % must be SECURITY DEFINER.', v_fn;
    END IF;

    IF v_fn_config IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM unnest(v_fn_config) AS e WHERE e IN ('search_path=', 'search_path=""')
       ) THEN
      RAISE EXCEPTION 'Function % must pin empty search_path.', v_fn;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        coalesce(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))
      ) a
      WHERE p.oid = v_fn
        AND a.grantee = 0::oid
    )
    INTO v_public_acl;

    IF v_public_acl THEN
      RAISE EXCEPTION 'PUBLIC (grantee OID 0) must not hold EXECUTE privilege on %.', v_fn;
    END IF;

    IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'Least-privilege EXECUTE matrix violated for %.', v_fn;
    END IF;
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- Section 2: Functional Lifecycle Test (Set, Verify, Rate Limit, Lockout, Audit)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_mgr_id uuid := gen_random_uuid();
  v_email text := 'pin-verify-' || replace(v_mgr_id::text, '-', '') || '@example.com';
  v_biz jsonb;
  v_biz_id uuid;
  v_status jsonb;
  v_set_res jsonb;
  v_begin_res jsonb;
  v_complete_res jsonb;
  v_i integer;
  v_locked boolean := false;
  v_rate_limited boolean := false;
  v_audit_count integer;
BEGIN
  INSERT INTO auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  )
  VALUES (
    '00000000-0000-0000-0000-000000000000'::uuid,
    v_mgr_id,
    'authenticated',
    'authenticated',
    v_email,
    '$2a$10$verificationplaceholderhashvalue000000000000000000000000',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  );

  INSERT INTO public.managers (id, email, display_name, auth_provider)
  VALUES (v_mgr_id, v_email, 'PIN Verify Manager', 'email');

  v_biz := public.slice1_create_business_atomic(
    v_mgr_id,
    'PIN Audit Business',
    repeat('a', 64),
    repeat('b', 64),
    'api',
    'business.create'
  );
  v_biz_id := (v_biz->'business'->>'id')::uuid;

  v_status := public.slice1_get_manager_pin_status(v_mgr_id);
  IF (v_status->>'configured')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected configured=false initially.';
  END IF;

  v_set_res := public.slice1_set_manager_pin_credential(
    v_mgr_id,
    repeat('c', 128),
    repeat('d', 32),
    'scrypt-v1'
  );
  IF (v_set_res->>'configured')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected configured=true after setting PIN credential.';
  END IF;

  v_begin_res := public.slice1_begin_manager_pin_verification(v_mgr_id, 3, 60);
  IF v_begin_res->>'pin_hash' <> repeat('c', 128) THEN
    RAISE EXCEPTION 'Unexpected pin_hash returned by begin verification RPC.';
  END IF;

  -- Trigger 2 consecutive failures with max=2 -> lockout active
  FOR v_i IN 1..2 LOOP
    v_complete_res := public.slice1_complete_manager_pin_verification(v_mgr_id, false, 2, 300);
  END LOOP;
  IF v_complete_res->>'locked_until' IS NULL THEN
    RAISE EXCEPTION 'Expected locked_until to be set after reaching max failed attempts.';
  END IF;

  BEGIN
    PERFORM public.slice1_begin_manager_pin_verification(v_mgr_id, 8, 60);
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%SLICE1_PIN_LOCKED_OUT:%' THEN
        v_locked := true;
      END IF;
  END;
  IF NOT v_locked THEN
    RAISE EXCEPTION 'Expected SLICE1_PIN_LOCKED_OUT exception while locked.';
  END IF;

  -- Rotating PIN clears lockout; low rate limit max=1 blocks 2nd rapid attempt
  v_set_res := public.slice1_set_manager_pin_credential(
    v_mgr_id,
    repeat('e', 128),
    repeat('f', 32),
    'scrypt-pepper-v1'
  );
  IF (v_set_res->>'rotated')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected rotated=true when updating existing PIN credential.';
  END IF;

  PERFORM public.slice1_begin_manager_pin_verification(v_mgr_id, 1, 60);
  BEGIN
    PERFORM public.slice1_begin_manager_pin_verification(v_mgr_id, 1, 60);
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%SLICE1_PIN_RATE_LIMITED:%' THEN
        v_rate_limited := true;
      END IF;
  END;
  IF NOT v_rate_limited THEN
    RAISE EXCEPTION 'Expected SLICE1_PIN_RATE_LIMITED exception when rate limit exceeded.';
  END IF;

  SELECT count(*) INTO v_audit_count
  FROM public.audit_logs
  WHERE business_id = v_biz_id
    AND action IN ('manager.pin.configured', 'manager.pin.updated', 'manager.pin.locked');

  IF v_audit_count < 3 THEN
    RAISE EXCEPTION 'Expected manager PIN lifecycle events in public.audit_logs.';
  END IF;
END
$$;

ROLLBACK;
