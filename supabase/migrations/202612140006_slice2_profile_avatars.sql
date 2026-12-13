-- =============================================================================
-- Slice 2: Profile icons (avatars)
--
-- Managers pick one of 3 icons at sign-up (m1..m3). Workers pick one of 5 at
-- their first sign-in (w1..w5); when a store has more than 5 workers, extra
-- generated icons are offered (g:<number>). No two active workers in the same
-- store share an icon.
-- =============================================================================

ALTER TABLE public.managers
  ADD COLUMN IF NOT EXISTS avatar_key text
    CONSTRAINT managers_avatar_key_chk CHECK (avatar_key IS NULL OR avatar_key ~ '^(m[1-3]|w[1-5]|g:[0-9]{1,6})$');

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS avatar_key text
    CONSTRAINT workers_avatar_key_chk CHECK (avatar_key IS NULL OR avatar_key ~ '^(w[1-5]|g:[0-9]{1,6})$');

CREATE UNIQUE INDEX IF NOT EXISTS workers_store_avatar_active_uidx
  ON public.workers (store_id, avatar_key)
  WHERE avatar_key IS NOT NULL AND status <> 'archived';

-- worker JSON now includes the icon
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
    'avatarKey', p_worker.avatar_key,
    'createdAt', p_worker.created_at,
    'updatedAt', p_worker.updated_at
  );
$$;

-- staff list for the sign-in picker now includes the icon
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
             'status', w.status,
             'avatarKey', w.avatar_key
           ) ORDER BY (w.status = 'active') DESC, lower(w.full_name))
    FROM public.workers w
    WHERE w.branch_id = p_branch_id AND w.status IN ('active', 'suspended')
  ), '[]'::jsonb);
END;
$$;

-- worker session JSON now includes the icon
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
    'worker', jsonb_build_object('id', w.id, 'fullName', w.full_name, 'role', w.role, 'avatarKey', w.avatar_key),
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

-- Icons already used by active workers of a store
CREATE OR REPLACE FUNCTION public.slice2_taken_worker_avatars(p_store_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(w.avatar_key), '[]'::jsonb)
  FROM public.workers w
  WHERE w.store_id = p_store_id AND w.avatar_key IS NOT NULL AND w.status <> 'archived';
$$;

-- A signed-in worker chooses their icon (session token checked by the server first)
CREATE OR REPLACE FUNCTION public.slice2_set_worker_avatar(p_worker_id uuid, p_avatar_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker public.workers%ROWTYPE;
BEGIN
  IF p_worker_id IS NULL OR p_avatar_key IS NULL OR p_avatar_key !~ '^(w[1-5]|g:[0-9]{1,6})$' THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Pick one of the icons.'
      USING ERRCODE = 'check_violation';
  END IF;
  BEGIN
    UPDATE public.workers SET avatar_key = p_avatar_key
    WHERE id = p_worker_id AND status = 'active'
    RETURNING * INTO v_worker;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'SLICE2_CONFLICT: Someone in your store already has that icon. Pick another.'
      USING ERRCODE = 'unique_violation';
  END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Staff member not found.'
      USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object('avatarKey', v_worker.avatar_key);
END;
$$;

-- A manager chooses their icon
CREATE OR REPLACE FUNCTION public.slice2_set_manager_avatar(p_manager_id uuid, p_avatar_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_manager_id IS NULL OR p_avatar_key IS NULL OR p_avatar_key !~ '^(m[1-3]|w[1-5]|g:[0-9]{1,6})$' THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Pick one of the icons.'
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.managers SET avatar_key = p_avatar_key WHERE id = p_manager_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Manager profile not found.'
      USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object('avatarKey', p_avatar_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.slice2_get_manager_avatar(p_manager_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('avatarKey', m.avatar_key)
  FROM public.managers m WHERE m.id = p_manager_id;
$$;

ALTER FUNCTION private.slice2_worker_json(public.workers) OWNER TO postgres;
ALTER FUNCTION public.slice2_list_terminal_staff(uuid) OWNER TO postgres;
ALTER FUNCTION private.slice2_worker_session_json(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_taken_worker_avatars(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_set_worker_avatar(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_set_manager_avatar(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_get_manager_avatar(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.slice2_worker_json(public.workers) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.slice2_worker_session_json(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_list_terminal_staff(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_taken_worker_avatars(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_set_worker_avatar(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_set_manager_avatar(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_get_manager_avatar(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice2_list_terminal_staff(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_taken_worker_avatars(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_set_worker_avatar(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_set_manager_avatar(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_get_manager_avatar(uuid) TO service_role;
