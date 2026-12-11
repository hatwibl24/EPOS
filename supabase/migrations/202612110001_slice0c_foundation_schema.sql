-- =============================================================================
-- Stage 4 – Slice 0C: Supabase Foundation Schema Migration
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
-- Status: Version-controlled foundation migration (NO operational POS tables yet)
--
-- Scope:
--   - Dedicated locked-down `private` schema for server-only state and triggers
--   - Dedicated data-free `authz` schema for read-only RLS authorization helpers
--   - Six multi-tenant foundation tables in `public`:
--       1. public.managers
--       2. public.businesses
--       3. public.business_memberships
--       4. public.stores
--       5. public.branches
--       6. public.audit_logs (append-only, immutable)
--   - Four server-only skeleton tables in `private` (zero client exposure):
--       1. private.idempotency_keys
--       2. private.branch_counters
--       3. private.worker_pin_credentials
--       4. private.worker_sessions
--
-- Out of scope for Slice 0C (deferred to Slice 1+):
--   sales, sale_items, payments, refunds, products, inventory_balances,
--   inventory_movements, suppliers, shifts, workers, and receipt RPCs.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- 1. Restricted Schemas
-- -----------------------------------------------------------------------------

-- `private` holds server-only tables (worker PIN hashes, worker sessions,
-- idempotency records, atomic receipt counters) and table lifecycle triggers.
-- Neither `PUBLIC`, `anon`, `authenticated`, nor `service_role` receives any
-- privilege (not even USAGE) in Slice 0C; Slice 1+ migrations must grant exact
-- minimal privileges when implementing each server-only feature.
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA private
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA private
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA private
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

-- `authz` contains zero tables and zero sequences; it holds only read-only
-- STABLE SECURITY DEFINER helper functions invoked by RLS policies so `private`
-- never has to grant USAGE to `authenticated`. `authz` is NOT exposed via
-- PostgREST API schemas. `service_role` bypasses RLS and receives zero access.
CREATE SCHEMA IF NOT EXISTS authz;

REVOKE ALL ON SCHEMA authz FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA authz TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA authz
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA authz
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA authz
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Public Multi-Tenant Foundation Tables
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.managers (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email text NOT NULL UNIQUE
    CONSTRAINT managers_email_length_chk CHECK (char_length(email) BETWEEN 3 AND 254)
    CONSTRAINT managers_email_normalized_chk CHECK (email = lower(btrim(email))),
  display_name text NOT NULL
    CONSTRAINT managers_display_name_length_chk CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 120),
  phone text
    CONSTRAINT managers_phone_format_chk CHECK (
      phone IS NULL OR (char_length(phone) <= 32 AND phone ~ '^[0-9+()\s-]*$')
    ),
  auth_provider text NOT NULL
    CONSTRAINT managers_auth_provider_chk CHECK (auth_provider IN ('google', 'email')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.managers IS
  'Verified manager identity profiles keyed strictly by auth.users(id).';

CREATE TABLE IF NOT EXISTS public.businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT businesses_name_length_chk CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  owner_manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT businesses_status_chk CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS businesses_owner_status_idx
  ON public.businesses (owner_manager_id, status);

COMMENT ON TABLE public.businesses IS
  'Top-level multi-tenant business entities owned by a verified manager.';

CREATE TABLE IF NOT EXISTS public.business_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  role text NOT NULL
    CONSTRAINT business_memberships_role_chk CHECK (role IN ('owner', 'manager')),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT business_memberships_status_chk CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_memberships_unique_member UNIQUE (business_id, manager_id)
);

CREATE INDEX IF NOT EXISTS business_memberships_manager_status_idx
  ON public.business_memberships (manager_id, status);

COMMENT ON TABLE public.business_memberships IS
  'Authoritative server/trigger-managed tenant membership and role table. Clients hold read-only access to their own rows.';

CREATE TABLE IF NOT EXISTS public.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  owner_manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  store_name text NOT NULL
    CONSTRAINT stores_name_length_chk CHECK (char_length(btrim(store_name)) BETWEEN 1 AND 120),
  currency text NOT NULL
    CONSTRAINT stores_currency_iso_chk CHECK (currency ~ '^[A-Z]{3}$'),
  inactivity_lock_minutes integer NOT NULL DEFAULT 3
    CONSTRAINT stores_inactivity_lock_chk CHECK (inactivity_lock_minutes BETWEEN 1 AND 60),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT stores_status_chk CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stores_id_business_unique UNIQUE (id, business_id)
);

CREATE INDEX IF NOT EXISTS stores_business_status_idx
  ON public.stores (business_id, status);

CREATE INDEX IF NOT EXISTS stores_owner_status_idx
  ON public.stores (owner_manager_id, status);

COMMENT ON TABLE public.stores IS
  'Stores scoped to a single business tenant. Archived stores are permanently frozen.';

CREATE TABLE IF NOT EXISTS public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  owner_manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT,
  name text NOT NULL
    CONSTRAINT branches_name_length_chk CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  location text NOT NULL
    CONSTRAINT branches_location_length_chk CHECK (char_length(btrim(location)) BETWEEN 1 AND 200),
  phone text
    CONSTRAINT branches_phone_format_chk CHECK (
      phone IS NULL OR (char_length(phone) <= 32 AND phone ~ '^[0-9+()\s-]*$')
    ),
  is_primary boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT branches_status_chk CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT branches_store_business_fkey
    FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT branches_id_store_business_unique UNIQUE (id, store_id, business_id)
);

CREATE INDEX IF NOT EXISTS branches_store_status_idx
  ON public.branches (store_id, status);

CREATE INDEX IF NOT EXISTS branches_business_status_idx
  ON public.branches (business_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS branches_one_active_primary_per_store_idx
  ON public.branches (store_id)
  WHERE is_primary = true AND status = 'active';

COMMENT ON TABLE public.branches IS
  'Store branches structurally locked to their parent store and business via composite foreign key.';

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  store_id uuid,
  branch_id uuid,
  actor_type text NOT NULL
    CONSTRAINT audit_logs_actor_type_chk CHECK (
      actor_type IN ('manager', 'assistant_manager', 'cashier', 'system')
    ),
  actor_id uuid,
  action text NOT NULL
    CONSTRAINT audit_logs_action_length_chk CHECK (char_length(btrim(action)) BETWEEN 1 AND 120),
  entity_type text NOT NULL
    CONSTRAINT audit_logs_entity_type_chk CHECK (char_length(btrim(entity_type)) BETWEEN 1 AND 80),
  entity_id text NOT NULL
    CONSTRAINT audit_logs_entity_id_chk CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 128),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT audit_logs_metadata_object_chk CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_branch_requires_store_chk CHECK (
    branch_id IS NULL OR store_id IS NOT NULL
  ),
  CONSTRAINT audit_logs_store_business_fkey
    FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT audit_logs_branch_store_business_fkey
    FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS audit_logs_business_created_idx
  ON public.audit_logs (business_id, created_at DESC);

COMMENT ON TABLE public.audit_logs IS
  'Immutable append-only audit log written strictly by trusted server-side operations.';

-- -----------------------------------------------------------------------------
-- 3. Server-Only Private Schema Tables (Zero Client Grants)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.idempotency_keys (
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL
    CONSTRAINT idempotency_keys_key_length_chk CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  endpoint text NOT NULL
    CONSTRAINT idempotency_keys_endpoint_length_chk CHECK (char_length(btrim(endpoint)) BETWEEN 1 AND 120),
  request_hash text NOT NULL
    CONSTRAINT idempotency_keys_hash_length_chk CHECK (char_length(btrim(request_hash)) BETWEEN 32 AND 128),
  status text NOT NULL
    CONSTRAINT idempotency_keys_status_chk CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status integer
    CONSTRAINT idempotency_keys_http_status_chk CHECK (
      response_status IS NULL OR (response_status BETWEEN 100 AND 599)
    ),
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS private.branch_counters (
  branch_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  business_id uuid NOT NULL,
  next_receipt_number bigint NOT NULL DEFAULT 1001
    CONSTRAINT branch_counters_next_receipt_chk CHECK (next_receipt_number >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT branch_counters_branch_fkey
    FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id)
    ON DELETE RESTRICT
);

-- NOTE: The foreign key linking `worker_id` to `public.workers(id)` will be
-- added in the future worker-management migration when `public.workers` is
-- introduced. No plaintext PIN column is ever permitted.
CREATE TABLE IF NOT EXISTS private.worker_pin_credentials (
  worker_id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  pin_hash text NOT NULL
    CONSTRAINT worker_pin_hash_nonempty_chk CHECK (char_length(pin_hash) >= 32),
  pin_salt text NOT NULL
    CONSTRAINT worker_pin_salt_nonempty_chk CHECK (char_length(pin_salt) >= 16),
  pin_lookup_hmac text NOT NULL
    CONSTRAINT worker_pin_hmac_nonempty_chk CHECK (char_length(pin_lookup_hmac) >= 32),
  failed_attempts integer NOT NULL DEFAULT 0
    CONSTRAINT worker_pin_failed_attempts_chk CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  pin_updated_at timestamptz NOT NULL DEFAULT now(),
  unlocked_by_manager_id uuid REFERENCES public.managers(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT worker_pin_store_business_fkey
    FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT worker_pin_store_lookup_unique UNIQUE (store_id, pin_lookup_hmac)
);

-- NOTE: Only the cryptographic hash of an opaque session token is stored.
-- The foreign key linking `worker_id` to `public.workers(id)` will be added
-- alongside `public.workers` in a subsequent slice.
CREATE TABLE IF NOT EXISTS private.worker_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  worker_id uuid NOT NULL,
  role text NOT NULL
    CONSTRAINT worker_sessions_role_chk CHECK (role IN ('cashier', 'assistant_manager')),
  token_hash text NOT NULL UNIQUE
    CONSTRAINT worker_sessions_token_hash_chk CHECK (char_length(token_hash) >= 32),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT worker_sessions_expiry_chk CHECK (expires_at > created_at),
  CONSTRAINT worker_sessions_branch_fkey
    FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS worker_sessions_active_worker_idx
  ON private.worker_sessions (store_id, worker_id, expires_at)
  WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 4. Integrity, Immutability, and Lifecycle Guard Triggers (in `private`)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.prevent_row_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Rows in %.% are immutable and cannot be modified, deleted, or truncated.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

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

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.auth_provider IS DISTINCT FROM OLD.auth_provider
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable manager profile fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_business_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.name := btrim(NEW.name);

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'New businesses must start with active status.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'archived' THEN
    RAISE EXCEPTION 'Archived businesses cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.owner_manager_id IS DISTINCT FROM OLD.owner_manager_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable business fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_business_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.business_memberships (business_id, manager_id, role, status)
  VALUES (NEW.id, NEW.owner_manager_id, 'owner', 'active')
  ON CONFLICT (business_id, manager_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_business_membership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.manager_id IS DISTINCT FROM OLD.manager_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable business membership fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_store_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_business_status text;
BEGIN
  NEW.store_name := btrim(NEW.store_name);
  NEW.currency := upper(btrim(NEW.currency));

  SELECT b.status
  INTO v_business_status
  FROM public.businesses b
  WHERE b.id = NEW.business_id;

  IF v_business_status IS NULL OR v_business_status <> 'active' THEN
    RAISE EXCEPTION 'Parent business must exist and be active.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'New stores must start with active status.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'archived' THEN
    RAISE EXCEPTION 'Archived stores cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.owner_manager_id IS DISTINCT FROM OLD.owner_manager_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable store fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_branch_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_store_status text;
  v_business_status text;
BEGIN
  NEW.name := btrim(NEW.name);
  NEW.location := btrim(NEW.location);
  IF NEW.phone IS NOT NULL THEN
    NEW.phone := btrim(NEW.phone);
  END IF;

  SELECT s.status, b.status
  INTO v_store_status, v_business_status
  FROM public.stores s
  JOIN public.businesses b ON b.id = s.business_id
  WHERE s.id = NEW.store_id
    AND s.business_id = NEW.business_id;

  IF v_store_status IS NULL OR v_store_status <> 'active'
     OR v_business_status IS NULL OR v_business_status <> 'active' THEN
    RAISE EXCEPTION 'Parent store and business must exist and be active.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'New branches must start with active status.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'archived' THEN
    RAISE EXCEPTION 'Archived branches cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.store_id IS DISTINCT FROM OLD.store_id
     OR NEW.owner_manager_id IS DISTINCT FROM OLD.owner_manager_id
     OR NEW.is_primary IS DISTINCT FROM OLD.is_primary
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable branch fields cannot be modified.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_audit_log_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.action := btrim(NEW.action);
  NEW.entity_type := btrim(NEW.entity_type);
  NEW.entity_id := btrim(NEW.entity_id);
  NEW.created_at := now();
  RETURN NEW;
END;
$$;

-- Trigger registrations (drop-then-create for clean idempotent application)
DROP TRIGGER IF EXISTS trg_managers_guard ON public.managers;
CREATE TRIGGER trg_managers_guard
  BEFORE INSERT OR UPDATE ON public.managers
  FOR EACH ROW EXECUTE FUNCTION private.guard_manager_profile();

DROP TRIGGER IF EXISTS trg_businesses_guard ON public.businesses;
CREATE TRIGGER trg_businesses_guard
  BEFORE INSERT OR UPDATE ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION private.guard_business_lifecycle();

DROP TRIGGER IF EXISTS trg_businesses_after_insert ON public.businesses;
CREATE TRIGGER trg_businesses_after_insert
  AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION private.handle_business_created();

DROP TRIGGER IF EXISTS trg_business_memberships_guard ON public.business_memberships;
CREATE TRIGGER trg_business_memberships_guard
  BEFORE INSERT OR UPDATE ON public.business_memberships
  FOR EACH ROW EXECUTE FUNCTION private.guard_business_membership();

DROP TRIGGER IF EXISTS trg_stores_guard ON public.stores;
CREATE TRIGGER trg_stores_guard
  BEFORE INSERT OR UPDATE ON public.stores
  FOR EACH ROW EXECUTE FUNCTION private.guard_store_lifecycle();

DROP TRIGGER IF EXISTS trg_branches_guard ON public.branches;
CREATE TRIGGER trg_branches_guard
  BEFORE INSERT OR UPDATE ON public.branches
  FOR EACH ROW EXECUTE FUNCTION private.guard_branch_lifecycle();

DROP TRIGGER IF EXISTS trg_audit_logs_insert_guard ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_insert_guard
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.guard_audit_log_insert();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.prevent_row_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION private.prevent_row_mutation();

DROP TRIGGER IF EXISTS trg_idempotency_keys_updated_at ON private.idempotency_keys;
CREATE TRIGGER trg_idempotency_keys_updated_at
  BEFORE UPDATE ON private.idempotency_keys
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DROP TRIGGER IF EXISTS trg_branch_counters_updated_at ON private.branch_counters;
CREATE TRIGGER trg_branch_counters_updated_at
  BEFORE UPDATE ON private.branch_counters
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DROP TRIGGER IF EXISTS trg_worker_pin_credentials_updated_at ON private.worker_pin_credentials;
CREATE TRIGGER trg_worker_pin_credentials_updated_at
  BEFORE UPDATE ON private.worker_pin_credentials
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- Pin ownership of all trigger functions (including SECURITY DEFINER functions)
-- strictly to `postgres`.
ALTER FUNCTION private.set_updated_at() OWNER TO postgres;
ALTER FUNCTION private.prevent_row_mutation() OWNER TO postgres;
ALTER FUNCTION private.guard_manager_profile() OWNER TO postgres;
ALTER FUNCTION private.guard_business_lifecycle() OWNER TO postgres;
ALTER FUNCTION private.handle_business_created() OWNER TO postgres;
ALTER FUNCTION private.guard_business_membership() OWNER TO postgres;
ALTER FUNCTION private.guard_store_lifecycle() OWNER TO postgres;
ALTER FUNCTION private.guard_branch_lifecycle() OWNER TO postgres;
ALTER FUNCTION private.guard_audit_log_insert() OWNER TO postgres;

-- Lock down execute privileges on all trigger functions in `private`
-- (PostgreSQL invokes attached triggers internally without caller EXECUTE).
REVOKE ALL ON FUNCTION private.set_updated_at() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.prevent_row_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_manager_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_business_lifecycle() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.handle_business_created() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_business_membership() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_store_lifecycle() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_branch_lifecycle() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_audit_log_insert() FROM PUBLIC, anon, authenticated, service_role;
