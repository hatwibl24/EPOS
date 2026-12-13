-- =============================================================================
-- Slice 2 fix: slice2_update_worker built its "changed fields" list with
-- text[] || 'literal', which PostgreSQL parses as an array literal and fails
-- at runtime. Found by supabase/verification/slice2_verification.sql.
-- Same function, using array_append.
-- =============================================================================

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

  IF v_new.full_name IS DISTINCT FROM v_old.full_name THEN v_changed := array_append(v_changed, 'fullName'::text); END IF;
  IF v_new.role IS DISTINCT FROM v_old.role THEN v_changed := array_append(v_changed, 'role'::text); END IF;
  IF v_new.status IS DISTINCT FROM v_old.status THEN v_changed := array_append(v_changed, 'status'::text); END IF;
  IF v_new.contact IS DISTINCT FROM v_old.contact THEN v_changed := array_append(v_changed, 'contact'::text); END IF;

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

ALTER FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.slice2_update_worker(uuid, uuid, text, text, text, text) TO service_role;
