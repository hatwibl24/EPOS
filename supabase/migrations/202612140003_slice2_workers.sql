-- =============================================================================
-- Slice 2: Staff (cashiers + assistant managers) managed in the database
--
-- Managers create and edit staff; staff never sign up themselves. A worker
-- signs in on any device: shop + location -> pick own name -> 4-digit PIN.
-- Because the person is picked first, PINs do not need to be unique.
-- Builds on 202612130002_slice1_workers_and_registered_devices.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Safety: the slice 0C worker credential/session tables were never used.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM private.worker_pin_credentials)
     OR EXISTS (SELECT 1 FROM private.worker_sessions)
     OR EXISTS (SELECT 1 FROM public.workers) THEN
    RAISE EXCEPTION 'SLICE2_ABORT: worker tables already contain rows; refusing to restructure them.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. public.workers: one active name per branch (the picker shows names)
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS workers_branch_name_active_uidx
  ON public.workers (branch_id, lower(btrim(full_name)))
  WHERE status <> 'archived';

-- Writes go only through SECURITY DEFINER functions below.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.workers FROM service_role;

-- -----------------------------------------------------------------------------
-- 2. private.worker_pin_credentials: same shape as private.manager_pin_credentials
-- -----------------------------------------------------------------------------
DROP TABLE private.worker_pin_credentials;

CREATE TABLE private.worker_pin_credentials (
  worker_id uuid PRIMARY KEY REFERENCES public.workers(id) ON DELETE RESTRICT,
  pin_hash text NOT NULL
    CONSTRAINT worker_pin_hash_hex_chk CHECK (pin_hash ~ '^[a-f0-9]{128}$'),
  pin_salt text NOT NULL
    CONSTRAINT worker_pin_salt_hex_chk CHECK (pin_salt ~ '^[a-f0-9]{32}$'),
  hash_algorithm text NOT NULL
    CONSTRAINT worker_pin_algo_chk CHECK (hash_algorithm IN ('scrypt-v1', 'scrypt-pepper-v1')),
  failed_attempts integer NOT NULL DEFAULT 0
    CONSTRAINT worker_pin_failed_attempts_chk CHECK (failed_attempts BETWEEN 0 AND 1000),
  locked_until timestamptz,
  attempt_window_started_at timestamptz NOT NULL DEFAULT now(),
  attempt_window_count integer NOT NULL DEFAULT 0
    CONSTRAINT worker_pin_attempt_window_count_chk CHECK (attempt_window_count BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE private.worker_pin_credentials IS
  'Server-only hashed worker PINs, rate-limit counters and lockouts. Accessible only via SECURITY DEFINER RPCs.';

REVOKE ALL ON TABLE private.worker_pin_credentials
  FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.worker_pin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.worker_pin_credentials FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 3. private.worker_sessions: tighten token format, add device label
-- -----------------------------------------------------------------------------
ALTER TABLE private.worker_sessions
  DROP CONSTRAINT IF EXISTS worker_sessions_token_hash_chk;
ALTER TABLE private.worker_sessions
  ADD CONSTRAINT worker_sessions_token_hash_hex_chk CHECK (token_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE private.worker_sessions
  ADD COLUMN IF NOT EXISTS device_label text
    CONSTRAINT worker_sessions_device_label_chk
    CHECK (device_label IS NULL OR char_length(device_label) <= 120);
CREATE INDEX IF NOT EXISTS worker_sessions_worker_active_idx
  ON private.worker_sessions (worker_id)
  WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 4. Internal helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice2_assert_business_member(
  p_manager_id uuid,
  p_business_id uuid
)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF p_manager_id IS NULL OR p_business_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.business_memberships bm
    JOIN public.businesses b ON b.id = bm.business_id
    WHERE bm.manager_id = p_manager_id
      AND bm.business_id = p_business_id
      AND bm.status = 'active'
      AND b.status = 'active'
  ) THEN
    RAISE EXCEPTION 'SLICE2_FORBIDDEN: You do not manage this business.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.slice2_worker_json(p_worker public.workers)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_worker.id,
    'businessId', p_worker.business_id,
    'storeId', p_worker.store_id,
    'branchId', p_worker.branch_id,
    'fullName', p_worker.full_name,
    'role', p_worker.role,
    'status', p_worker.status,
    'contact', p_worker.contact,
    'createdAt', p_worker.created_at,
    'updatedAt', p_worker.updated_at
  );
$$;

CREATE OR REPLACE FUNCTION private.slice2_assert_pin_material(
  p_pin_hash text,
  p_pin_salt text,
  p_hash_algorithm text
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_pin_hash IS NULL OR p_pin_hash !~ '^[a-f0-9]{128}$'
     OR p_pin_salt IS NULL OR p_pin_salt !~ '^[a-f0-9]{32}$'
     OR p_hash_algorithm IS NULL OR p_hash_algorithm NOT IN ('scrypt-v1', 'scrypt-pepper-v1') THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid PIN credential material.'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Revoke all sessions of a worker (used on suspend/archive and PIN reset)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_revoke_worker_sessions_for_worker(p_worker_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_worker_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Worker id is required.'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE private.worker_sessions
  SET revoked_at = now()
  WHERE worker_id = p_worker_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object('revoked', v_count);
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Manager: create a worker (with PIN) in a branch
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_create_worker(
  p_manager_id uuid,
  p_branch_id uuid,
  p_full_name text,
  p_role text,
  p_contact text,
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
  v_branch record;
  v_name text := btrim(regexp_replace(COALESCE(p_full_name, ''), '\s+', ' ', 'g'));
  v_contact text := NULLIF(btrim(COALESCE(p_contact, '')), '');
  v_worker public.workers%ROWTYPE;
BEGIN
  IF p_manager_id IS NULL OR p_branch_id IS NULL
     OR char_length(v_name) NOT BETWEEN 1 AND 120
     OR p_role IS NULL OR p_role NOT IN ('cashier', 'assistant_manager')
     OR (v_contact IS NOT NULL AND char_length(v_contact) > 160) THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid staff details.'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM private.slice2_assert_pin_material(p_pin_hash, p_pin_salt, p_hash_algorithm);

  SELECT b.id, b.store_id, b.business_id INTO v_branch
  FROM public.branches b
  JOIN public.stores s ON s.id = b.store_id
  WHERE b.id = p_branch_id AND b.status = 'active' AND s.status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Branch not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM private.slice2_assert_business_member(p_manager_id, v_branch.business_id);

  BEGIN
    INSERT INTO public.workers (business_id, store_id, branch_id, full_name, role, contact, created_by_manager_id)
    VALUES (v_branch.business_id, v_branch.store_id, v_branch.id, v_name, p_role, v_contact, p_manager_id)
    RETURNING * INTO v_worker;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'SLICE2_CONFLICT: A staff member with this name already works at this branch.'
      USING ERRCODE = 'unique_violation';
  END;

  INSERT INTO private.worker_pin_credentials (worker_id, pin_hash, pin_salt, hash_algorithm)
  VALUES (v_worker.id, p_pin_hash, p_pin_salt, p_hash_algorithm);

  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_worker.business_id, v_worker.store_id, v_worker.branch_id, 'manager', p_manager_id,
          'worker.created', 'worker', v_worker.id::text, jsonb_build_object('role', v_worker.role));

  RETURN private.slice2_worker_json(v_worker);
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Manager: update a worker. NULL = leave unchanged; contact '' clears it.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_update_worker(
  p_manager_id uuid,
  p_worker_id uuid,
  p_full_name text,
  p_role text,
  p_status text,
  p_contact text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old public.workers%ROWTYPE;
  v_new public.workers%ROWTYPE;
  v_name text := CASE WHEN p_full_name IS NULL THEN NULL
                      ELSE btrim(regexp_replace(p_full_name, '\s+', ' ', 'g')) END;
  v_changed text[] := ARRAY[]::text[];
BEGIN
  IF p_manager_id IS NULL OR p_worker_id IS NULL
     OR (v_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 1 AND 120)
     OR (p_role IS NOT NULL AND p_role NOT IN ('cashier', 'assistant_manager'))
     OR (p_status IS NOT NULL AND p_status NOT IN ('active', 'suspended', 'archived'))
     OR (p_contact IS NOT NULL AND char_length(btrim(p_contact)) > 160) THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid staff details.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT w.* INTO v_old FROM public.workers w WHERE w.id = p_worker_id FOR UPDATE;
  IF NOT FOUND OR v_old.status = 'archived' THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Staff member not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM private.slice2_assert_business_member(p_manager_id, v_old.business_id);

  BEGIN
    UPDATE public.workers
    SET
      full_name = COALESCE(v_name, full_name),
      role = COALESCE(p_role, role),
      status = COALESCE(p_status, status),
      contact = CASE WHEN p_contact IS NULL THEN contact ELSE NULLIF(btrim(p_contact), '') END
    WHERE id = p_worker_id
    RETURNING * INTO v_new;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'SLICE2_CONFLICT: A staff member with this name already works at this branch.'
      USING ERRCODE = 'unique_violation';
  END;

  IF v_new.full_name IS DISTINCT FROM v_old.full_name THEN v_changed := v_changed || 'fullName'; END IF;
  IF v_new.role IS DISTINCT FROM v_old.role THEN v_changed := v_changed || 'role'; END IF;
  IF v_new.status IS DISTINCT FROM v_old.status THEN v_changed := v_changed || 'status'; END IF;
  IF v_new.contact IS DISTINCT FROM v_old.contact THEN v_changed := v_changed || 'contact'; END IF;

  IF v_new.status IN ('suspended', 'archived') AND v_old.status = 'active' THEN
    UPDATE private.worker_sessions SET revoked_at = now()
    WHERE worker_id = p_worker_id AND revoked_at IS NULL;
  END IF;

  IF array_length(v_changed, 1) IS NOT NULL THEN
    INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
    VALUES (v_new.business_id, v_new.store_id, v_new.branch_id, 'manager', p_manager_id,
            'worker.updated', 'worker', v_new.id::text,
            jsonb_build_object('changed', to_jsonb(v_changed), 'status', v_new.status));
  END IF;

  RETURN private.slice2_worker_json(v_new);
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Manager: set / reset a worker PIN (clears lockout, signs the worker out)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_set_worker_pin(
  p_manager_id uuid,
  p_worker_id uuid,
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
  v_worker public.workers%ROWTYPE;
BEGIN
  IF p_manager_id IS NULL OR p_worker_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Manager id and worker id are required.'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM private.slice2_assert_pin_material(p_pin_hash, p_pin_salt, p_hash_algorithm);

  SELECT w.* INTO v_worker FROM public.workers w WHERE w.id = p_worker_id;
  IF NOT FOUND OR v_worker.status = 'archived' THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Staff member not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM private.slice2_assert_business_member(p_manager_id, v_worker.business_id);

  INSERT INTO private.worker_pin_credentials (worker_id, pin_hash, pin_salt, hash_algorithm)
  VALUES (p_worker_id, p_pin_hash, p_pin_salt, p_hash_algorithm)
  ON CONFLICT (worker_id) DO UPDATE
  SET pin_hash = EXCLUDED.pin_hash,
      pin_salt = EXCLUDED.pin_salt,
      hash_algorithm = EXCLUDED.hash_algorithm,
      failed_attempts = 0,
      locked_until = NULL,
      attempt_window_started_at = now(),
      attempt_window_count = 0,
      updated_at = now();

  UPDATE private.worker_sessions SET revoked_at = now()
  WHERE worker_id = p_worker_id AND revoked_at IS NULL;

  INSERT INTO public.audit_logs (business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_worker.business_id, v_worker.store_id, v_worker.branch_id, 'manager', p_manager_id,
          'worker.pin_reset', 'worker', v_worker.id::text, '{}'::jsonb);

  RETURN jsonb_build_object('updated', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. Manager: list a store's staff (all branches), never hashes
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_list_workers(
  p_manager_id uuid,
  p_store_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_business_id uuid;
BEGIN
  IF p_manager_id IS NULL OR p_store_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Manager id and store id are required.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s.business_id INTO v_business_id FROM public.stores s WHERE s.id = p_store_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Store not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM private.slice2_assert_business_member(p_manager_id, v_business_id);

  RETURN COALESCE((
    SELECT jsonb_agg(
             private.slice2_worker_json(w)
             || jsonb_build_object(
                  'pinConfigured', c.worker_id IS NOT NULL,
                  'lockedUntil', CASE WHEN c.locked_until > now() THEN c.locked_until END
                )
             ORDER BY w.branch_id, lower(w.full_name))
    FROM public.workers w
    LEFT JOIN private.worker_pin_credentials c ON c.worker_id = w.id
    WHERE w.store_id = p_store_id AND w.status <> 'archived'
  ), '[]'::jsonb);
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. Ownership and grants
-- -----------------------------------------------------------------------------
ALTER FUNCTION private.slice2_assert_business_member(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION private.slice2_worker_json(public.workers) OWNER TO postgres;
ALTER FUNCTION private.slice2_assert_pin_material(text, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_revoke_worker_sessions_for_worker(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_create_worker(uuid, uuid, text, text, text, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_set_worker_pin(uuid, uuid, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_list_workers(uuid, uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.slice2_assert_business_member(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.slice2_worker_json(public.workers) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.slice2_assert_pin_material(text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_revoke_worker_sessions_for_worker(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_create_worker(uuid, uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_set_worker_pin(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_list_workers(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice2_revoke_worker_sessions_for_worker(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_create_worker(uuid, uuid, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_set_worker_pin(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_list_workers(uuid, uuid) TO service_role;
