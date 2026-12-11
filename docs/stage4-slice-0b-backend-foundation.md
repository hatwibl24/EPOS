# Stage 4 – Slice 0B: Backend Foundation (Starter Tier)

## 1. Provisioned Firebase Project

- **Project ID:** `gen-lang-client-0929446248`
- **Project Type:** Google-hosted AI Studio Starter Tier (no Cloud Billing account, no IAM role management)
- **Firestore Database ID:** `ai-studio-epos-20bffde8-e44d-435c-bc4e-4adf1fa17a74` (Firestore Enterprise Edition, free tier)
- **Authentication Provider Provisioned:** Google Sign-In (`signInWithPopup`)
- **Client Config File:** `firebase-applet-config.json` (contains public Firebase web SDK identifiers only — never Admin secrets)
- **Billing / Blaze Status:** **Not upgraded, no billing activated, zero paid services enabled.**

## 2. Starter Tier Architecture Support Matrix

### A. Secure and Supported on Starter Tier

| Capability | Implementation | Security Boundary |
| --- | --- | --- |
| Manager sign-in with Google | Firebase Auth client SDK (`signInWithPopup`) in `src/lib/firebaseAuthService.ts` | Google-issued, Firebase-signed ID tokens managed in SDK memory (never stored in custom `localStorage`/`IndexedDB` keys or AI contexts) |
| Server-side Firebase ID token verification | `firebase-admin/auth` `verifyIdToken(token)` (without `checkRevoked: true`) initialized with `projectId` only in `api/_lib/firebaseAuth.ts` | Signature, expiry, audience, and issuer verified using Google public keys — **no IAM required** |
| Protected backend session endpoint | `api/auth/session.ts` (`GET`, `POST`, `OPTIONS`), mounted identically in `server.ts` | Slice 0A origin allowlist & security headers + `requireAuthenticatedManager()` (`email_verified === true`) + strict JSON/key/privilege/secret validation |
| Private manager foundation profile (`/managers/{uid}`) | Client SDK `src/lib/firebaseFoundationRepo.ts` + `firestore.rules` | Owner-only `get`, `list: false`, fixed `role == 'manager'`, email locked to verified token email, server timestamps |
| Manager-owned store & branch foundation (`/stores/{storeId}`, `/stores/{storeId}/branches/{branchId}`) | Client SDK `src/lib/firebaseFoundationRepo.ts` + `firestore.rules` | Verified owner scoping (`ownerUid == request.auth.uid`), parent store Master Gate lookup on branches, bounded queries (`limit`), terminal `archived` lock, `delete: false` |
| Strict default-deny for all other collections | `match /{document=**} { allow read, write: if false; }` at the top of `firestore.rules` | Blocks all unimplemented collections (`workers`, `workerSecrets`, `products`, `inventory`, `sales`, `shifts`, `refunds`, `expenses`, `customers`, `itemRequests`, `auditLogs`, `aiSessions`, `test/connection`) |
| Shared request validation & safe error serialization | `api/_lib/validation.ts`, `api/_lib/errors.ts`, `src/lib/firebaseValidation.ts` | Verbatim limits matching `firebase-blueprint.json`; rejects unknown keys, privilege escalation fields (`role`, `isAdmin`, `ownerUid`, etc.), and secret/PIN fields |

### B. Blocked on Starter Tier (Require a Future User-Owned Google Cloud Project)

On a Google-hosted Starter Tier project, server-side code runs as an AI Studio service account that cannot be granted IAM roles, and no Cloud Billing account is attached. The following operations are **intentionally NOT implemented** and fail closed (`501 STARTER_TIER_IAM_UNAVAILABLE` in `api/_lib/firebaseAuth.ts` / `api/_lib/dataAccess.ts`):

1. **Server-side Firestore reads/writes (`firebase-admin/firestore`)**: Requires IAM role `roles/datastore.user` (or `roles/datastore.viewer`).
2. **Firebase Auth user management (`getUser()`, `createUser()`, `setCustomUserClaims()`)**: Requires IAM role `roles/firebaseauth.admin` (or `roles/firebaseauth.viewer`).
3. **Immediate token revocation checks (`verifyIdToken(token, true)`)**: Calls the Firebase Auth backend and requires `roles/firebaseauth.viewer`. (Standard signature and 1-hour expiry checks work today via `verifyIdToken(token)`.)
4. **Shared-till worker PIN hashing, verification, and server-enforced 5-attempt lockout**: PIN hashes/salts and failed-attempt counters must reside in server-only Firestore documents unreachable by clients, verified via trusted server API endpoints. Never verify or store worker PIN hashes directly from unauthenticated browser clients.
5. **Manager PIN unlock / reset API and Assistant Manager backend session issuance**: Requires trusted server-side Firestore + Auth/session handling.
6. **Business-critical atomic server transactions (checkout, inventory stock deduction, void/refund approval, shift close cash-up, offline sale reconciliation & stock-conflict resolution)**: Require trusted server-side database writes and authoritative validation to prevent price tampering, duplicate offline submissions, or negative-stock race conditions.
7. **Re-enabling the AI Management Assistant (`/api/ai/ma-chat`)**: Remains unconditionally fail-closed (`503 AI_ASSISTANT_DISABLED`) until the backend can read verified tenant-scoped Firestore context on the server.
8. **Firebase Storage for optional worker profile photographs**: Newly created Firebase projects require the Blaze plan to provision default Cloud Storage buckets (not enabled in Slice 0B).

## 3. Migration Path to a User-Owned Project (No Redesign Required)

When you are ready to unlock server-side Firestore, worker PIN authentication, atomic checkout/inventory APIs, and Storage:

1. **Upgrade ("grow out") `gen-lang-client-0929446248`** to a standard user-owned Google Cloud project (attaching a Cloud Billing account) via the Google Cloud Console (`https://console.cloud.google.com/welcome`; see `https://docs.cloud.google.com/docs/starter-tier`), **or** provision a separate user-owned Firebase project and update `firebase-applet-config.json`.
2. **Grant least-privilege IAM roles** to the runtime service account (never Owner or Editor):
   - `roles/datastore.user` for server-side Firestore reads/writes.
   - `roles/firebaseauth.viewer` for `verifyIdToken(token, true)` revocation checks (or `roles/firebaseauth.admin` only if managing Auth users server-side).
   - For Vercel hosting outside Google Cloud, use Workload Identity Federation / short-lived credentials configured purely in server-side project settings (never commit service account keys or expose them with `VITE_`).
3. **Swap the server repository implementation**: Replace `createStarterTierServerRepository()` in `api/_lib/dataAccess.ts` with an implementation calling `getFirestore(app, firestoreDatabaseId)` conforming to the existing `FoundationDataRepository` interface.
4. **Preserve existing contracts**: UI components, `firebase-blueprint.json`, `firestore.rules`, `api/_lib/httpSecurity.ts`, `api/_lib/errors.ts`, `api/_lib/validation.ts`, and `/api/auth/session` remain intact without rewriting the frontend.

## 4. Environment Variables

- `FIREBASE_PROJECT_ID` *(optional, non-secret)*: Public fallback project ID matching `firebase-applet-config.json` (`gen-lang-client-0929446248`), used only for server-side `verifyIdToken(token)` if the JSON file is absent from a serverless bundle.
- `CORS_ORIGIN` *(optional)*: Explicit comma-separated HTTP/HTTPS browser origins for cross-origin API calls. Leave blank for exact same-origin mode. Wildcards (`*`) are ignored.
- `TRUST_PROXY` *(optional, default `false`)*: Set to `true` only behind a trusted reverse proxy rewriting `X-Forwarded-Host`/`X-Forwarded-Proto`. Vercel sets `VERCEL=1` automatically.
- `VITE_API_BASE_URL` *(optional)*: Set only when frontend and `/api/*` are deployed on separate origins.
- `GEMINI_API_KEY` / `GEMINI_MODEL` *(server-side secret / config)*: Unused while `/api/ai/ma-chat` returns `503`.
- `PORT` *(optional, default `3000`)*: Local Express server port.

No Firebase Admin private key or service account JSON variable is defined or accepted.

## 5. Free-Tier Quotas, Billing & Blaze Plan Requirements

| Service / Feature | Plan | Estimated Cost / Free-Tier Quota | Enabled in Slice 0B? |
| --- | --- | --- | --- |
| Firebase Authentication (Google / Email-Password) | Spark / Free tier | **$0** up to 50,000 monthly active users | Google Sign-In enabled |
| Cloud Firestore (Enterprise Edition, AI Studio free tier) | Free tier (resets midnight Pacific) | **$0** up to 50k read units/day (4 KiB scans), 40k write units/day (1 KiB docs + index entries), 50k real-time update units/day. Pricing ref: `https://firebase.google.com/pricing#cloud-firestore` | Yes |
| Vercel Hosting + Serverless Functions (`/api/*`) | Hobby (existing) | **$0** within existing Vercel Hobby plan limits | Yes |
| Upgrading Starter Tier to a user-owned Google Cloud project (for Admin SDK IAM) | Blaze (pay-as-you-go) | Cloud Billing account required; free-tier allowances still apply, usage above free tier billed per Google Cloud/Firestore rates | **No** |
| Firebase Storage (optional worker profile photos) | Blaze required on new Firebase projects | Pay-as-you-go beyond applicable free-tier allowance (approx. $0.026/GB-month stored, $0.12/GB egress in standard regions — confirm on Firebase pricing before enabling) | **No** |
| Cloud Functions / Secret Manager / SMS phone Auth | Blaze | Not required because APIs run on Vercel / Express and phone SMS OTP is not used | **No** |

*Quota note:* For small retail POS pilots, Firestore usage typically stays well within daily free-tier limits when queries remain bounded (`limit(...)`) and real-time listeners are reserved for active views. If the daily free-tier cap is ever exceeded, Firestore returns `"Quota exceeded."` and resets after midnight Pacific time.

## 6. Manual Firebase Console Steps Still Required

1. **Authorized domains for Vercel deployment:** In Firebase Console → Authentication → Settings → Authorized domains for `gen-lang-client-0929446248`, add your production `.vercel.app` domain (and any custom domain) before using Google Sign-In live on Vercel.
2. **Review deployed Firestore security rules:** Inspect the deployed rules in Firebase Console → Firestore Database (`ai-studio-epos-20bffde8-e44d-435c-bc4e-4adf1fa17a74`) → Rules and verify they match `firestore.rules` in this repository.
3. **Optional Email/Password provider (for a future slice):** Only Google Sign-In is enabled automatically during setup. If you also want managers to register/sign in with Email & Password in Slice 1, enable **Email/Password** in Firebase Console → Authentication → Sign-in method (and keep email verification mandatory).
4. **Vercel `CORS_ORIGIN`:** Leave blank if frontend and `/api/*` share the same `.vercel.app` domain; otherwise list the exact HTTPS origin(s). Never set `*`.
5. **Firebase Emulator rules testing in CI:** Run `@firebase/rules-unit-testing` against the Firestore emulator in CI (where Java is installed) before opening the app to live merchant accounts.

## 7. `src/components/ReceiptModal.tsx` Hardening (Completed During Slice 0B Final Verification)

The hardening items carried forward from the Slice 0A audit have been implemented without changing visual receipt, print, or sharing workflows:

1. **Shared null-safe escaping & restrictive CSP (`src/utils/htmlEscape.ts`):** Extracted `escapeHtml(value: unknown): string` and `PRINT_DOCUMENT_CSP` (`default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; object-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';`) and reused both in `src/utils/receiptPrint.ts` (`ReceiptModal.tsx`) and `src/components/ShiftViews.tsx`.
2. **Pure, guarded printable receipt builder (`src/utils/receiptPrint.ts`):** Added `<meta http-equiv="Content-Security-Policy" ... />` to the printable receipt document, escaped all interpolated fields (including `vatPct`), and extracted `buildReceiptPlainText` for WhatsApp, SMS (`encodeURIComponent`), and clipboard copying.
3. **Strict VAT validation:** `normalizeVatRate` rejects non-boolean flags and malformed/non-finite numeric values (`NaN`, `Infinity`, `-Infinity`, negative numbers, non-numbers), clamps valid percentages to `[0, 100]`, and rounds to at most 2 decimal places; `calculateIncludedVat` guards finite ranges before calculating tax.
4. **Status & missing-field guards:** `normalizeReceiptStatus`, `safeFiniteNumber`, `safeText`, `normalizeCurrency`, `getSafeSplitPayments`, and `getSafeReceiptTotals` guard both the printable HTML template and React preview (`ReceiptPaperContent`) against missing or unexpected runtime values.
5. **Automated coverage:** `tests/e2e/security-containment.spec.ts` tests both the pure receipt builders (untrusted markup across every interpolated field, CSP directives, malformed VAT rates, and missing/non-string runtime fields) and the live browser `ReceiptModal` printable `iframe[title="Printable Receipt"]` document.
6. **Future reminder:** If per-refund line items (`rf.reason`, `rf.approvedByName`, `rf.method`) are added to `buildReceiptHtml` in a later slice, continue routing every interpolated value through `escapeHtml`.

## 8. Slice 0B Non-Goals & Deferred Work

- Existing localStorage POS demo/test data is untouched and will **not** be migrated.
- Existing cashier, checkout, inventory, receipt, shift, and manager UI screens are untouched (Slice 1+ scope).
- Worker PIN authentication and shared-till profile selection are **not** implemented yet.
- `/api/ai/ma-chat` remains disabled (`503`) and `/api/ai/ma-overview` remains deleted (`404`).
- `xlsx@0.18.5` remains deferred until a dedicated dependency update slice is approved.
