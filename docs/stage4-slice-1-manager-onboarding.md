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
| Initial onboarding (profile + business + initial store + primary/extra branches) | `Set up your business` form -> `submitManagerOnboarding()` | `POST /api/manager/onboarding` (`Idempotency-Key`) | Upserts `public.managers`; inserts `public.businesses` (Slice 0C DB trigger auto-creates active `owner` row in `public.business_memberships`); inserts `public.stores`; inserts primary + optional extra `public.branches` (max 20); appends `public.audit_logs` rows (`business.created`, `store.created`, `branch.created`, `onboarding.completed`) |
| List / create additional business | `Businesses` column + `New Business` dialog | `GET` / `POST /api/manager/businesses` (`Idempotency-Key`) | Requires existing manager profile; inserts `public.businesses` (DB trigger adds `owner` membership) + appends `public.audit_logs` (`business.created`) |
| List / create store (with optional primary branch) | `Stores` column + `New Store` dialog | `GET` / `POST /api/manager/businesses/[businessId]/stores` (`Idempotency-Key`) | Verifies active membership (`owner` required for `POST`) and active business (`409 RESOURCE_ARCHIVED` otherwise); inserts `public.stores`, optional primary `public.branches`, and `public.audit_logs` |
| List / create branch | `Branches` column + `New Branch` dialog | `GET` / `POST /api/manager/businesses/[businessId]/stores/[storeId]/branches` (`Idempotency-Key`) | Verifies active membership (`owner` required for `POST`), `(businessId, storeId)` linkage, active parent business & store, and single active primary branch uniqueness (`409 CONFLICT`); appends `public.audit_logs` |

## 3. Idempotency & Partial-Failure Recovery
Because the applied Slice 0C least-privilege `service_role` grants do not include `DELETE`, access to `private.*`, or a custom onboarding SQL RPC:
1. Payloads are validated completely upfront before any write begins.
2. Mutating routes accept an `Idempotency-Key` header (`^[A-Za-z0-9:_-]{16,128}$`). `CloudManagerPortal` binds each draft key to the canonical JSON fingerprint of the pending payload so double-clicks and retries after transient failures reuse the exact same key; changing the payload with a reused key returns `409 IDEMPOTENCY_KEY_REUSED`.
3. `api/_lib/managerService.ts` layers an in-process single-flight promise lock and bounded 10-minute replay cache over durable SHA-256 `requestKeyHash` and `payloadHash` markers inside append-only `public.audit_logs.metadata` (no PII or secrets logged).
4. If onboarding stops mid-flight (for example after creating the business or store), `POST /api/manager/onboarding` returns a structured error carrying `{ retryable, recovery: { stepFailed, completedSteps, retryable } }`. Retrying resumes from the incomplete entity without duplicating already-created rows, returning `recovered: true` when finishing partial work or `replayed: true` (HTTP `200`) once `onboarding.completed` exists.

*Follow-up option:* When the next schema migration is scheduled, adding a single `SECURITY DEFINER` PostgreSQL onboarding RPC can promote initial onboarding from idempotent forward-recovery to single-transaction atomic rollback.

## 4. Non-Authoritative Local Preview Separation
- When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured, `App.tsx` opens `CloudManagerPortal` by default and sets `document.documentElement.dataset.workspaceAuthority = 'cloud-authoritative'`. It does not read or overwrite local demo `localStorage` state in that mode, nor does it fall back to local demo data when the backend returns an error (`503`, `401`, network failure).
- Users may explicitly click **Open local demo workspace** to view the existing register screens with a visible non-authoritative banner and a **Return to Manager Account** action. Signing in as a cloud manager automatically exits local preview.
- When `VITE_SUPABASE_*` variables are absent (such as isolated offline local builds), `workspaceAuthority` is set to `local-non-authoritative` and persisted browser state carries `authoritative: false`.

## 5. Security Controls
- **Server-verified identity only:** Every `/api/manager/*` route verifies `Authorization: Bearer <token>` remotely via `auth.getUser(token)` and requires a non-empty `email_confirmed_at`. Tokens in query parameters are rejected.
- **No trusted client privilege fields:** Client-supplied `id`, `userId`, `uid`, `managerId`, `ownerId`, `ownerManagerId`, `role`, `status`, `membershipStatus`, `email`, `emailVerified`, `emailConfirmedAt`, `authProvider`, unknown keys, secret keys, and PIN fields are rejected with `400`.
- **Cross-tenant & lifecycle checks:** Because server writes use the privileged key, `api/_lib/dataAccess.ts` verifies active `public.business_memberships` status, `owner` role for mutations, `(businessId, storeId)` parent-child linkage (`403 FORBIDDEN`), and active parent status (`409 RESOURCE_ARCHIVED`) before every scoped query/write.
- **Least-privilege boundaries:** Browser code uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. `SUPABASE_SECRET_KEY` stays strictly server-side, routes fail closed with `503` when unconfigured, and Slice 0A HTTP security headers + explicit origin allowlisting (with `Idempotency-Key` allowed on Slice 1 endpoints) remain enforced.
- **Zero PIN / worker credential leakage:** No PIN inputs, hashes, salts, or worker sessions are accepted or returned in Slice 1.

## 6. Environment Variables
Frontend (public, browser-safe):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_API_BASE_URL` (optional; defaults to same-origin)

Backend (server-only, never prefixed with `VITE_`):
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `CORS_ORIGIN` (optional comma-separated explicit origin allowlist for cross-origin deployments)

## 7. Known Remaining Blockers
1. **Runtime environment variables not populated in this container:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` are currently unset, so `/api/manager/*` fails closed with `503` and the live privileged two-manager CRUD test block is skipped until configured.
2. **Google OAuth disabled on live Supabase project:** Live probe of `/auth/v1/settings` returns `external.google: false`. Enable Google provider credentials in Supabase Dashboard before testing Google login end-to-end.
3. **Single-transaction rollback vs. forward recovery:** Current onboarding uses audit-log-backed idempotent resume to avoid touching the frozen Slice 0C migrations; true rollback requires a future migration introducing a dedicated SQL RPC.
4. **GitHub sync:** This container workspace has no `.git` directory, so syncing changes to GitHub `main` must be triggered from the AI Studio workspace UI.
