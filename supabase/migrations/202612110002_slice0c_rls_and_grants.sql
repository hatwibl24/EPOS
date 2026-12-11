-- =============================================================================
-- Stage 4 – Slice 0C: Default-Deny RLS Policies and Least-Privilege Grants
-- Project: pos-production (ref: hwakghfquonfknmswsxy, region: eu-west-1)
-- Prerequisite: 202612110001_slice0c_foundation_schema.sql
--
-- Security guarantees:
--   1. `PUBLIC` and `anon` have ZERO table/function grants and ZERO RLS
--      policies (default-deny).
--   2. Every `public` AND `private` foundation table has both
--      ENABLE ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY.
--   3. `private` schema and all `private.*` tables grant ZERO access to
--      `PUBLIC`, `anon`, `authenticated`, and `service_role` in Slice 0C and
--      expose zero RLS policies. Slice 1+ migrations must grant only the exact
--      minimal verbs required when implementing each server-only feature.
--   4. Verified email status is read authoritatively from `auth.users`
--      (`email_confirmed_at IS NOT NULL`, not deleted, not banned) inside
--      `SECURITY DEFINER` helpers owned by `postgres` and pinned with
--      `SET search_path = ''`. Client-mutable JWT metadata is NEVER trusted.
--   5. `public.business_memberships` is SELECT-only for both `authenticated`
--      (own rows) and `service_role` in Slice 0C; owner rows are provisioned
--      atomically by `private.handle_business_created()`.
--   6. `public.audit_logs` is SELECT-only for active business members and
--      strictly SELECT, INSERT for `service_role` (UPDATE, DELETE, TRUNCATE,
--      REFERENCES, and TRIGGER are explicitly revoked AND blocked by triggers).
--   7. `service_role` grants across all remaining `public` tables are narrowed
--      to the exact verbs used by `api/_lib/dataAccess.ts` in Slice 0C (zero
--      DELETE, TRUNCATE, REFERENCES, or TRIGGER grants anywhere).
--   8. Archived businesses, stores, and branches cannot be updated.
--   9. DELETE and TRUNCATE are revoked across every table for `PUBLIC`,
--      `anon`, `authenticated`, and `service_role`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Least-Privilege Schema and Table Grants
-- -----------------------------------------------------------------------------

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON SCHEMA authz FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA authz TO authenticated;

-- Revoke ALL (including any Supabase schema default privileges granted to
-- `service_role` at CREATE TABLE time) before granting exact required verbs.
REVOKE ALL ON TABLE
  public.managers,
  public.businesses,
  public.business_memberships,
  public.stores,
  public.branches,
  public.audit_logs
FROM PUBLIC, anon, authenticated, service_role;

-- Authenticated manager client privileges (further scoped by RLS policies).
GRANT SELECT, INSERT, UPDATE ON TABLE public.managers TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.businesses TO authenticated;
GRANT SELECT ON TABLE public.business_memberships TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.stores TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.branches TO authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;

-- Narrowed server-side `service_role` privileges matching `api/_lib/dataAccess.ts`.
-- Future slices must add `UPDATE` explicitly when introducing server-side
-- update/archive or membership-management routes. Never grant UPDATE, DELETE,
-- or TRUNCATE on `public.audit_logs`.
GRANT SELECT, INSERT, UPDATE ON TABLE public.managers TO service_role;
GRANT SELECT, INSERT ON TABLE public.businesses TO service_role;
GRANT SELECT ON TABLE public.business_memberships TO service_role;
GRANT SELECT, INSERT ON TABLE public.stores TO service_role;
GRANT SELECT, INSERT ON TABLE public.branches TO service_role;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO service_role;

-- Server-only skeleton tables remain completely closed in Slice 0C.
REVOKE ALL ON TABLE
  private.idempotency_keys,
  private.branch_counters,
  private.worker_pin_credentials,
  private.worker_sessions
FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Enable and Force Row-Level Security on All Tables
-- -----------------------------------------------------------------------------

ALTER TABLE public.managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.managers FORCE ROW LEVEL SECURITY;

ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.businesses FORCE ROW LEVEL SECURITY;

ALTER TABLE public.business_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores FORCE ROW LEVEL SECURITY;

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;

-- Defense-in-depth: enable and force RLS with zero policies on private tables.
ALTER TABLE private.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.idempotency_keys FORCE ROW LEVEL SECURITY;

ALTER TABLE private.branch_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.branch_counters FORCE ROW LEVEL SECURITY;

ALTER TABLE private.worker_pin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.worker_pin_credentials FORCE ROW LEVEL SECURITY;

ALTER TABLE private.worker_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.worker_sessions FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 3. Authoritative Read-Only Authorization Helpers (in `authz` schema)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION authz.has_verified_email()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  );
$$;

CREATE OR REPLACE FUNCTION authz.verified_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT lower(btrim(u.email))
  FROM auth.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND u.email_confirmed_at IS NOT NULL
    AND u.email IS NOT NULL
    AND char_length(btrim(u.email)) BETWEEN 3 AND 254
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION authz.is_business_member(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT authz.has_verified_email()
    AND p_business_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.business_memberships bm
      WHERE bm.business_id = p_business_id
        AND bm.manager_id = (SELECT auth.uid())
        AND bm.status = 'active'
    );
$$;

-- Allows the creating owner to satisfy `INSERT ... RETURNING` before the
-- AFTER INSERT trigger materializes the owner membership row, while immediately
-- denying access if that owner's membership row is later revoked.
CREATE OR REPLACE FUNCTION authz.can_read_business(
  p_business_id uuid,
  p_owner_manager_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT authz.has_verified_email()
    AND p_business_id IS NOT NULL
    AND (
      EXISTS (
        SELECT 1
        FROM public.business_memberships bm
        WHERE bm.business_id = p_business_id
          AND bm.manager_id = (SELECT auth.uid())
          AND bm.status = 'active'
      )
      OR (
        p_owner_manager_id = (SELECT auth.uid())
        AND NOT EXISTS (
          SELECT 1
          FROM public.business_memberships bm
          WHERE bm.business_id = p_business_id
            AND bm.manager_id = p_owner_manager_id
            AND bm.status = 'revoked'
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION authz.is_business_owner(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT authz.has_verified_email()
    AND p_business_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.business_memberships bm
      WHERE bm.business_id = p_business_id
        AND bm.manager_id = (SELECT auth.uid())
        AND bm.role = 'owner'
        AND bm.status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION authz.is_active_business_owner(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT authz.is_business_owner(p_business_id)
    AND EXISTS (
      SELECT 1
      FROM public.businesses b
      WHERE b.id = p_business_id
        AND b.owner_manager_id = (SELECT auth.uid())
        AND b.status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION authz.is_active_store_owner(
  p_store_id uuid,
  p_business_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT authz.is_active_business_owner(p_business_id)
    AND p_store_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.stores s
      WHERE s.id = p_store_id
        AND s.business_id = p_business_id
        AND s.owner_manager_id = (SELECT auth.uid())
        AND s.status = 'active'
    );
$$;

-- Pin ownership of all SECURITY DEFINER helpers strictly to `postgres`.
ALTER FUNCTION authz.has_verified_email() OWNER TO postgres;
ALTER FUNCTION authz.verified_user_email() OWNER TO postgres;
ALTER FUNCTION authz.is_business_member(uuid) OWNER TO postgres;
ALTER FUNCTION authz.can_read_business(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION authz.is_business_owner(uuid) OWNER TO postgres;
ALTER FUNCTION authz.is_active_business_owner(uuid) OWNER TO postgres;
ALTER FUNCTION authz.is_active_store_owner(uuid, uuid) OWNER TO postgres;

-- Restrict EXECUTE strictly to `authenticated` (`service_role` bypasses RLS).
REVOKE ALL ON FUNCTION authz.has_verified_email() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.verified_user_email() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.is_business_member(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.can_read_business(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.is_business_owner(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.is_active_business_owner(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION authz.is_active_store_owner(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION authz.has_verified_email() TO authenticated;
GRANT EXECUTE ON FUNCTION authz.verified_user_email() TO authenticated;
GRANT EXECUTE ON FUNCTION authz.is_business_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION authz.can_read_business(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION authz.is_business_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION authz.is_active_business_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION authz.is_active_store_owner(uuid, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Explicit Row-Level Security Policies (`authenticated` only; zero `anon`)
-- -----------------------------------------------------------------------------

-- public.managers
DROP POLICY IF EXISTS managers_select_self ON public.managers;
CREATE POLICY managers_select_self
  ON public.managers
  FOR SELECT
  TO authenticated
  USING (
    authz.has_verified_email()
    AND id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS managers_insert_self ON public.managers;
CREATE POLICY managers_insert_self
  ON public.managers
  FOR INSERT
  TO authenticated
  WITH CHECK (
    authz.has_verified_email()
    AND id = (SELECT auth.uid())
    AND lower(btrim(email)) = authz.verified_user_email()
  );

DROP POLICY IF EXISTS managers_update_self ON public.managers;
CREATE POLICY managers_update_self
  ON public.managers
  FOR UPDATE
  TO authenticated
  USING (
    authz.has_verified_email()
    AND id = (SELECT auth.uid())
  )
  WITH CHECK (
    authz.has_verified_email()
    AND id = (SELECT auth.uid())
    AND lower(btrim(email)) = authz.verified_user_email()
  );

-- public.businesses
DROP POLICY IF EXISTS businesses_select_member ON public.businesses;
CREATE POLICY businesses_select_member
  ON public.businesses
  FOR SELECT
  TO authenticated
  USING (authz.can_read_business(id, owner_manager_id));

DROP POLICY IF EXISTS businesses_insert_owner ON public.businesses;
CREATE POLICY businesses_insert_owner
  ON public.businesses
  FOR INSERT
  TO authenticated
  WITH CHECK (
    authz.has_verified_email()
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
    AND EXISTS (
      SELECT 1
      FROM public.managers m
      WHERE m.id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS businesses_update_active_owner ON public.businesses;
CREATE POLICY businesses_update_active_owner
  ON public.businesses
  FOR UPDATE
  TO authenticated
  USING (
    authz.is_active_business_owner(id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
  )
  WITH CHECK (
    authz.is_business_owner(id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status IN ('active', 'archived')
  );

-- public.business_memberships (read-only for the authenticated user's own rows)
DROP POLICY IF EXISTS business_memberships_select_self ON public.business_memberships;
CREATE POLICY business_memberships_select_self
  ON public.business_memberships
  FOR SELECT
  TO authenticated
  USING (
    authz.has_verified_email()
    AND manager_id = (SELECT auth.uid())
  );

-- public.stores
DROP POLICY IF EXISTS stores_select_member ON public.stores;
CREATE POLICY stores_select_member
  ON public.stores
  FOR SELECT
  TO authenticated
  USING (authz.is_business_member(business_id));

DROP POLICY IF EXISTS stores_insert_owner ON public.stores;
CREATE POLICY stores_insert_owner
  ON public.stores
  FOR INSERT
  TO authenticated
  WITH CHECK (
    authz.is_active_business_owner(business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
  );

DROP POLICY IF EXISTS stores_update_active_owner ON public.stores;
CREATE POLICY stores_update_active_owner
  ON public.stores
  FOR UPDATE
  TO authenticated
  USING (
    authz.is_active_business_owner(business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
  )
  WITH CHECK (
    authz.is_active_business_owner(business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status IN ('active', 'archived')
  );

-- public.branches
DROP POLICY IF EXISTS branches_select_member ON public.branches;
CREATE POLICY branches_select_member
  ON public.branches
  FOR SELECT
  TO authenticated
  USING (authz.is_business_member(business_id));

DROP POLICY IF EXISTS branches_insert_owner ON public.branches;
CREATE POLICY branches_insert_owner
  ON public.branches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    authz.is_active_store_owner(store_id, business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
  );

DROP POLICY IF EXISTS branches_update_active_owner ON public.branches;
CREATE POLICY branches_update_active_owner
  ON public.branches
  FOR UPDATE
  TO authenticated
  USING (
    authz.is_active_store_owner(store_id, business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status = 'active'
  )
  WITH CHECK (
    authz.is_active_store_owner(store_id, business_id)
    AND owner_manager_id = (SELECT auth.uid())
    AND status IN ('active', 'archived')
  );

-- public.audit_logs (read-only for active business members; server inserts only)
DROP POLICY IF EXISTS audit_logs_select_member ON public.audit_logs;
CREATE POLICY audit_logs_select_member
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (authz.is_business_member(business_id));
