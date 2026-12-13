-- =============================================================================
-- Slice 2: Manager trusted devices + confirmed email sync
--
-- A manager signs in with email + password. On a device never seen before the
-- app emails a 6-digit code (sent and checked by Supabase Auth). Once the code
-- is correct the server creates a random device token, keeps it on the device,
-- and stores only its SHA-256 hash here. Manager API calls from devices that
-- are not trusted are refused by the server.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.manager_trusted_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  device_token_hash text NOT NULL UNIQUE
    CONSTRAINT manager_trusted_devices_hash_chk
    CHECK (device_token_hash ~ '^[a-f0-9]{64}$'),
  device_label text
    CONSTRAINT manager_trusted_devices_label_chk
    CHECK (device_label IS NULL OR char_length(device_label) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS manager_trusted_devices_active_idx
  ON private.manager_trusted_devices (manager_id)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE private.manager_trusted_devices IS
  'Server-only list of devices a manager approved with an emailed 6-digit code. Stores only SHA-256 hashes of device tokens.';

REVOKE ALL ON TABLE private.manager_trusted_devices
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE private.manager_trusted_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.manager_trusted_devices FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 2. Internal helper: the manager's oldest active business (for audit rows)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice2_audit_business_for_manager(p_manager_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT bm.business_id
  FROM public.business_memberships bm
  JOIN public.businesses b ON b.id = bm.business_id
  WHERE bm.manager_id = p_manager_id
    AND bm.status = 'active'
    AND b.status = 'active'
  ORDER BY bm.created_at ASC
  LIMIT 1;
$$;

ALTER FUNCTION private.slice2_audit_business_for_manager(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice2_audit_business_for_manager(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Trust a device (after the emailed code was verified by the server)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_trust_manager_device(
  p_manager_id uuid,
  p_device_token_hash text,
  p_device_label text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_created timestamptz;
  v_business uuid;
  v_label text := NULLIF(btrim(COALESCE(p_device_label, '')), '');
BEGIN
  IF p_manager_id IS NULL
     OR p_device_token_hash IS NULL
     OR p_device_token_hash !~ '^[a-f0-9]{64}$'
     OR (v_label IS NOT NULL AND char_length(v_label) > 120) THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid device trust parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.managers m WHERE m.id = p_manager_id) THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Manager profile not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('manager_device'),
    pg_catalog.hashtext(p_manager_id::text)
  );

  INSERT INTO private.manager_trusted_devices (manager_id, device_token_hash, device_label)
  VALUES (p_manager_id, p_device_token_hash, v_label)
  RETURNING id, created_at INTO v_id, v_created;

  -- Keep at most 20 active devices per manager: revoke the least recently used.
  UPDATE private.manager_trusted_devices d
  SET revoked_at = now()
  WHERE d.id IN (
    SELECT x.id
    FROM private.manager_trusted_devices x
    WHERE x.manager_id = p_manager_id AND x.revoked_at IS NULL
    ORDER BY x.last_seen_at DESC, x.created_at DESC
    OFFSET 20
  );

  v_business := private.slice2_audit_business_for_manager(p_manager_id);
  IF v_business IS NOT NULL THEN
    INSERT INTO public.audit_logs (business_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
    VALUES (v_business, 'manager', p_manager_id, 'manager.device_trusted', 'manager_device', v_id::text,
            jsonb_build_object('label', v_label));
  END IF;

  RETURN jsonb_build_object('deviceId', v_id, 'createdAt', v_created);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Is this device trusted? (touches last_seen_at at most once a minute)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_check_manager_device(
  p_manager_id uuid,
  p_device_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row private.manager_trusted_devices%ROWTYPE;
BEGIN
  IF p_manager_id IS NULL
     OR p_device_token_hash IS NULL
     OR p_device_token_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('trusted', false);
  END IF;

  SELECT d.* INTO v_row
  FROM private.manager_trusted_devices d
  WHERE d.manager_id = p_manager_id
    AND d.device_token_hash = p_device_token_hash
    AND d.revoked_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('trusted', false);
  END IF;

  IF v_row.last_seen_at < now() - interval '1 minute' THEN
    UPDATE private.manager_trusted_devices SET last_seen_at = now() WHERE id = v_row.id;
  END IF;

  RETURN jsonb_build_object('trusted', true, 'deviceId', v_row.id);
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. List / revoke devices (Settings → Devices)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_list_manager_devices(p_manager_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_manager_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Manager id is required.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'deviceId', d.id,
             'label', d.device_label,
             'createdAt', d.created_at,
             'lastSeenAt', d.last_seen_at
           ) ORDER BY d.last_seen_at DESC)
    FROM private.manager_trusted_devices d
    WHERE d.manager_id = p_manager_id AND d.revoked_at IS NULL
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.slice2_revoke_manager_device(
  p_manager_id uuid,
  p_device_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_business uuid;
BEGIN
  IF p_manager_id IS NULL OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Manager id and device id are required.'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE private.manager_trusted_devices
  SET revoked_at = now()
  WHERE id = p_device_id AND manager_id = p_manager_id AND revoked_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Device not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  v_business := private.slice2_audit_business_for_manager(p_manager_id);
  IF v_business IS NOT NULL THEN
    INSERT INTO public.audit_logs (business_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
    VALUES (v_business, 'manager', p_manager_id, 'manager.device_revoked', 'manager_device', p_device_id::text, '{}'::jsonb);
  END IF;

  RETURN jsonb_build_object('revoked', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Email change sync. The manager email column is immutable (guard trigger);
--    the only allowed change copies the address Supabase Auth has confirmed.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.guard_manager_profile()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.display_name := btrim(NEW.display_name);
  IF NEW.phone IS NOT NULL THEN
    NEW.phone := btrim(NEW.phone);
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.email := lower(btrim(NEW.email));
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     AND COALESCE(current_setting('pos.allow_confirmed_email_sync', true), '') = 'on' THEN
    NEW.email := lower(btrim(NEW.email));
    IF NOT EXISTS (
      SELECT 1 FROM auth.users u
      WHERE u.id = NEW.id
        AND lower(btrim(u.email)) = NEW.email
        AND u.email_confirmed_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Manager email can only change to the address confirmed in Supabase Auth.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Immutable manager profile fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.auth_provider IS DISTINCT FROM OLD.auth_provider
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable manager profile fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.slice2_sync_manager_email(p_manager_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth_email text;
  v_old_email text;
  v_business uuid;
BEGIN
  IF p_manager_id IS NULL THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Manager id is required.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT lower(btrim(u.email)) INTO v_auth_email
  FROM auth.users u
  WHERE u.id = p_manager_id
    AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL;

  SELECT m.email INTO v_old_email FROM public.managers m WHERE m.id = p_manager_id;

  IF v_auth_email IS NULL OR v_old_email IS NULL THEN
    RAISE EXCEPTION 'SLICE2_NOT_FOUND: Manager account not found.'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_auth_email = v_old_email THEN
    RETURN jsonb_build_object('email', v_old_email, 'changed', false);
  END IF;

  PERFORM set_config('pos.allow_confirmed_email_sync', 'on', true);
  UPDATE public.managers SET email = v_auth_email WHERE id = p_manager_id;
  PERFORM set_config('pos.allow_confirmed_email_sync', 'off', true);

  v_business := private.slice2_audit_business_for_manager(p_manager_id);
  IF v_business IS NOT NULL THEN
    INSERT INTO public.audit_logs (business_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
    VALUES (v_business, 'manager', p_manager_id, 'manager.email_changed', 'manager', p_manager_id::text,
            jsonb_build_object(
              'previousDomain', split_part(v_old_email, '@', 2),
              'newDomain', split_part(v_auth_email, '@', 2)
            ));
  END IF;

  RETURN jsonb_build_object('email', v_auth_email, 'changed', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Ownership and grants (service_role only)
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.slice2_trust_manager_device(uuid, text, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_check_manager_device(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.slice2_list_manager_devices(uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_revoke_manager_device(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.slice2_sync_manager_email(uuid) OWNER TO postgres;
ALTER FUNCTION private.guard_manager_profile() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.slice2_trust_manager_device(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_check_manager_device(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_list_manager_devices(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_revoke_manager_device(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_sync_manager_email(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_manager_profile() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice2_trust_manager_device(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_check_manager_device(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_list_manager_devices(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_revoke_manager_device(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_sync_manager_email(uuid) TO service_role;
