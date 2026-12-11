# Stage 4 – Slice 0C: Supabase Foundation Migration

## 1. Provisioned Project Metadata (Free Tier — $0/month)

| Property | Value |
| --- | --- |
| Project Name | `pos-production` |
| Organization | `Aliehie` |
| Project Reference | `hwakghfquonfknmswsxy` |
| Region | `eu-west-1` |
| Plan / Billing | Free plan (`$0/month`, no billing upgrade activated) |
| Project URL | `https://hwakghfquonfknmswsxy.supabase.co` |
| Publishable Key | Public browser key supplied via `VITE_SUPABASE_PUBLISHABLE_KEY` |

The previous AI Studio-hosted Firebase project (`gen-lang-client-0929446248`) was **not** modified or deleted remotely. Only the isolated local Firebase packages and foundation source files in this repository were removed and replaced.

## 2. Migration & Verification SQL Files (Status: NOT YET APPLIED)

These SQL files were authored in the repository and have **not** been executed against `hwakghfquonfknmswsxy` (no local PostgreSQL/Supabase engine or remote management connection is present in this environment). Review and apply them in order via the connected Supabase management workflow:

1. `supabase/migrations/202612110001_slice0c_foundation_schema.sql`
   - Enables `pgcrypto` in the `extensions` schema.
   - Creates `private` schema with **all privileges revoked** (including `USAGE` and default privileges on tables, sequences, and functions) from `PUBLIC`, `anon`, `authenticated`, and `service_role` in Slice 0C.
   - Creates data-free `authz` schema (not exposed by PostgREST) with `USAGE` granted strictly to `authenticated` (`PUBLIC`, `anon`, and `service_role` revoked).
   - Creates 6 multi-tenant foundation tables in `public`: `managers`, `businesses`, `business_memberships`, `stores`, `branches`, and `audit_logs`.
   - Creates 4 server-only skeleton tables in `private` (zero grants in Slice 0C; zero plaintext PIN or token columns): `idempotency_keys`, `branch_counters`, `worker_pin_credentials` (FK to `public.workers(id)` deferred to the worker slice), and `worker_sessions`.
   - Installs lifecycle/immutability triggers in `private` (all 9 functions pinned with `SET search_path = ''`, explicitly owned by `postgres`, and with `EXECUTE` revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`), including both `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE FOR EACH ROW`) and `trg_audit_logs_no_truncate` (`BEFORE TRUNCATE FOR EACH STATEMENT`).
2. `supabase/migrations/202612110002_slice0c_rls_and_grants.sql`
   - Explicitly executes `REVOKE ALL ON TABLE ... FROM PUBLIC, anon, authenticated, service_role;` across all 10 tables first so Supabase's schema default privileges cannot leave hidden `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, or `TRIGGER` grants behind.
   - Applies the exact minimal table privilege matrix documented in Section 3 below (zero `GRANT ALL` statements anywhere).
   - Enables and forces Row-Level Security (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) on all 6 `public` and all 4 `private` tables.
   - Defines 7 read-only `STABLE SECURITY DEFINER` helper functions in `authz`, all pinned with `SET search_path = ''`, explicitly owned by `postgres`, with `EXECUTE` granted strictly to `authenticated`.
   - Reads verified-email status directly from `auth.users` (`email_confirmed_at IS NOT NULL`, `deleted_at IS NULL`, `banned_until IS NULL OR banned_until <= now()`). Client-mutable JWT `user_metadata` is never trusted.
   - Adds restrictive RLS policies strictly scoped to `authenticated` (zero `anon` policies, zero `public` policies, zero `private` table policies, zero unconditional `true` policies).
3. `supabase/verification/slice0c_rls_verification.sql` *(non-migration, wrapped in `BEGIN; ... ROLLBACK;`)*
   - Performs every `SET LOCAL ROLE` and `RESET ROLE` strictly at the **top level** outside PL/pgSQL `DO` blocks and asserts `current_user` (plus `auth.uid()` where applicable) at the start of every section so role checks cannot silently execute as `postgres`.
   - Verifies RLS `ENABLE`+`FORCE` flags, schema `USAGE`/`CREATE` privileges, the complete 4-role × 10-table × 7-privilege ACL matrix, `SECURITY DEFINER` ownership (`postgres`), pinned empty `search_path`, function `EXECUTE` grants, `pg_db_role_setting` `pgrst.db_schemas` exclusion of `private`/`authz`, enabled `audit_logs` triggers, and runtime behavior under `anon`, `authenticated` (unverified Manager C, verified Manager A, outsider Manager B, archive freeze), `service_role`, and `postgres`/`supabase_admin`.

## 3. Slice 0C Table Privilege Matrix

Every privilege not listed below (including `DELETE`, `TRUNCATE`, `REFERENCES`, and `TRIGGER`) is explicitly revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`.

| Table | `PUBLIC` | `anon` | `authenticated` *(RLS-filtered)* | `service_role` *(matches `api/_lib/dataAccess.ts`)* |
| --- | --- | --- | --- | --- |
| `public.managers` | None | None | `SELECT, INSERT, UPDATE` | `SELECT, INSERT, UPDATE` |
| `public.businesses` | None | None | `SELECT, INSERT, UPDATE` | `SELECT, INSERT` |
| `public.business_memberships` | None | None | `SELECT` | `SELECT` *(owner row inserted by trigger)* |
| `public.stores` | None | None | `SELECT, INSERT, UPDATE` | `SELECT, INSERT` |
| `public.branches` | None | None | `SELECT, INSERT, UPDATE` | `SELECT, INSERT` |
| `public.audit_logs` | None | None | `SELECT` | `SELECT, INSERT` *(append-only; trigger-guarded)* |
| `private.idempotency_keys` | None | None | None | None *(deferred to Slice 1+)* |
| `private.branch_counters` | None | None | None | None *(deferred to Slice 1+)* |
| `private.worker_pin_credentials` | None | None | None | None *(deferred to worker slice)* |
| `private.worker_sessions` | None | None | None | None *(deferred to worker slice)* |

## 4. Function Ownership & Execution Matrix

- `private` schema (9 trigger functions; 3 `SECURITY DEFINER`: `handle_business_created`, `guard_store_lifecycle`, `guard_branch_lifecycle`; 6 `SECURITY INVOKER`): owned by `postgres`, pinned `SET search_path = ''`, `EXECUTE` revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role` (invoked internally by PostgreSQL triggers).
- `authz` schema (7 read-only RLS helpers, all `STABLE SECURITY DEFINER`: `has_verified_email`, `verified_user_email`, `is_business_member`, `can_read_business`, `is_business_owner`, `is_active_business_owner`, `is_active_store_owner`): owned by `postgres`, pinned `SET search_path = ''`, `EXECUTE` granted strictly to `authenticated`.
- `public` schema: zero project-defined `SECURITY DEFINER` functions.

## 5. Authentication Verification & Revocation Semantics

`@supabase/supabase-js` `client.auth.getUser(token)` (verified in `@supabase/auth-js/dist/module/GoTrueClient.js`) calls Supabase Auth's remote `GET /auth/v1/user` endpoint with the supplied Bearer JWT instead of performing a local-only decode.

- **What server-side `auth.getUser(token)` verifies:**
  - Cryptographic JWT signature and `exp` expiration timestamp.
  - Active user record existence in `auth.users` (plus explicit `email_confirmed_at` and `banned_until` checks in `api/_lib/supabaseAuth.ts`).
  - Presence of the backing row in `auth.sessions` for the JWT's `session_id` claim when present (terminated sessions returning HTTP `403 session_not_found` are mapped to HTTP `401 UNAUTHORIZED`).
- **What it does NOT guarantee (intentionally reflected in `capabilities`):**
  - `jwtDenylistRevocation: false` — Supabase Auth does not maintain a per-JWT revocation denylist; already-issued access tokens remain cryptographically signed until `exp`. Refresh-token-only invalidation or tokens without a `session_id` do not retroactively invalidate an unexpired JWT, and `signOut({ scope: 'local' })` only deletes the current session row.
  - `directPostgrestRevocationEnforced: false` — Direct browser-to-PostgREST calls carrying an unexpired JWT do not pass through `GET /auth/v1/user`, so an unexpired signed-out JWT remains accepted by direct RLS queries until `exp` elapses.
  - **Live runtime caveat:** Post-`signOut()` rejection of an unexpired JWT has **not** yet been runtime-tested against `hwakghfquonfknmswsxy`.
  - **Recommended controls:** Set a short access-token JWT expiry in Supabase Auth settings (e.g., 300–900 seconds) and route all security-sensitive operational mutations (checkout, inventory adjustments, refunds, worker PIN operations, membership changes) through server API routes calling `auth.getUser(token)`.

## 6. Repository Architecture Mapping

| Layer | Replaced Firebase File | New Supabase File |
| --- | --- | --- |
| Browser client | `src/lib/firebase.ts` | `src/lib/supabase.ts` |
| Auth service | `src/lib/firebaseAuthService.ts` | `src/lib/supabaseAuthService.ts` |
| Auth context & boundary | `src/contexts/FirebaseAuthContext.tsx` | `src/contexts/AuthContext.tsx` |
| Client validation | `src/lib/firebaseValidation.ts` | `src/lib/foundationValidation.ts` |
| Client foundation repo | `src/lib/firebaseFoundationRepo.ts` | `src/lib/supabaseFoundationRepo.ts` |
| Server auth & admin factory | `api/_lib/firebaseAuth.ts` | `api/_lib/supabaseAuth.ts` |
| Server validation | `api/_lib/validation.ts` | `api/_lib/validation.ts` (`FOUNDATION_CONSTRAINTS` + `validateUuid`) |
| Server foundation repo | `api/_lib/dataAccess.ts` | `api/_lib/dataAccess.ts` (lazy fail-closed `createSupabaseAdminClient()`) |
| Session endpoint | `api/auth/session.ts` | `api/auth/session.ts` (Vercel + Express parity) |
| Schema & security rules | `firebase-blueprint.json`, `firestore.rules` | `supabase/migrations/202612110001_*.sql`, `202612110002_*.sql` |

## 7. Environment Variables (Local Express & Vercel)

### Public Browser Variables (`VITE_*`)
- `VITE_SUPABASE_URL=https://hwakghfquonfknmswsxy.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY=<project publishable key>`
- `VITE_API_BASE_URL=` *(optional override when API runs on a separate origin)*

### Server-Only Variables (Express `.env` / Vercel Encrypted Environment Variables)
Never prefix with `VITE_*`, never commit to Git:
- `SUPABASE_URL` — `https://hwakghfquonfknmswsxy.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY` — public publishable key for stateless `auth.getUser(token)` calls and RLS-scoped user clients
- `SUPABASE_SECRET_KEY` — privileged project secret key (`sb_secret_...`) required only by trusted server-side repository calls (`createSupabaseAdminClient()` fails closed with HTTP `503` when unset and rejects publishable keys)
- `DATABASE_URL` — reserved for future direct pooled PostgreSQL transactions (use Supavisor transaction pooler on port `6543` with `?sslmode=require` on Vercel serverless, with prepared statements disabled)
- `PIN_HMAC_PEPPER` — reserved server-only secret for future worker PIN lookup hashing (unused in Slice 0C)
- `CORS_ORIGIN`, `TRUST_PROXY`, `PORT`

## 8. Supabase Dashboard Configuration Required Before Live Sign-In

1. Apply both SQL migrations in `supabase/migrations/` in filename order and run `supabase/verification/slice0c_rls_verification.sql`.
2. In **Settings → API → Exposed schemas**, confirm PostgREST exposes only `public` (and `graphql_public` if needed)—never `private` or `authz`. (Verify both in PostgreSQL `pg_db_role_setting` and via the Supabase Dashboard/Management API.)
3. In **Authentication → Providers → Google**, enable Google Sign-In using callback URI `https://hwakghfquonfknmswsxy.supabase.co/auth/v1/callback`.
4. In **Authentication → URL Configuration**, set **Site URL** and allowed redirect URLs for local dev (`http://localhost:3000`) and Vercel production/preview origins.
5. In **Authentication → Settings**, keep JWT expiry short to bound the direct PostgREST window after logout.
6. Run a live sign-in → `POST /api/auth/session` → `signOut({ scope: 'global' })` → replay old JWT test once live OAuth is enabled.
7. Configure the server-only variables in Vercel Project Settings and locally in an untracked `.env` file.

## 9. Preserved Containment & Scope Boundary

- **Slice 0A HTTP containment preserved:** `/api/ai/ma-overview` returns `404`, `/api/ai/ma-chat` fails closed with HTTP `503`, `/api/health` returns `{ ok: true, status: 'ok', aiStatus: 'disabled' }`, and `api/_lib/httpSecurity.ts` is untouched.
- **Receipt & shift print hardening preserved:** `src/utils/htmlEscape.ts`, `src/utils/receiptPrint.ts`, `src/components/ReceiptModal.tsx`, and `src/components/ShiftViews.tsx` are untouched.
- **No demo data migrated.**
- **Deferred to Slice 1+:** checkout transactions, atomic receipt numbering RPCs, sales/payments/refunds tables, products/inventory/suppliers tables, shift lifecycle, worker management, and worker PIN verification/lockout runtime endpoints.
