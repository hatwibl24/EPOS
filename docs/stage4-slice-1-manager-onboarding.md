# Stage 4 – Slice 1: Manager Authentication and Business/Store Onboarding

## 1. Scope & Status
Slice 1 establishes server-authoritative manager identity, email-verification gating, recoverable & duplicate-safe initial onboarding, and multi-business / multi-store / multi-branch management on top of the applied Slice 0C Supabase foundation (`pos-production`, ref `hwakghfquonfknmswsxy`, region `eu-west-1`, PostgreSQL 17, Free tier `$0/month`).

Out of scope in Slice 1 (deferred to Slice 2+):
- Worker / assistant manager accounts, PIN issuance, PIN storage, or worker session tokens.
- Products, inventory adjustments, sales checkout, payments, refunds, receipts, shifts, and offline sync queues.
- Any modification to the applied Slice 0C migrations (`202612110001_slice0c_foundation_schema.sql` and `202612110002_slice0c_rls_and_grants.sql`).

## 2. Flow-to-Schema Mapping

| User Flow | Frontend Entry | Server Endpoint | Database Tables & Operations |
| --- | --- | --- | --- |
| Manager email/password signup | `CloudManagerPortal` (`Create Account`) -> `signUpManagerWithPassword()` | Supabase Auth `/auth/v1/signup` (PKCE redirect pinned to `window.location.origin`) | `auth.users` (managed by Supabase Auth; `mailer_autoconfirm: false` requires inbox verification) |
| Resend verification email | `CloudManagerPortal` -> `resendManagerVerificationEmail()` | Supabase Auth `/auth/v1/resend` | Supabase Auth email confirmation flow |
| Manager email/password login | `CloudManagerPortal` (`Sign In`) -> `signInManagerWithPassword()` | Supabase Auth `/auth/v1/token` | `auth.sessions` (managed by Supabase Auth) |
| Manager Google sign-in | `CloudManagerPortal` (`Sign in with Google`) -> `signInManagerWithGoogle()` | Supabase Auth PKCE OAuth (`provider: 'google'`) | `auth.users` / `auth.sessions` *(currently disabled on live project: `external.google: false`)* |
| Session restoration & refresh | `AuthProvider` (`getSession()` + `onAuthStateChange`) | Supabase Auth + `GET /api/manager/workspace` | Verifies JWT via remote `auth.getUser(token)` (`GET /auth/v1/user`) + requires `email_confirmed_at` |
| Manager sign-out | `CloudManagerPortal` -> `signOutManager()` | Supabase Auth `signOut({ scope: 'global' })` | Terminates server-side `auth.sessions` rows and clears browser session + React workspace state |
| Load authoritative workspace | `CloudManagerPortal` -> `fetchManagerWorkspace()` | `GET /api/manager/workspace` | Reads `public.managers`, `public.business_memberships` (`status='active'`), `public.businesses`, `public.stores`, `public.branches` scoped strictly to verified `user.id` |
| View / edit manager profile | `Edit profile` dialog -> `updateManagerProfile()` | `GET` / `PUT` / `PATCH /api/manager/profile` | `public.managers` (`display_name`, nullable `phone`; `id`, `email`, `auth_provider` derived solely from verified JWT) |
| Initial onboarding (profile + business + initial store + primary/extra branches) | `Set up your business` form -> `submitManagerOnboarding()` | `POST /api/manager/onboarding` (**required** `Idempotency-Key`) | Upserts `public.managers`; executes each entity step (`onboarding.business`, `onboarding.store`, `onboarding.branch.0`, …) via the atomic Slice 1 RPCs; appends `onboarding.completed` to `public.audit_logs` |
| List / create additional business | `Businesses` column + `New Business` dialog | `GET` / `POST /api/manager/businesses` (**required** `Idempotency-Key`) | Calls `public.slice1_create_business_atomic(...)` in 1 transaction: checks verified user & profile, locks `(manager_id, operation, request_key_hash)`, inserts `public.businesses` + `public.audit_logs` + `private.manager_idempotency_records` |
| List / create store (with optional primary branch) | `Stores` column + `New Store` dialog | `GET` / `POST /api/manager/businesses/[businessId]/stores` (**required** `Idempotency-Key`) | Calls `public.slice1_create_store_atomic(...)` in 1 transaction: checks verified user, active `owner` membership & active business, inserts `public.stores` + optional primary `public.branches` + `public.audit_logs` + `private.manager_idempotency_records` |
| List / create branch | `Branches` column + `New Branch` dialog | `GET` / `POST /api/manager/businesses/[businessId]/stores/[storeId]/branches` (**required** `Idempotency-Key`) | Calls `public.slice1_create_branch_atomic(...)` in 1 transaction: checks verified user, active `owner` membership, active business/store & `(businessId, storeId)` linkage, inserts `public.branches` + `public.audit_logs` + `private.manager_idempotency_records` |

## 3. Atomic Idempotency & Onboarding Recovery
1. **Mandatory `Idempotency-Key`:** Every `POST` creation route (`/api/manager/onboarding`, `/businesses`, `/stores`, `/branches`) strictly requires a valid `Idempotency-Key` header (`^[A-Za-z0-9:_-]{16,128}$`), rejecting missing keys (`400 MISSING_IDEMPOTENCY_KEY`) and malformed keys (`400 INVALID_IDEMPOTENCY_KEY`).
2. **Single-Transaction Atomic Creation RPCs (`202612120001_slice1_atomic_idempotency_rpcs.sql`):**
   - `private.manager_idempotency_records` (RLS enabled + forced, zero policies, zero direct table grants) stores the durable ledger keyed by `(manager_id, operation, request_key_hash)` referencing `audit_log_id`.
   - `slice1_create_business_atomic`, `slice1_create_store_atomic` (including optional `primaryBranch`), and `slice1_create_branch_atomic` run as `SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = ''`, with `EXECUTE` granted exclusively to `service_role`.
   - Each RPC verifies confirmed manager email (`auth.users.email_confirmed_at IS NOT NULL`), active `owner` membership, and active parent lifecycle, acquires `pg_advisory_xact_lock`, detects same-key payload tampering (`409 IDEMPOTENCY_KEY_REUSED`), and inserts the entity + `public.audit_logs` + `private.manager_idempotency_records` in **one ACID transaction**—eliminating orphaned entities across crashes, cold starts, and multi-instance concurrency.
3. **Initial Onboarding Semantics (`POST /api/manager/onboarding`):**
   - Initial onboarding is **resumable forward recovery** across sequential steps (`profile -> business -> store -> primary/extra branches -> onboarding.completed`), NOT whole-flow multi-step rollback.
   - Each individual entity step runs through the atomic RPCs above, and if a later step fails transients (`503`), `POST /api/manager/onboarding` returns `{ retryable, recovery: { stepFailed, completedSteps, retryable } }` so retrying with the same `Idempotency-Key` resumes safely with zero duplicates (`recovered: true`, or `replayed: true` once `onboarding.completed` is written).
4. **Verification Script:** `supabase/verification/slice1_idempotency_verification.sql` provides a non-mutating `BEGIN ... ROLLBACK` PostgreSQL audit of table/function ACLs, `anon`/`authenticated` `EXECUTE` denial, atomic replay, changed-payload `409`, subtransaction rollback on failed `primaryBranch`, and cross-tenant isolation.

## 4. Non-Authoritative Local Preview Separation
- When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured, `App.tsx` opens `CloudManagerPortal` by default and sets `document.documentElement.dataset.workspaceAuthority = 'cloud-authoritative'`. It does not read or overwrite local demo `localStorage` state in that mode, nor does it fall back to local demo data when the backend returns an error (`503`, `401`, network failure).
- Users may explicitly click **Open local demo workspace** to view the existing register screens with a visible non-authoritative banner and a **Return to Manager Account** action. Signing in as a cloud manager automatically exits local preview.
- When `VITE_SUPABASE_*` variables are absent (such as isolated offline local builds), `workspaceAuthority` is set to `local-non-authoritative` and persisted browser state carries `authoritative: false`.

## 5. Security Controls
- **Server-verified identity only:** Every `/api/manager/*` route verifies `Authorization: Bearer <token>` remotely via `auth.getUser(token)` and requires a non-empty `email_confirmed_at`. Tokens in query parameters are rejected.
- **No trusted client privilege fields:** Client-supplied `id`, `userId`, `uid`, `managerId`, `ownerId`, `ownerManagerId`, `role`, `status`, `membershipStatus`, `email`, `emailVerified`, `emailConfirmedAt`, `authProvider`, unknown keys, secret keys, and PIN fields are rejected with `400`.
- **Cross-tenant & lifecycle checks (server + database):** Both `api/_lib/dataAccess.ts` and the `SECURITY DEFINER` RPCs verify active `public.business_memberships` status, `owner` role for mutations, `(businessId, storeId)` parent-child linkage (`403 FORBIDDEN`), and active parent status (`409 RESOURCE_ARCHIVED`).
- **Least-privilege boundaries:** Browser code uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. `SUPABASE_SECRET_KEY` stays strictly server-side, routes fail closed with `503` when unconfigured, and Slice 0A HTTP security headers + explicit origin allowlisting (with `Idempotency-Key` allowed on Slice 1 endpoints) remain enforced.
- **Zero PIN / worker credential leakage:** No PIN inputs, hashes, salts, or worker sessions are accepted or returned in Slice 1.

## 6. Environment Variables & Runtime Configuration Path
Frontend (public, browser-safe):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_API_BASE_URL` (optional; defaults to same-origin)

Backend (server-only, never prefixed with `VITE_`):
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `CORS_ORIGIN` (optional comma-separated explicit origin allowlist for cross-origin deployments)

Supported runtime & deployment paths:
1. **Database migration prerequisite:** Apply `supabase/migrations/202612120001_slice1_atomic_idempotency_rpcs.sql` to `pos-production` (`hwakghfquonfknmswsxy`) after the two already-applied Slice 0C migrations, then run `supabase/verification/slice1_idempotency_verification.sql`.
2. **Local development (`server.ts`):** Place server-only variables (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`) and `VITE_SUPABASE_*` in untracked `.env.local` (ignored by `.gitignore`; `server.ts` loads `.env.local` then `.env`).
3. **AI Studio container runtime:** Inject `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `VITE_SUPABASE_*` through workspace runtime environment/Secrets.
4. **Vercel production deployment (`vercel.json` + `/api/*`):** Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, encrypted `SUPABASE_SECRET_KEY`, and `VITE_SUPABASE_*` in **Vercel Project Settings -> Environment Variables**.

## 7. Known Remaining Blockers
1. **Slice 1 migration pending live DB application:** `supabase/migrations/202612120001_slice1_atomic_idempotency_rpcs.sql` is committed in the repo and must be applied to live `pos-production` (`hwakghfquonfknmswsxy`) via Supabase SQL Editor / management integration before live creation requests execute (`dataAccess.ts` fails closed with `503 SCHEMA_NOT_READY` until applied).
2. **Runtime environment variables not populated in this container:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` are currently unset in this container, so `/api/manager/*` fails closed with `503` and the live privileged two-manager CRUD test block (`3E`) is skipped until configured.
3. **Google OAuth disabled on live Supabase project:** Live probe of `/auth/v1/settings` returns `external.google: false`. Enable Google provider credentials in Supabase Dashboard before testing Google login end-to-end.
4. **GitHub sync:** This container workspace has no `.git` directory, so syncing changes to GitHub `main` must be triggered from the AI Studio workspace UI.
