-- =============================================================================
-- Stage 4 – Slice 1: Atomic Idempotency & Tenant-Authorized Creation RPCs
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
-- Prerequisite:
--   - 202612110001_slice0c_foundation_schema.sql (UNCHANGED)
--   - 202612110002_slice0c_rls_and_grants.sql (UNCHANGED)
--
-- Purpose:
--   Eliminates the split entity-insert / audit-log durability gap for:
--     - POST /api/manager/businesses
--     - POST /api/manager/businesses/[businessId]/stores (with optional primary branch)
--     - POST /api/manager/businesses/[businessId]/stores/[storeId]/branches
--   and supports atomic per-step entity + audit/idempotency persistence for
--   resumable initial onboarding.
--
-- Security guarantees:
--   1. `private.manager_idempotency_records` has ENABLE + FORCE ROW LEVEL
--      SECURITY, zero RLS policies, and ZERO grants to PUBLIC, anon,
--      authenticated, or service_role.
--   2. Each RPC runs as `SECURITY DEFINER`, owned by `postgres`, with pinned
--      `SET search_path = ''`.
--   3. EXECUTE on all three RPCs is revoked from PUBLIC, anon, and
--      authenticated, and granted exclusively to `service_role`.
--   4. Every RPC verifies confirmed email (`auth.users.email_confirmed_at IS NOT NULL`),
--      active `public.business_memberships` (`owner` role where scoped), active
--      parent business/store lifecycle, and acquires a transaction-scoped
--      advisory lock so concurrent identical requests across multiple server
--      instances serialize cleanly and never create duplicates.
--   5. Entity insertion, immutable `public.audit_logs` insertion, and
--      `private.manager_idempotency_records` insertion happen in a single
--      PostgreSQL transaction—if any step fails, the entire transaction rolls
--      back with zero orphaned entities.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Server-Only Manager Idempotency Table (in `private` schema)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.manager_idempotency_records (
  manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  operation text NOT NULL
    CONSTRAINT manager_idempotency_operation_chk CHECK (char_length(btrim(operation)) BETWEEN 1 AND 120),
  request_key_hash text NOT NULL
    CONSTRAINT manager_idempotency_key_hash_chk CHECK (request_key_hash ~ '^[a-f0-9]{64}$'),
  payload_hash text NOT NULL
    CONSTRAINT manager_idempotency_payload_hash_chk CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  entity_type text NOT NULL
    CONSTRAINT manager_idempotency_entity_type_chk CHECK (entity_type IN ('business', 'store', 'branch')),
  entity_id uuid NOT NULL,
  audit_log_id uuid NOT NULL REFERENCES public.audit_logs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (manager_id, operation, request_key_hash)
);

COMMENT ON TABLE private.manager_idempotency_records IS
  'Server-only durable idempotency ledger written atomically with entity and audit_logs rows inside SECURITY DEFINER RPCs.';

REVOKE ALL ON TABLE private.manager_idempotency_records
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE private.manager_idempotency_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.manager_idempotency_records FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 2. Atomic Business Creation RPC
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_create_business_atomic(
  p_manager_id uuid,
  p_name text,
  p_request_key_hash text,
  p_payload_hash text,
  p_source text DEFAULT 'api',
  p_operation text DEFAULT 'business.create'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_key_hash text := lower(btrim(coalesce(p_request_key_hash, '')));
  v_payload_hash text := lower(btrim(coalesce(p_payload_hash, '')));
  v_source text := lower(btrim(coalesce(p_source, 'api')));
  v_operation text := btrim(coalesce(p_operation, 'business.create'));
  v_verified_user boolean := false;
  v_has_profile boolean := false;
  v_existing_payload_hash text;
  v_existing_entity_id uuid;
  v_is_active_member boolean := false;
  v_business public.businesses%ROWTYPE;
  v_audit_id uuid;
BEGIN
  IF p_manager_id IS NULL
     OR char_length(v_name) NOT BETWEEN 1 AND 120
     OR v_key_hash !~ '^[a-f0-9]{64}$'
     OR v_payload_hash !~ '^[a-f0-9]{64}$'
     OR v_source NOT IN ('api', 'onboarding')
     OR v_operation NOT IN ('business.create', 'onboarding.business') THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid business creation parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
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
    RAISE EXCEPTION 'SLICE1_PROFILE_REQUIRED: Manager profile is required before creating a business.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_manager_id::text || ':' || v_operation),
    pg_catalog.hashtext(v_key_hash)
  );

  SELECT r.payload_hash, r.entity_id
  INTO v_existing_payload_hash, v_existing_entity_id
  FROM private.manager_idempotency_records r
  WHERE r.manager_id = p_manager_id
    AND r.operation = v_operation
    AND r.request_key_hash = v_key_hash;

  IF FOUND THEN
    IF v_existing_payload_hash IS DISTINCT FROM v_payload_hash THEN
      RAISE EXCEPTION 'SLICE1_IDEMPOTENCY_KEY_REUSED: Idempotency-Key was already used with a different payload.'
        USING ERRCODE = 'unique_violation';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.business_memberships bm
      WHERE bm.business_id = v_existing_entity_id
        AND bm.manager_id = p_manager_id
        AND bm.status = 'active'
    )
    INTO v_is_active_member;

    IF NOT v_is_active_member THEN
      RAISE EXCEPTION 'SLICE1_FORBIDDEN: Active membership in this business is required.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT b.*
    INTO v_business
    FROM public.businesses b
    WHERE b.id = v_existing_entity_id;

    RETURN jsonb_build_object(
      'replayed', true,
      'business', jsonb_build_object(
        'id', v_business.id,
        'name', v_business.name,
        'owner_manager_id', v_business.owner_manager_id,
        'status', v_business.status,
        'created_at', v_business.created_at,
        'updated_at', v_business.updated_at
      )
    );
  END IF;

  INSERT INTO public.businesses (name, owner_manager_id, status)
  VALUES (v_name, p_manager_id, 'active')
  RETURNING *
  INTO v_business;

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
    v_business.id,
    'manager',
    p_manager_id,
    'business.created',
    'business',
    v_business.id::text,
    jsonb_build_object(
      'source', v_source,
      'requestKeyHash', v_key_hash,
      'payloadHash', v_payload_hash
    )
  )
  RETURNING id
  INTO v_audit_id;

  INSERT INTO private.manager_idempotency_records (
    manager_id,
    operation,
    request_key_hash,
    payload_hash,
    entity_type,
    entity_id,
    audit_log_id
  )
  VALUES (
    p_manager_id,
    v_operation,
    v_key_hash,
    v_payload_hash,
    'business',
    v_business.id,
    v_audit_id
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'business', jsonb_build_object(
      'id', v_business.id,
      'name', v_business.name,
      'owner_manager_id', v_business.owner_manager_id,
      'status', v_business.status,
      'created_at', v_business.created_at,
      'updated_at', v_business.updated_at
    )
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Atomic Store (+ Optional Primary Branch) Creation RPC
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_create_store_atomic(
  p_manager_id uuid,
  p_business_id uuid,
  p_store_name text,
  p_currency text,
  p_inactivity_lock_minutes integer,
  p_request_key_hash text,
  p_payload_hash text,
  p_primary_branch jsonb DEFAULT NULL,
  p_source text DEFAULT 'api',
  p_operation text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_store_name text := btrim(coalesce(p_store_name, ''));
  v_currency text := upper(btrim(coalesce(p_currency, '')));
  v_key_hash text := lower(btrim(coalesce(p_request_key_hash, '')));
  v_payload_hash text := lower(btrim(coalesce(p_payload_hash, '')));
  v_source text := lower(btrim(coalesce(p_source, 'api')));
  v_default_operation text;
  v_operation text;
  v_verified_user boolean := false;
  v_membership_role text;
  v_membership_status text;
  v_business_status text;
  v_existing_payload_hash text;
  v_existing_entity_id uuid;
  v_store public.stores%ROWTYPE;
  v_branch public.branches%ROWTYPE;
  v_audit_id uuid;
  v_branch_name text;
  v_branch_location text;
  v_branch_phone text;
BEGIN
  IF p_manager_id IS NULL
     OR p_business_id IS NULL
     OR char_length(v_store_name) NOT BETWEEN 1 AND 120
     OR v_currency !~ '^[A-Z]{3}$'
     OR p_inactivity_lock_minutes IS NULL
     OR p_inactivity_lock_minutes NOT BETWEEN 1 AND 60
     OR v_key_hash !~ '^[a-f0-9]{64}$'
     OR v_payload_hash !~ '^[a-f0-9]{64}$'
     OR v_source NOT IN ('api', 'onboarding') THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid store creation parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_default_operation := 'store.create:' || p_business_id::text;
  v_operation := coalesce(nullif(btrim(p_operation), ''), v_default_operation);
  IF v_operation NOT IN (v_default_operation, 'onboarding.store') THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid store creation operation.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_primary_branch IS NOT NULL THEN
    IF jsonb_typeof(p_primary_branch) <> 'object' THEN
      RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: primaryBranch must be an object.'
        USING ERRCODE = 'check_violation';
    END IF;
    v_branch_name := btrim(coalesce(p_primary_branch->>'name', ''));
    v_branch_location := btrim(coalesce(p_primary_branch->>'location', ''));
    v_branch_phone := nullif(btrim(coalesce(p_primary_branch->>'phone', '')), '');
    IF char_length(v_branch_name) NOT BETWEEN 1 AND 120
       OR char_length(v_branch_location) NOT BETWEEN 1 AND 200
       OR (v_branch_phone IS NOT NULL AND (char_length(v_branch_phone) > 32 OR v_branch_phone !~ '^[0-9+()\s-]*$')) THEN
      RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid primary branch details.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  )
  INTO v_verified_user;

  IF NOT v_verified_user THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: A verified manager account is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT bm.role, bm.status
  INTO v_membership_role, v_membership_status
  FROM public.business_memberships bm
  WHERE bm.business_id = p_business_id
    AND bm.manager_id = p_manager_id;

  IF NOT FOUND OR v_membership_status <> 'active' OR v_membership_role <> 'owner' THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: Owner permission in this business is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT b.status
  INTO v_business_status
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: Business is inaccessible.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_business_status <> 'active' THEN
    RAISE EXCEPTION 'SLICE1_RESOURCE_ARCHIVED: Archived businesses cannot receive new stores.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_manager_id::text || ':' || v_operation),
    pg_catalog.hashtext(v_key_hash)
  );

  SELECT r.payload_hash, r.entity_id
  INTO v_existing_payload_hash, v_existing_entity_id
  FROM private.manager_idempotency_records r
  WHERE r.manager_id = p_manager_id
    AND r.operation = v_operation
    AND r.request_key_hash = v_key_hash;

  IF FOUND THEN
    IF v_existing_payload_hash IS DISTINCT FROM v_payload_hash THEN
      RAISE EXCEPTION 'SLICE1_IDEMPOTENCY_KEY_REUSED: Idempotency-Key was already used with a different payload.'
        USING ERRCODE = 'unique_violation';
    END IF;

    SELECT s.*
    INTO v_store
    FROM public.stores s
    WHERE s.id = v_existing_entity_id
      AND s.business_id = p_business_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SLICE1_FORBIDDEN: Store does not belong to this business.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN jsonb_build_object(
      'replayed', true,
      'store', jsonb_build_object(
        'id', v_store.id,
        'business_id', v_store.business_id,
        'owner_manager_id', v_store.owner_manager_id,
        'store_name', v_store.store_name,
        'currency', v_store.currency,
        'inactivity_lock_minutes', v_store.inactivity_lock_minutes,
        'status', v_store.status,
        'created_at', v_store.created_at,
        'updated_at', v_store.updated_at
      )
    );
  END IF;

  INSERT INTO public.stores (
    business_id,
    owner_manager_id,
    store_name,
    currency,
    inactivity_lock_minutes,
    status
  )
  VALUES (
    p_business_id,
    p_manager_id,
    v_store_name,
    v_currency,
    p_inactivity_lock_minutes,
    'active'
  )
  RETURNING *
  INTO v_store;

  INSERT INTO public.audit_logs (
    business_id,
    store_id,
    actor_type,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  VALUES (
    p_business_id,
    v_store.id,
    'manager',
    p_manager_id,
    'store.created',
    'store',
    v_store.id::text,
    jsonb_build_object(
      'source', v_source,
      'currency', v_store.currency,
      'requestKeyHash', v_key_hash,
      'payloadHash', v_payload_hash
    )
  )
  RETURNING id
  INTO v_audit_id;

  IF p_primary_branch IS NOT NULL THEN
    INSERT INTO public.branches (
      business_id,
      store_id,
      owner_manager_id,
      name,
      location,
      phone,
      is_primary,
      status
    )
    VALUES (
      p_business_id,
      v_store.id,
      p_manager_id,
      v_branch_name,
      v_branch_location,
      v_branch_phone,
      true,
      'active'
    )
    RETURNING *
    INTO v_branch;

    INSERT INTO public.audit_logs (
      business_id,
      store_id,
      branch_id,
      actor_type,
      actor_id,
      action,
      entity_type,
      entity_id,
      metadata
    )
    VALUES (
      p_business_id,
      v_store.id,
      v_branch.id,
      'manager',
      p_manager_id,
      'branch.created',
      'branch',
      v_branch.id::text,
      jsonb_build_object(
        'source', v_source,
        'isPrimary', true,
        'requestKeyHash', v_key_hash,
        'payloadHash', v_payload_hash
      )
    );
  END IF;

  INSERT INTO private.manager_idempotency_records (
    manager_id,
    operation,
    request_key_hash,
    payload_hash,
    entity_type,
    entity_id,
    audit_log_id
  )
  VALUES (
    p_manager_id,
    v_operation,
    v_key_hash,
    v_payload_hash,
    'store',
    v_store.id,
    v_audit_id
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'store', jsonb_build_object(
      'id', v_store.id,
      'business_id', v_store.business_id,
      'owner_manager_id', v_store.owner_manager_id,
      'store_name', v_store.store_name,
      'currency', v_store.currency,
      'inactivity_lock_minutes', v_store.inactivity_lock_minutes,
      'status', v_store.status,
      'created_at', v_store.created_at,
      'updated_at', v_store.updated_at
    )
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Atomic Branch Creation RPC
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.slice1_create_branch_atomic(
  p_manager_id uuid,
  p_business_id uuid,
  p_store_id uuid,
  p_name text,
  p_location text,
  p_phone text,
  p_is_primary boolean,
  p_request_key_hash text,
  p_payload_hash text,
  p_source text DEFAULT 'api',
  p_operation text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_location text := btrim(coalesce(p_location, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_key_hash text := lower(btrim(coalesce(p_request_key_hash, '')));
  v_payload_hash text := lower(btrim(coalesce(p_payload_hash, '')));
  v_source text := lower(btrim(coalesce(p_source, 'api')));
  v_default_operation text;
  v_operation text;
  v_verified_user boolean := false;
  v_membership_role text;
  v_membership_status text;
  v_business_status text;
  v_store_status text;
  v_existing_payload_hash text;
  v_existing_entity_id uuid;
  v_branch public.branches%ROWTYPE;
  v_audit_id uuid;
BEGIN
  IF p_manager_id IS NULL
     OR p_business_id IS NULL
     OR p_store_id IS NULL
     OR p_is_primary IS NULL
     OR char_length(v_name) NOT BETWEEN 1 AND 120
     OR char_length(v_location) NOT BETWEEN 1 AND 200
     OR (v_phone IS NOT NULL AND (char_length(v_phone) > 32 OR v_phone !~ '^[0-9+()\s-]*$'))
     OR v_key_hash !~ '^[a-f0-9]{64}$'
     OR v_payload_hash !~ '^[a-f0-9]{64}$'
     OR v_source NOT IN ('api', 'onboarding') THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid branch creation parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_default_operation := 'branch.create:' || p_business_id::text || ':' || p_store_id::text;
  v_operation := coalesce(nullif(btrim(p_operation), ''), v_default_operation);
  IF v_operation <> v_default_operation AND v_operation !~ '^onboarding\.branch\.[0-9]+$' THEN
    RAISE EXCEPTION 'SLICE1_VALIDATION_ERROR: Invalid branch creation operation.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_manager_id
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  )
  INTO v_verified_user;

  IF NOT v_verified_user THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: A verified manager account is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT bm.role, bm.status
  INTO v_membership_role, v_membership_status
  FROM public.business_memberships bm
  WHERE bm.business_id = p_business_id
    AND bm.manager_id = p_manager_id;

  IF NOT FOUND OR v_membership_status <> 'active' OR v_membership_role <> 'owner' THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: Owner permission in this business is required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT b.status
  INTO v_business_status
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: Business is inaccessible.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_business_status <> 'active' THEN
    RAISE EXCEPTION 'SLICE1_RESOURCE_ARCHIVED: Archived businesses cannot receive new branches.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s.status
  INTO v_store_status
  FROM public.stores s
  WHERE s.id = p_store_id
    AND s.business_id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE1_FORBIDDEN: Store does not belong to this business.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_store_status <> 'active' THEN
    RAISE EXCEPTION 'SLICE1_RESOURCE_ARCHIVED: Archived stores cannot receive new branches.'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_manager_id::text || ':' || v_operation),
    pg_catalog.hashtext(v_key_hash)
  );

  SELECT r.payload_hash, r.entity_id
  INTO v_existing_payload_hash, v_existing_entity_id
  FROM private.manager_idempotency_records r
  WHERE r.manager_id = p_manager_id
    AND r.operation = v_operation
    AND r.request_key_hash = v_key_hash;

  IF FOUND THEN
    IF v_existing_payload_hash IS DISTINCT FROM v_payload_hash THEN
      RAISE EXCEPTION 'SLICE1_IDEMPOTENCY_KEY_REUSED: Idempotency-Key was already used with a different payload.'
        USING ERRCODE = 'unique_violation';
    END IF;

    SELECT br.*
    INTO v_branch
    FROM public.branches br
    WHERE br.id = v_existing_entity_id
      AND br.business_id = p_business_id
      AND br.store_id = p_store_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SLICE1_FORBIDDEN: Branch does not belong to this store and business.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN jsonb_build_object(
      'replayed', true,
      'branch', jsonb_build_object(
        'id', v_branch.id,
        'business_id', v_branch.business_id,
        'store_id', v_branch.store_id,
        'owner_manager_id', v_branch.owner_manager_id,
        'name', v_branch.name,
        'location', v_branch.location,
        'phone', v_branch.phone,
        'is_primary', v_branch.is_primary,
        'status', v_branch.status,
        'created_at', v_branch.created_at,
        'updated_at', v_branch.updated_at
      )
    );
  END IF;

  INSERT INTO public.branches (
    business_id,
    store_id,
    owner_manager_id,
    name,
    location,
    phone,
    is_primary,
    status
  )
  VALUES (
    p_business_id,
    p_store_id,
    p_manager_id,
    v_name,
    v_location,
    v_phone,
    p_is_primary,
    'active'
  )
  RETURNING *
  INTO v_branch;

  INSERT INTO public.audit_logs (
    business_id,
    store_id,
    branch_id,
    actor_type,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  VALUES (
    p_business_id,
    p_store_id,
    v_branch.id,
    'manager',
    p_manager_id,
    'branch.created',
    'branch',
    v_branch.id::text,
    jsonb_build_object(
      'source', v_source,
      'isPrimary', v_branch.is_primary,
      'requestKeyHash', v_key_hash,
      'payloadHash', v_payload_hash
    )
  )
  RETURNING id
  INTO v_audit_id;

  INSERT INTO private.manager_idempotency_records (
    manager_id,
    operation,
    request_key_hash,
    payload_hash,
    entity_type,
    entity_id,
    audit_log_id
  )
  VALUES (
    p_manager_id,
    v_operation,
    v_key_hash,
    v_payload_hash,
    'branch',
    v_branch.id,
    v_audit_id
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'branch', jsonb_build_object(
      'id', v_branch.id,
      'business_id', v_branch.business_id,
      'store_id', v_branch.store_id,
      'owner_manager_id', v_branch.owner_manager_id,
      'name', v_branch.name,
      'location', v_branch.location,
      'phone', v_branch.phone,
      'is_primary', v_branch.is_primary,
      'status', v_branch.status,
      'created_at', v_branch.created_at,
      'updated_at', v_branch.updated_at
    )
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Strict Ownership and Least-Privilege EXECUTE Grants
-- -----------------------------------------------------------------------------

ALTER FUNCTION public.slice1_create_business_atomic(uuid, text, text, text, text, text)
  OWNER TO postgres;
ALTER FUNCTION public.slice1_create_store_atomic(uuid, uuid, text, text, integer, text, text, jsonb, text, text)
  OWNER TO postgres;
ALTER FUNCTION public.slice1_create_branch_atomic(uuid, uuid, uuid, text, text, text, boolean, text, text, text, text)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.slice1_create_business_atomic(uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice1_create_store_atomic(uuid, uuid, text, text, integer, text, text, jsonb, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice1_create_branch_atomic(uuid, uuid, uuid, text, text, text, boolean, text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice1_create_business_atomic(uuid, text, text, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.slice1_create_store_atomic(uuid, uuid, text, text, integer, text, text, jsonb, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.slice1_create_branch_atomic(uuid, uuid, uuid, text, text, text, boolean, text, text, text, text)
  TO service_role;
