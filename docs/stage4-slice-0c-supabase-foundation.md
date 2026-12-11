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

## 2. Migration Files (Status: NOT YET APPLIED)

These SQL files were authored in the repository and have **not** been executed against `hwakghfquonfknmswsxy` from this environment. Review and apply them in order via the connected Supabase management workflow:

1. `supabase/migrations/202612110001_slice0c_foundation_schema.sql`
   - Enables `pgcrypto` in the `extensions` schema.
   - Creates `private` schema with **all privileges revoked** (including `USAGE`) from `PUBLIC`, `anon`, and `authenticated`.
   - Creates data-free `authz` schema (not exposed by PostgREST) strictly for read-only RLS helper functions.
   - Creates the 6 multi-tenant foundation tables in `public`:
     - `public.managers` (1:1 with `auth.users(id)`, normalized email constraints)
     - `public.businesses` (auto-provisions owner membership via `AFTER INSERT` trigger)
     - `public.business_memberships` (authoritative tenant membership and role table: `owner` | `manager`)
     - `public.stores` (archived-freeze guard + composite uniqueness `(id, business_id)`)
     - `public.branches` (composite FK `(store_id, business_id)` + single active primary branch index)
     - `public.audit_logs` (immutable append-only log guarded by `BEFORE UPDATE OR DELETE` trigger)
   - Creates the 4 server-only skeleton tables in `private` (zero client exposure, zero plaintext PIN or token columns):
     - `private.idempotency_keys`
     - `private.branch_counters`
     - `private.worker_pin_credentials` (foreign key to `public.workers(id)` deferred until the worker slice)
     - `private.worker_sessions` (stores hashed opaque session tokens only)
2. `supabase/migrations/202612110002_slice0c_rls_and_grants.sql`
   - Revokes all privileges from `PUBLIC` and `anon` across all 6 `public` tables and 4 `private` tables.
   - Revokes `DELETE` for `authenticated` across all `public` tables.
   - Restricts `authenticated` on `public.business_memberships` and `public.audit_logs` to `SELECT` only (blocking self-escalation and forged audit entries).
   - Applies both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` on all 6 `public` tables and all 4 `private` tables.
   - Defines `STABLE SECURITY DEFINER` helpers in `authz` pinned with `SET search_path = ''` that verify `auth.users.email_confirmed_at IS NOT NULL`, `deleted_at IS NULL`, and non-banned status authoritatively (never trusting client-editable `user_metadata`).
   - Adds restrictive RLS policies strictly scoped to `authenticated` (zero `anon` policies, zero `private` table policies, zero unconditional `true` policies).
3. `supabase/verification/slice0c_rls_verification.sql` *(non-migration, wrapped in `BEGIN; ... ROLLBACK;`)*
   - Run after applying the two migrations to verify `ENABLE`/`FORCE` RLS, schema privilege lockdown, grant boundaries, unauthenticated denial, unverified-email denial (including spoofed metadata rejection), tenant isolation, privilege-escalation denial, archived store/branch modification freeze, and `audit_logs` immutability without leaving any rows behind.

## 3. Repository Architecture Mapping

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

## 4. Environment Variables (Local Express & Vercel)

### Public Browser Variables (`VITE_*`)
Safe to expose to the browser bundle (never place secret keys or DB passwords here):
- `VITE_SUPABASE_URL=https://hwakghfquonfknmswsxy.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY=<project publishable key>`
- `VITE_API_BASE_URL=` *(optional override when API runs on a separate origin)*

### Server-Only Variables (Express `.env` / Vercel Encrypted Environment Variables)
Never prefix with `VITE_*`, never commit to Git:
- `SUPABASE_URL` — `https://hwakghfquonfknmswsxy.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY` — public publishable key used for stateless caller JWT verification (`auth.getUser`) and RLS-scoped user clients
- `SUPABASE_SECRET_KEY` — privileged project secret key (`sb_secret_...`) required only by trusted server-side repository calls (`createSupabaseAdminClient()` fails closed with HTTP `503` when unset and rejects publishable keys)
- `DATABASE_URL` — reserved for future direct pooled PostgreSQL transactions (use Supabase Supavisor transaction pooler on port `6543` with `?sslmode=require` on Vercel serverless; note prepared statements must be disabled on transaction pooler connections)
- `PIN_HMAC_PEPPER` — reserved server-only secret for keyed worker PIN lookup hashes (introduced in the future worker PIN slice; unused in Slice 0C)
- `CORS_ORIGIN` — comma-separated list of approved frontend origins (CORS is never treated as authentication)
- `TRUST_PROXY` — set to `1` behind a single trusted reverse proxy
- `PORT` — local Express dev port (`3000`)

## 5. Supabase Dashboard Configuration Required Before Live Sign-In

1. Apply both SQL migrations in `supabase/migrations/` in filename order and run `supabase/verification/slice0c_rls_verification.sql`.
2. In **Authentication → Providers → Google**, enable Google Sign-In with your Google OAuth Web Client ID and Client Secret and add `https://hwakghfquonfknmswsxy.supabase.co/auth/v1/callback` as the authorized redirect URI in Google Cloud OAuth settings.
3. In **Authentication → URL Configuration**, set **Site URL** to your primary frontend URL and add allowed redirect URLs for local development (`http://localhost:3000`) and Vercel production/preview origins.
4. Confirm PostgREST exposed schemas remain limited to `public` (do **not** expose `private` or `authz`).
5. Configure the server-only variables in Vercel Project Settings (Production & Preview) and locally in an untracked `.env` file.

## 6. Preserved Containment & Scope Boundary

- **Slice 0A HTTP containment preserved:** `/api/ai/ma-overview` remains removed (`404`), `/api/ai/ma-chat` fails closed with HTTP `503`, `/api/health` returns `{ ok: true, status: 'ok', aiStatus: 'disabled' }`, and `api/_lib/httpSecurity.ts` origin/header checks are unchanged.
- **Receipt & shift print hardening preserved:** `src/utils/htmlEscape.ts`, `src/utils/receiptPrint.ts`, `src/components/ReceiptModal.tsx`, and `src/components/ShiftViews.tsx` are untouched.
- **No demo data migrated.**
- **Deferred to Slice 1+:** checkout transactions, atomic receipt numbering RPCs, sales/payments/refunds tables, products/inventory/suppliers tables, shift lifecycle, worker management, and worker PIN verification/lockout runtime endpoints.
