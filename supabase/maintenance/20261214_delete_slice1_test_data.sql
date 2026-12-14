-- One-off cleanup (run 2026-12-14, approved by the owner): delete the
-- automated-test accounts "[TEST-SLICE1] ..." (slice1-test-...@example.com)
-- and everything they created. Real stores (RH, Ntinda Fresh Mart) are kept.
-- Audit/history tables are append-only, so their guard triggers are bypassed
-- for this transaction only, scoped strictly to the test ids.
BEGIN;
SET LOCAL session_replication_role = replica;

CREATE TEMP TABLE t_mgr ON COMMIT DROP AS
  SELECT id FROM public.managers WHERE email LIKE 'slice1-test-%@example.com';
CREATE TEMP TABLE t_biz ON COMMIT DROP AS
  SELECT id FROM public.businesses WHERE owner_manager_id IN (SELECT id FROM t_mgr);
CREATE TEMP TABLE t_store ON COMMIT DROP AS
  SELECT id FROM public.stores WHERE business_id IN (SELECT id FROM t_biz);
CREATE TEMP TABLE t_branch ON COMMIT DROP AS
  SELECT id FROM public.branches WHERE store_id IN (SELECT id FROM t_store);

DELETE FROM public.audit_logs WHERE business_id IN (SELECT id FROM t_biz);
DELETE FROM public.store_activity WHERE store_id IN (SELECT id FROM t_store);
DELETE FROM public.branch_settings WHERE branch_id IN (SELECT id FROM t_branch);
DELETE FROM public.store_settings WHERE store_id IN (SELECT id FROM t_store);
DELETE FROM private.branch_counters WHERE branch_id IN (SELECT id FROM t_branch);
DELETE FROM private.idempotency_keys WHERE store_id IN (SELECT id FROM t_store);
DELETE FROM public.workers WHERE store_id IN (SELECT id FROM t_store);
DELETE FROM public.branches WHERE id IN (SELECT id FROM t_branch);
DELETE FROM public.stores WHERE id IN (SELECT id FROM t_store);
DELETE FROM private.registered_devices WHERE business_id IN (SELECT id FROM t_biz);
DELETE FROM public.business_memberships WHERE business_id IN (SELECT id FROM t_biz) OR manager_id IN (SELECT id FROM t_mgr);
DELETE FROM public.businesses WHERE id IN (SELECT id FROM t_biz);
DELETE FROM private.manager_idempotency_records WHERE manager_id IN (SELECT id FROM t_mgr);
DELETE FROM private.manager_pin_credentials WHERE manager_id IN (SELECT id FROM t_mgr);
DELETE FROM private.manager_trusted_devices WHERE manager_id IN (SELECT id FROM t_mgr);
DELETE FROM public.managers WHERE id IN (SELECT id FROM t_mgr);
DELETE FROM auth.users WHERE email LIKE 'slice1-test-%@example.com';
COMMIT;
