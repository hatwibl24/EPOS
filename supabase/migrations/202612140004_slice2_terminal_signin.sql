-- =============================================================================
-- Slice 2: Worker sign-in on any device (no manager signed in)
--
-- Flow: shop name + location (+ manager name if ambiguous) -> staff list ->
-- pick own name -> 4-digit PIN (scrypt verified in Node) -> worker session.
-- Called only by the Node server (service_role); the server also rate-limits
-- every public call with public.slice2_hit_rate_limit.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice2_norm(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT lower(btrim(regexp_replace(COALESCE(p_value, ''), '\s+', ' ', 'g')));
$$;

CREATE OR REPLACE FUNCTION private.slice2_worker_session_json(p_session_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'valid', true,
    'sessionId', ws.id,
    'expiresAt', ws.expires_at,
    'businessId', ws.business_id,
    'worker', jsonb_build_object('id', w.id, 'fullName', w.full_name, 'role', w.role),
    'branch', jsonb_build_object('id', b.id, 'name', b.name, 'location', b.location),
    'store', jsonb_build_object(
      'id', s.id,
      'storeName', s.store_name,
      'currency', s.currency,
      'inactivityLockMinutes', s.inactivity_lock_minutes
    )
  )
  FROM private.worker_sessions ws
  JOIN public.workers w ON w.id = ws.worker_id
  JOIN public.branches b ON b.id = ws.branch_id
  JOIN public.stores s ON s.id = ws.store_id
  WHERE ws.id = p_session_id;
$$;

-- -----------------------------------------------------------------------------
-- 2. Find the branch a worker typed (shop name + location [+ manager name])
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_find_terminal_branch(
  p_shop_name text,
  p_location text,
  p_manager_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_shop text := private.slice2_norm(p_shop_name);
  v_location text := private.slice2_norm(p_location);
  v_manager text := NULLIF(private.slice2_norm(p_manager_name), '');
  v_candidates jsonb;
  v_count integer;
  v_match jsonb;
BEGIN
  IF char_length(v_shop) NOT BETWEEN 1 AND 120
     OR char_length(v_location) NOT BETWEEN 1 AND 200
     OR (v_manager IS NOT NULL AND char_length(v_manager) > 120) THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Enter the shop name and location.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'branchId', b.id,
           'branchName', b.name,
           'location', b.location,
           'storeId', s.id,
           'storeName', s.store_name,
           'managerKey', private.slice2_norm(m.display_name)
         )), '[]'::jsonb)
  INTO v_candidates
  FROM public.branches b
  JOIN public.stores s ON s.id = b.store_id
  JOIN public.businesses bz ON bz.id = s.business_id
  JOIN public.managers m ON m.id = s.owner_manager_id
  WHERE b.status = 'active'
    AND s.status = 'active'
    AND bz.status = 'active'
    AND (private.slice2_norm(b.name) = v_shop OR private.slice2_norm(s.store_name) = v_shop)
    AND private.slice2_norm(b.location) = v_location;

  v_count := jsonb_array_length(v_candidates);

  IF v_count = 0 THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF v_count > 1 THEN
    IF v_manager IS NULL THEN
      RETURN jsonb_build_object('status', 'needs_manager_name');
    END IF;
    SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_candidates
    FROM jsonb_array_elements(v_candidates) x
    WHERE x->>'managerKey' = v_manager;
    v_count := jsonb_array_length(v_candidates);
    IF v_count = 0 THEN
      RETURN jsonb_build_object('status', 'not_found');
    ELSIF v_count > 1 THEN
      RETURN jsonb_build_object('status', 'ambiguous');
    END IF;
  END IF;

  v_match := (v_candidates->0) - 'managerKey';
  RETURN jsonb_build_object('status', 'found', 'branch', v_match);
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Staff list for the picker (names and roles only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_list_terminal_staff(p_branch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_branch_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.branches b
    JOIN public.stores s ON s.id = b.store_id
    WHERE b.id = p_branch_id AND b.status = 'active' AND s.status = 'active'
  ) THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Shop not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'workerId', w.id,
             'fullName', w.full_name,
             'role', w.role,
             'status', w.status
           ) ORDER BY (w.status = 'active') DESC, lower(w.full_name))
    FROM public.workers w
    WHERE w.branch_id = p_branch_id AND w.status IN ('active', 'suspended')
  ), '[]'::jsonb);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Begin PIN verification (same contract as slice1 manager PIN)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_begin_worker_pin_verification(
  p_worker_id uuid,
  p_branch_id uuid,
  p_rate_limit_max integer DEFAULT 8,
  p_rate_limit_window_seconds integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker public.workers%ROWTYPE;
  v_cred private.worker_pin_credentials%ROWTYPE;
  v_now timestamptz := now();
  v_retry_seconds integer;
  v_window_expires_at timestamptz;
  v_next_window_started timestamptz;
  v_next_window_count integer;
BEGIN
  IF p_worker_id IS NULL OR p_branch_id IS NULL
     OR p_rate_limit_max IS NULL OR p_rate_limit_max NOT BETWEEN 1 AND 100
     OR p_rate_limit_window_seconds IS NULL OR p_rate_limit_window_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid PIN verification parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT w.* INTO v_worker FROM public.workers w
  WHERE w.id = p_worker_id AND w.branch_id = p_branch_id;

  IF NOT FOUND OR v_worker.status = 'archived' THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Staff member not found.'
      USING ERRCODE = 'no_data_found';
  END IF;
  IF v_worker.status = 'suspended' THEN
    RAISE EXCEPTION 'SLICE2_FORBIDDEN: Account suspended. Contact your manager.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('worker_pin'),
    pg_catalog.hashtext(p_worker_id::text)
  );

  SELECT c.* INTO v_cred FROM private.worker_pin_credentials c WHERE c.worker_id = p_worker_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_PIN_NOT_CONFIGURED: No PIN is set for this staff member. Ask your manager.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_cred.locked_until IS NOT NULL AND v_cred.locked_until > v_now THEN
    v_retry_seconds := GREATEST(1, ceil(extract(epoch FROM (v_cred.locked_until - v_now)))::integer);
    RAISE EXCEPTION 'SLICE2_PIN_LOCKED_OUT:RETRY_AFTER=%:Too many incorrect PIN attempts. Try again later.', v_retry_seconds
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_window_expires_at := v_cred.attempt_window_started_at + make_interval(secs => p_rate_limit_window_seconds);

  IF v_window_expires_at <= v_now THEN
    v_next_window_started := v_now;
    v_next_window_count := 1;
  ELSIF v_cred.attempt_window_count >= p_rate_limit_max THEN
    v_retry_seconds := GREATEST(1, ceil(extract(epoch FROM (v_window_expires_at - v_now)))::integer);
    RAISE EXCEPTION 'SLICE2_PIN_RATE_LIMITED:RETRY_AFTER=%:Too many PIN attempts. Wait before trying again.', v_retry_seconds
      USING ERRCODE = 'insufficient_privilege';
  ELSE
    v_next_window_started := v_cred.attempt_window_started_at;
    v_next_window_count := v_cred.attempt_window_count + 1;
  END IF;

  UPDATE private.worker_pin_credentials
  SET attempt_window_started_at = v_next_window_started,
      attempt_window_count = v_next_window_count,
      updated_at = v_now
  WHERE worker_id = p_worker_id;

  RETURN jsonb_build_object(
    'pin_hash', v_cred.pin_hash,
    'pin_salt', v_cred.pin_salt,
    'hash_algorithm', v_cred.hash_algorithm,
    'failed_attempts', v_cred.failed_attempts
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Complete PIN verification (failed attempts / lockout)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_complete_worker_pin_verification(
  p_worker_id uuid,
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
  v_worker public.workers%ROWTYPE;
  v_cred private.worker_pin_credentials%ROWTYPE;
  v_now timestamptz := now();
  v_next_failed integer;
  v_locked_until timestamptz := NULL;
  v_remaining integer;
  v_retry_after integer := 0;
BEGIN
  IF p_worker_id IS NULL OR p_succeeded IS NULL
     OR p_max_failed_attempts IS NULL OR p_max_failed_attempts NOT BETWEEN 1 AND 100
     OR p_lockout_seconds IS NULL OR p_lockout_seconds NOT BETWEEN 10 AND 86400 THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid PIN completion parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('worker_pin'),
    pg_catalog.hashtext(p_worker_id::text)
  );

  SELECT c.* INTO v_cred FROM private.worker_pin_credentials c WHERE c.worker_id = p_worker_id;
  SELECT w.* INTO v_worker FROM public.workers w WHERE w.id = p_worker_id;
  IF v_cred.worker_id IS NULL OR v_worker.id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_PIN_NOT_CONFIGURED: No PIN is set for this staff member.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_succeeded THEN
    UPDATE private.worker_pin_credentials
    SET failed_attempts = 0, locked_until = NULL, updated_at = v_now
    WHERE worker_id = p_worker_id;
    v_next_failed := 0;
    v_remaining := p_max_failed_attempts;
  ELSE
    v_next_failed := v_cred.failed_attempts + 1;
    IF v_next_failed >= p_max_failed_attempts THEN
      v_locked_until := v_now + make_interval(secs => p_lockout_seconds);
      v_retry_after := p_lockout_seconds;
      v_remaining := 0;
      v_next_failed := 0;  -- counter restarts after the lockout ends
    ELSE
      v_remaining := GREATEST(0, p_max_failed_attempts - v_next_failed);
    END IF;

    UPDATE private.worker_pin_credentials
    SET failed_attempts = v_next_failed, locked_until = v_locked_until, updated_at = v_now
    WHERE worker_id = p_worker_id;

    IF v_locked_until IS NOT NULL THEN
      INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
      VALUES (v_worker.business_id, v_worker.store_id, v_worker.branch_id,
              CASE WHEN v_worker.role = 'assistant_manager' THEN 'assistant_manager' ELSE 'cashier' END,
              v_worker.id, 'worker.pin_locked', 'worker', v_worker.id::text,
              jsonb_build_object('lockoutSeconds', p_lockout_seconds));
    END IF;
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
-- 6. Worker sessions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_create_worker_session(
  p_worker_id uuid,
  p_token_hash text,
  p_device_label text,
  p_ttl_seconds integer DEFAULT 1209600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker public.workers%ROWTYPE;
  v_label text := NULLIF(btrim(COALESCE(p_device_label, '')), '');
  v_session_id uuid;
BEGIN
  IF p_worker_id IS NULL
     OR p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR (v_label IS NOT NULL AND char_length(v_label) > 120)
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 3600 AND 2592000 THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid session parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT w.* INTO v_worker FROM public.workers w WHERE w.id = p_worker_id;
  IF NOT FOUND OR v_worker.status <> 'active' THEN
    RAISE EXCEPTION 'SLICE2_FORBIDDEN: This staff account cannot sign in.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO private.worker_sessions (business_id, store_id, branch_id, worker_id, role, token_hash, device_label, expires_at)
  VALUES (v_worker.business_id, v_worker.store_id, v_worker.branch_id, v_worker.id, v_worker.role,
          p_token_hash, v_label, now() + make_interval(secs => p_ttl_seconds))
  RETURNING id INTO v_session_id;

  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_worker.business_id, v_worker.store_id, v_worker.branch_id,
          CASE WHEN v_worker.role = 'assistant_manager' THEN 'assistant_manager' ELSE 'cashier' END,
          v_worker.id, 'worker.signed_in', 'worker_session', v_session_id::text,
          jsonb_build_object('device', v_label));

  RETURN private.slice2_worker_session_json(v_session_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.slice2_get_worker_session(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session private.worker_sessions%ROWTYPE;
  v_status text;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;

  SELECT ws.* INTO v_session FROM private.worker_sessions ws WHERE ws.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;
  IF v_session.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'revoked');
  END IF;
  IF v_session.expires_at <= now() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;

  SELECT w.status INTO v_status FROM public.workers w WHERE w.id = v_session.worker_id;
  IF v_status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'suspended');
  END IF;

  IF v_session.last_activity_at < now() - interval '1 minute' THEN
    UPDATE private.worker_sessions SET last_activity_at = now() WHERE id = v_session.id;
  END IF;

  RETURN private.slice2_worker_session_json(v_session.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.slice2_revoke_worker_session(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session private.worker_sessions%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('revoked', false);
  END IF;

  UPDATE private.worker_sessions
  SET revoked_at = now()
  WHERE token_hash = p_token_hash AND revoked_at IS NULL
  RETURNING * INTO v_session;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('revoked', false);
  END IF;

  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_session.business_id, v_session.store_id, v_session.branch_id,
          CASE WHEN v_session.role = 'assistant_manager' THEN 'assistant_manager' ELSE 'cashier' END,
          v_session.worker_id, 'worker.signed_out', 'worker_session', v_session.id::text, '{}'::jsonb);

  RETURN jsonb_build_object('revoked', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Ownership and grants (service_role only)
-- -----------------------------------------------------------------------------
ALTER FUNCTION private.slice2_norm(text) OWNER TO postgres;
ALTER FUNCTION private.slice2_worker_session_json(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_find_terminal_branch(text, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_list_terminal_staff(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_begin_worker_pin_verification(uuid, uuid, integer, integer) OWNER TO postgres;
ALTER FUNCTION public.slice2_complete_worker_pin_verification(uuid, boolean, integer, integer) OWNER TO postgres;
ALTER FUNCTION public.slice2_create_worker_session(uuid, text, text, integer) OWNER TO postgres;
ALTER FUNCTION public.slice2_get_worker_session(text) OWNER TO postgres;
ALTER FUNCTION public.slice2_revoke_worker_session(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.slice2_norm(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.slice2_worker_session_json(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_find_terminal_branch(text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_list_terminal_staff(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_begin_worker_pin_verification(uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_complete_worker_pin_verification(uuid, boolean, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_create_worker_session(uuid, text, text, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_get_worker_session(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_revoke_worker_session(text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice2_find_terminal_branch(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_list_terminal_staff(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_begin_worker_pin_verification(uuid, uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_complete_worker_pin_verification(uuid, boolean, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_create_worker_session(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_get_worker_session(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_revoke_worker_session(text) TO service_role;
