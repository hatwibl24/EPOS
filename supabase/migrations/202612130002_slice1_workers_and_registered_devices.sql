-- =============================================================================
-- Slice 1: Staff records and registered devices
-- Project: pos-production (hwakghfquonfknmswsxy)
-- Scope: public.workers, private.registered_devices, and worker credential/session FKs.
-- No worker login or PIN SECURITY DEFINER functions are created in this migration.
--
-- NOTE: Applied to production on 2026-12-13 (version 20261213132021) by ChatGPT;
-- copied verbatim from supabase_migrations.schema_migrations into the repo.
-- =============================================================================

-- 1. Public worker directory. Clients may read workers only within businesses
-- where their verified manager identity has an active membership.
CREATE TABLE public.workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  full_name text NOT NULL
    CONSTRAINT workers_full_name_length_chk
    CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 120),
  role text NOT NULL
    CONSTRAINT workers_role_chk
    CHECK (role IN ('cashier', 'assistant_manager')),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT workers_status_chk
    CHECK (status IN ('active', 'suspended', 'archived')),
  contact text
    CONSTRAINT workers_contact_length_chk
    CHECK (contact IS NULL OR char_length(contact) <= 160),
  created_by_manager_id uuid NOT NULL
    REFERENCES public.managers(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workers_branch_store_business_fkey
    FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.workers IS
  'Branch-scoped staff directory. PIN credentials are stored separately in private.worker_pin_credentials.';

CREATE INDEX workers_branch_status_idx
  ON public.workers (branch_id, status);

ALTER TABLE public.workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workers FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workers
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.workers TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.workers TO service_role;

CREATE POLICY workers_select_active_business_members
  ON public.workers
  FOR SELECT
  TO authenticated
  USING (authz.is_business_member(business_id));

CREATE TRIGGER trg_workers_updated_at
  BEFORE UPDATE ON public.workers
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- 2. Server-only registered devices. Only a token hash is persisted.
CREATE TABLE private.registered_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL
    REFERENCES public.businesses(id) ON DELETE RESTRICT,
  registered_by_manager_id uuid NOT NULL
    REFERENCES public.managers(id) ON DELETE RESTRICT,
  label text
    CONSTRAINT registered_devices_label_length_chk
    CHECK (label IS NULL OR char_length(label) <= 80),
  token_hash text NOT NULL UNIQUE
    CONSTRAINT registered_devices_token_hash_length_chk
    CHECK (char_length(token_hash) >= 32),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE private.registered_devices IS
  'Server-only registered tills and phones. Stores only a cryptographic hash of each device token.';

CREATE INDEX registered_devices_active_business_idx
  ON private.registered_devices (business_id)
  WHERE revoked_at IS NULL;

ALTER TABLE private.registered_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.registered_devices FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.registered_devices
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Replace store-wide PIN lookup uniqueness with worker identity.
ALTER TABLE private.worker_pin_credentials
  DROP CONSTRAINT worker_pin_store_lookup_unique;

ALTER TABLE private.worker_pin_credentials
  DROP CONSTRAINT worker_pin_hmac_nonempty_chk;

ALTER TABLE private.worker_pin_credentials
  DROP COLUMN pin_lookup_hmac;

ALTER TABLE private.worker_pin_credentials
  ADD CONSTRAINT worker_pin_credentials_worker_fkey
  FOREIGN KEY (worker_id)
  REFERENCES public.workers(id)
  ON DELETE RESTRICT;

-- 4. Bind worker sessions to a real worker and, when present, a registered device.
ALTER TABLE private.worker_sessions
  ADD CONSTRAINT worker_sessions_worker_fkey
  FOREIGN KEY (worker_id)
  REFERENCES public.workers(id)
  ON DELETE RESTRICT;

ALTER TABLE private.worker_sessions
  ADD COLUMN device_id uuid;

ALTER TABLE private.worker_sessions
  ADD CONSTRAINT worker_sessions_device_fkey
  FOREIGN KEY (device_id)
  REFERENCES private.registered_devices(id)
  ON DELETE RESTRICT;

-- These private tables remain RLS-enabled/forced with zero policies and
-- zero grants to PUBLIC, anon, authenticated, or service_role.
