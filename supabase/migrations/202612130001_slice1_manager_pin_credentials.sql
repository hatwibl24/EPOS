-- =============================================================================
-- Stage 4 – Slice 1 Hardening: Server-Side Manager Override PIN Credentials
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
-- Prerequisite:
--   - 202612110001_slice0c_foundation_schema.sql (UNCHANGED)
--   - 202612110002_slice0c_rls_and_grants.sql (UNCHANGED)
--   - 202612120001_slice1_atomic_idempotency_rpcs.sql (UNCHANGED)
--
-- Purpose:
--   Eliminates plaintext manager PIN persistence in browser localStorage by
--   moving manager override PIN credentials, scrypt hashes, rate limiting, and
--   failed-attempt lockouts strictly server-side behind verified JWTs.
--
-- Security guarantees:
--   1. `private.manager_pin_credentials` has ENABLE + FORCE ROW LEVEL SECURITY,
--      zero RLS policies, and ZERO grants to PUBLIC, anon, authenticated, or
--      service_role. No plaintext `pin` column exists anywhere in PostgreSQL.
--   2. All four RPCs run as `SECURITY DEFINER`, owned by `postgres`, with pinned
--      `SET search_path = ''`.
--   3. EXECUTE on all four RPCs is revoked from PUBLIC, anon, and
--      authenticated, and granted exclusively to `service_role`.
--   4. Concurrent verifications and rotations serialize cleanly via
--      transaction-scoped advisory locks (`pg_advisory_xact_lock`).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Server-Only Manager PIN Credential Table (in `private` schema)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.manager_pin_credentials (
  manager_id uuid PRIMARY KEY REFERENCES public.managers(id) ON DELETE RESTRICT,
  pin_hash text NOT NULL
    CONSTRAINT manager_pin_hash_hex_chk CHECK (pin_hash ~ '^[a-f0-9]{128}$'),
  pin_salt text NOT NULL
    CONSTRAINT manager_pin_salt_hex_chk CHECK (pin_salt ~ '^[a-f0-9]{32}$'),
  hash_algorithm text NOT NULL
    CONSTRAINT manager_pin_algo_chk CHECK (hash_algorithm IN ('scrypt-v1', 'scrypt-pepper-v1')),
  failed_attempts integer NOT NULL DEFAULT 0
    CONSTRAINT manager_pin_failed_attempts_chk CHECK (failed_attempts BETWEEN 0 AND 1000),
  locked_until timestamptz NULL,
  attempt_window_started_at timestamptz NOT NULL DEFAULT now(),
  attempt_window_count integer NOT NULL DEFAULT 0
    CONSTRAINT manager_pin_attempt_window_count_chk CHECK (attempt_window_count BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE private.manager_pin_credentials IS
  'Server-only hashed manager override PIN credentials, rate-limit counters, and lockout timestamps. Accessible only via SECURITY DEFINER RPCs.';

REVOKE ALL ON TABLE private.manager_pin_credentials
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE private.manager_pin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.manager_pin_credentials FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 2. Manager PIN Status RPC (never returns hash or salt)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_get_manager_pin_status(
  p_manager_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_verified_user boolean := false;
  v_cred private.manager_pin_credentials%ROWTYPE;
  v_now timestamptz := now();
  v_active_locked_until timestamptz := NULL;
BEGIN
  IF p_manager_id IS NULL THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Manager ID is required.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= v_now)
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  )
  INTO v_verified_user;

  IF NOT v_verified_user THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: A verified manager account is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT c.*
  INTO v_cred
  FROM private.manager_pin_credentials c
  WHERE c.manager_id = p_manager_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'configured', false,
      'locked_until', NULL,
      'failed_attempts', 0
    );
  END IF;

  IF v_cred.locked_until IS NOT NULL AND v_cred.locked_until > v_now THEN
    v_active_locked_until := v_cred.locked_until;
  END IF;

  RETURN jsonb_build_object(
    'configured', true,
    'locked_until', v_active_locked_until,
    'failed_attempts', v_cred.failed_attempts
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Set / Rotate Hashed Manager Override PIN RPC
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_set_manager_pin_credential(
  p_manager_id uuid,
  p_pin_hash text,
  p_pin_salt text,
  p_hash_algorithm text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_hash text := lower(btrim(coalesce(p_pin_hash, '')));
  v_salt text := lower(btrim(coalesce(p_pin_salt, '')));
  v_algo text := btrim(coalesce(p_hash_algorithm, ''));
  v_verified_user boolean := false;
  v_has_profile boolean := false;
  v_is_rotation boolean := false;
  v_audit_business_id uuid;
  v_now timestamptz := now();
BEGIN
  IF p_manager_id IS NULL
     OR v_hash !~ '^[a-f0-9]{128}$'
     OR v_salt !~ '^[a-f0-9]{32}$'
     OR v_algo NOT IN ('scrypt-v1', 'scrypt-pepper-v1') THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid hashed PIN credential parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= v_now)
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  )
  INTO v_verified_user;

  IF NOT v_verified_user THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: A verified manager account is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.managers m
    WHERE m.id = p_manager_id
  )
  INTO v_has_profile;

  IF NOT v_has_profile THEN
    RAISE EXCEPTION 'SLICE1_PROFILE_REQUIRED: Manager profile is required before saving an override PIN.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('manager_pin'),
    pg_catalog.hashtext(p_manager_id::text)
  );

  SELECT EXISTS (
    SELECT 1
    FROM private.manager_pin_credentials c
    WHERE c.manager_id = p_manager_id
  )
  INTO v_is_rotation;

  INSERT INTO private.manager_pin_credentials (
    manager_id,
    pin_hash,
    pin_salt,
    hash_algorithm,
    failed_attempts,
    locked_until,
    attempt_window_started_at,
    attempt_window_count,
    created_at,
    updated_at
  )
  VALUES (
    p_manager_id,
    v_hash,
    v_salt,
    v_algo,
    0,
    NULL,
    v_now,
    0,
    v_now,
    v_now
  )
  ON CONFLICT (manager_id) DO UPDATE
  SET
    pin_hash = EXCLUDED.pin_hash,
    pin_salt = EXCLUDED.pin_salt,
    hash_algorithm = EXCLUDED.hash_algorithm,
    failed_attempts = 0,
    locked_until = NULL,
    attempt_window_started_at = v_now,
    attempt_window_count = 0,
    updated_at = v_now;

  SELECT bm.business_id
  INTO v_audit_business_id
  FROM public.business_memberships bm
  JOIN public.businesses b ON b.id = bm.business_id
  WHERE bm.manager_id = p_manager_id
    AND bm.status = 'active'
    AND b.status = 'active'
  ORDER BY bm.created_at ASC
  LIMIT 1;

  IF v_audit_business_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      business_id,
      actor_type,
      actor_id,
      action,
      entity_type,
      entity_id,
      metadata
    )
    VALUES (
      v_audit_business_id,
      'manager',
      p_manager_id,
      CASE WHEN v_is_rotation THEN 'manager.pin.updated' ELSE 'manager.pin.configured' END,
      'manager',
      p_manager_id::text,
      jsonb_build_object(
        'hashAlgorithm', v_algo
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'configured', true,
    'rotated', v_is_rotation
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Begin Verification RPC (Enforces Lockout + Sliding Window Rate Limit)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_begin_manager_pin_verification(
  p_manager_id uuid,
  p_rate_limit_max integer DEFAULT 8,
  p_rate_limit_window_seconds integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_verified_user boolean := false;
  v_cred private.manager_pin_credentials%ROWTYPE;
  v_now timestamptz := now();
  v_retry_seconds integer;
  v_window_expires_at timestamptz;
  v_next_window_started timestamptz;
  v_next_window_count integer;
BEGIN
  IF p_manager_id IS NULL
     OR p_rate_limit_max IS NULL
     OR p_rate_limit_max NOT BETWEEN 1 AND 100
     OR p_rate_limit_window_seconds IS NULL
     OR p_rate_limit_window_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid PIN verification parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= v_now)
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  )
  INTO v_verified_user;

  IF NOT v_verified_user THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: A verified manager account is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('manager_pin'),
    pg_catalog.hashtext(p_manager_id::text)
  );

  SELECT c.*
  INTO v_cred
  FROM private.manager_pin_credentials c
  WHERE c.manager_id = p_manager_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE1_PIN_NOT_CONFIGURED: Manager override PIN has not been set yet.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_cred.locked_until IS NOT NULL AND v_cred.locked_until > v_now THEN
    v_retry_seconds := GREATEST(
      1,
      ceil(extract(epoch FROM (v_cred.locked_until - v_now)))::integer
    );
    RAISE EXCEPTION 'SLICE1_PIN_LOCKED_OUT:RETRY_AFTER=%:Too many incorrect PIN attempts. Try again later.', v_retry_seconds
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_window_expires_at :=
    v_cred.attempt_window_started_at + (p_rate_limit_window_seconds::text || ' seconds')::interval;

  IF v_window_expires_at <= v_now THEN
    v_next_window_started := v_now;
    v_next_window_count := 1;
  ELSIF v_cred.attempt_window_count >= p_rate_limit_max THEN
    v_retry_seconds := GREATEST(
      1,
      ceil(extract(epoch FROM (v_window_expires_at - v_now)))::integer
    );
    RAISE EXCEPTION 'SLICE1_PIN_RATE_LIMITED:RETRY_AFTER=%:Too many PIN attempts. Wait before trying again.', v_retry_seconds
      USING ERRCODE = 'insufficient_privilege';
  ELSE
    v_next_window_started := v_cred.attempt_window_started_at;
    v_next_window_count := v_cred.attempt_window_count + 1;
  END IF;

  UPDATE private.manager_pin_credentials
  SET
    attempt_window_started_at = v_next_window_started,
    attempt_window_count = v_next_window_count,
    updated_at = v_now
  WHERE manager_id = p_manager_id;

  RETURN jsonb_build_object(
    'pin_hash', v_cred.pin_hash,
    'pin_salt', v_cred.pin_salt,
    'hash_algorithm', v_cred.hash_algorithm,
    'failed_attempts', v_cred.failed_attempts
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Complete Verification RPC (Updates Failed Attempts / Lockout + Audit)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_complete_manager_pin_verification(
  p_manager_id uuid,
  p_succeeded boolean,
  p_max_failed_attempts integer DEFAULT 5,
  p_lockout_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cred private.manager_pin_credentials%ROWTYPE;
  v_now timestamptz := now();
  v_next_failed integer;
  v_locked_until timestamptz := NULL;
  v_remaining integer;
  v_retry_after integer := 0;
  v_audit_business_id uuid;
BEGIN
  IF p_manager_id IS NULL
     OR p_succeeded IS NULL
     OR p_max_failed_attempts IS NULL
     OR p_max_failed_attempts NOT BETWEEN 1 AND 100
     OR p_lockout_seconds IS NULL
     OR p_lockout_seconds NOT BETWEEN 10 AND 86400 THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid PIN completion parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('manager_pin'),
    pg_catalog.hashtext(p_manager_id::text)
  );

  SELECT c.*
  INTO v_cred
  FROM private.manager_pin_credentials c
  WHERE c.manager_id = p_manager_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE1_PIN_NOT_CONFIGURED: Manager override PIN has not been set yet.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_succeeded THEN
    UPDATE private.manager_pin_credentials
    SET
      failed_attempts = 0,
      locked_until = NULL,
      updated_at = v_now
    WHERE manager_id = p_manager_id;

    v_next_failed := 0;
    v_remaining := p_max_failed_attempts;
  ELSE
    v_next_failed := v_cred.failed_attempts + 1;
    IF v_next_failed >= p_max_failed_attempts THEN
      v_locked_until := v_now + (p_lockout_seconds::text || ' seconds')::interval;
      v_retry_after := p_lockout_seconds;
      v_remaining := 0;
    ELSE
      v_locked_until := NULL;
      v_retry_after := 0;
      v_remaining := GREATEST(0, p_max_failed_attempts - v_next_failed);
    END IF;

    UPDATE private.manager_pin_credentials
    SET
      failed_attempts = v_next_failed,
      locked_until = v_locked_until,
      updated_at = v_now
    WHERE manager_id = p_manager_id;
  END IF;

  SELECT bm.business_id
  INTO v_audit_business_id
  FROM public.business_memberships bm
  JOIN public.businesses b ON b.id = bm.business_id
  WHERE bm.manager_id = p_manager_id
    AND bm.status = 'active'
    AND b.status = 'active'
  ORDER BY bm.created_at ASC
  LIMIT 1;

  IF v_audit_business_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      business_id,
      actor_type,
      actor_id,
      action,
      entity_type,
      entity_id,
      metadata
    )
    VALUES (
      v_audit_business_id,
      'manager',
      p_manager_id,
      CASE
        WHEN p_succeeded THEN 'manager.pin.verified'
        WHEN v_locked_until IS NOT NULL THEN 'manager.pin.locked'
        ELSE 'manager.pin.failed'
      END,
      'manager',
      p_manager_id::text,
      jsonb_build_object(
        'failedAttempts', v_next_failed,
        'locked', v_locked_until IS NOT NULL
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'verified', p_succeeded,
    'failed_attempts', v_next_failed,
    'locked_until', v_locked_until,
    'remaining_attempts', v_remaining,
    'retry_after_seconds', v_retry_after
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Strict Ownership and Least-Privilege EXECUTE Grants
-- -----------------------------------------------------------------------------

ALTER FUNCTION public.slice1_get_manager_pin_status(uuid)
  OWNER TO postgres;
ALTER FUNCTION public.slice1_set_manager_pin_credential(uuid, text, text, text)
  OWNER TO postgres;
ALTER FUNCTION public.slice1_begin_manager_pin_verification(uuid, integer, integer)
  OWNER TO postgres;
ALTER FUNCTION public.slice1_complete_manager_pin_verification(uuid, boolean, integer, integer)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.slice1_get_manager_pin_status(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice1_set_manager_pin_credential(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice1_begin_manager_pin_verification(uuid, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice1_complete_manager_pin_verification(uuid, boolean, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice1_get_manager_pin_status(uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.slice1_set_manager_pin_credential(uuid, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.slice1_begin_manager_pin_verification(uuid, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.slice1_complete_manager_pin_verification(uuid, boolean, integer, integer)
  TO service_role;
