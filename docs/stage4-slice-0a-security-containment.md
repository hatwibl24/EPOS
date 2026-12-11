# Stage 4 – Slice 0A: Security Containment

## Summary

Slice 0A resolves the pre-backend security containment issues identified during the Stage 4 architecture readiness review without introducing new packages, paid services, Firebase provisioning, or database migrations.

## Scope & Changes

### Deleted
- `api/ai/ma-overview.ts` — Removed the unused, unauthenticated analytics overview endpoint.

### Added
- `api/_lib/httpSecurity.ts` — Shared zero-dependency HTTP security utility for Express and Vercel serverless API routes:
  - Enforces an explicit `CORS_ORIGIN` comma-separated allowlist (normalizes HTTP/HTTPS origins only; ignores wildcards such as `*`, malformed URLs, credentials, paths, and `null`).
  - Allows exact same-origin browser requests using `Host` (honoring `X-Forwarded-Host` and `X-Forwarded-Proto` only when `VERCEL === '1'` or `TRUST_PROXY === 'true'`).
  - Rejects unapproved `Origin` headers with HTTP `403` and emits no `Access-Control-Allow-Origin` header.
  - Emits defensive JSON API headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, `Permissions-Policy`, `Cross-Origin-Resource-Policy`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and `Vary: Origin`).
  - Handles `OPTIONS` preflight requests with HTTP `204` and disallowed HTTP methods with HTTP `405` and an `Allow` header.
  - Explicitly documents that CORS is a browser-enforced boundary only and **not** authentication or authorization.
- `tests/e2e/security-containment.spec.ts` — Automated Playwright verification suite covering API removal, fail-closed AI responses, strict origin rejection, sanitized health responses, unavailable AI dialog UI, shift report HTML escaping, and simulated Google signup email integrity.
- `docs/stage4-slice-0a-security-containment.md` — Slice documentation of completed work, manual setup notes, and remaining Stage 4 slices.

### Modified
- `api/ai/ma-chat.ts`
  - Uses `enforceApiSecurity` with `POST, OPTIONS`.
  - Fails closed unconditionally with HTTP `503` (`code: 'AI_ASSISTANT_DISABLED'`) even for approved same-origin requests or requests omitting `Origin`, ensuring CORS cannot act as authentication and no unauthenticated AI calls can execute.
  - Removes runtime model invocation and arbitrary raw `contents` passthrough.
  - Removes `pin` properties and requirements from `add_worker` and `assign_assistant_manager` tool schemas (`managerTools`).
  - Exports strengthened recursive payload filtering (`sanitizeAiPayload`, `isSensitiveFieldName`) and inline text redaction (`redactSensitiveText`) covering PINs, PIN hashes/salts, passwords, tokens, API keys, cookies, authorization headers, OTPs, and secrets with depth and circular-reference guards.
- `api/health.ts`
  - Uses `enforceApiSecurity` with `GET, OPTIONS`.
  - Returns a minimal status response (`{ ok: true, status: 'ok', aiStatus: 'disabled' }`) with no model name, API key configuration details, or internal stack traces.
- `server.ts`
  - Disables the `X-Powered-By` response header (`app.disable('x-powered-by')`).
  - Removes the `maOverviewHandler` import and `/api/ai/ma-overview` route mount.
  - Applies shared API security headers to unmatched `/api/*` `404` responses.
- `src/components/FloatingManagerAiChat.tsx`
  - Clearly informs managers that the AI Management Assistant is temporarily unavailable while authenticated manager sessions and server-backed store data are implemented.
  - Disables chat input, submission, quick prompts, and nudge submission actions (while retaining local, read-only Smart Nudges derived from current browser state).
  - Handles HTTP `503` / `AI_ASSISTANT_DISABLED` cleanly without raw `contents` passthrough.
  - Removes all client-side PIN acceptance, sequential PIN generation, worker PIN copying, and `'1001'` fallback values by blocking `add_worker` and `assign_assistant_manager` mutations inside the AI tool dispatcher in favor of Manager Team settings.
  - Strips Assistant Manager contact strings from `fullStoreContext`.
- `src/components/ShiftViews.tsx`
  - Escapes all interpolated shift fields inside the printable shift report HTML (`branchName`, `workerName`, timestamps, status, formatted currency values, and `closeNote`).
  - Adds a restrictive `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline';">` tag inside the printable shift report HTML as defense in depth against script execution (without triggering Chromium console errors on `about:srcdoc`).
- `src/components/ManagerSetupScreen.tsx`
  - Binds the simulated Google signup mode to a stored `googleVerifiedEmail` value and marks `#mgr-email` `readOnly` while that lock is active.
  - Dynamically derives `hasLockedGoogleEmail` from an exact normalized match between the current email field and `googleVerifiedEmail`.
  - Immediately clears the Google signup lock and restores the full 5-step flow (including Phase 4 email verification) if the email diverges or when the user chooses **Use standard email verification instead**.
  - **Security note:** This is a client-side workflow-integrity guard only. Real identity verification and email ownership checks will be enforced server-side with Firebase Authentication in a later Stage 4 slice.
- `.env.example`
  - Replaces `CORS_ORIGIN=*` with an empty explicit allowlist (`CORS_ORIGIN=`), notes that wildcards are ignored and CORS is not authentication, documents `TRUST_PROXY=false`, and notes that `/api/ai/ma-chat` intentionally returns HTTP `503` during Slice 0A.

## Security Boundary Notes

- Frontend-only controls (such as client-side email locking in simulated Google signup, disabled UI buttons in the AI chat drawer, and client-side tool guards) do **not** provide real authentication or authorization; enforcement lives on the server (unconditional `503` on `/api/ai/ma-chat`, `404` on `/api/ai/ma-overview`, and strict `Origin` rejection on API endpoints).
- CORS allowlisting protects browsers against unauthorized cross-origin reads/requests but is never used in place of session verification.
- Existing demo/test data stored in browser `localStorage` is untouched in Slice 0A and will eventually be discarded; no real-business-data migration pipeline is being built.

## Manual Deployment Configuration Required

1. **Vercel `CORS_ORIGIN`:** Leave empty if the frontend and `/api/*` routes are served strictly from the same `.vercel.app` domain, or set it to the exact comma-separated HTTPS origin(s) (for example, `https://your-project.vercel.app`) if called cross-origin. Never set `CORS_ORIGIN=*`.
2. **Gemini API Key Controls:** Until the AI assistant returns behind verified manager authentication, keep billing/quota caps active on `GEMINI_API_KEY` (or temporarily unset it in production Vercel environment variables if desired). Note `/api/ai/ma-chat` already returns HTTP `503` without invoking Gemini.
3. **Reverse Proxy Header Trust:** Vercel sets `VERCEL=1` automatically. If hosting `server.ts` elsewhere behind a trusted reverse proxy that overwrites `X-Forwarded-Host` and `X-Forwarded-Proto`, set `TRUST_PROXY=true`; otherwise leave `TRUST_PROXY=false`.

## Outstanding Stage 4 Work (Not Started in Slice 0A)

- **Firebase Setup & Foundation (next approved slice):** Provision Firebase Authentication, Cloud Firestore (default-deny security rules), Firebase Storage for optional worker profile photos, and Firebase Admin SDK server utilities.
- **Manager Authentication:** Replace local manager signup/login and simulated Google signup with verified Firebase Authentication sessions.
- **Shared-Till Store, Branch & Worker Selection:** Store/branch picker remembering the previously selected branch, worker profile cards with default avatars, store-wide unique hashed PINs, temporary server-enforced lockout after 5 failed attempts, manager unlock/reset workflow, 3-minute inactivity lock, and cart-safe Switch Person.
- **Multi-User Business Data & RBAC:** Move products, stock, shifts, sales, refunds, expenses, customer requests, credit tabs, and Assistant Manager workflows to Firestore with server-validated API endpoints.
- **Offline Queue (IndexedDB):** Durable offline cash sale queue for already-authenticated workers with duplicate prevention and manager stock-conflict resolution (no offline login or offline lock-screen unlock).
- **Re-Enabling AI Management Assistant:** Restore `/api/ai/ma-chat` strictly behind verified manager authentication, server-derived Firestore store context, and sanitized non-PIN tool actions.
- **Dependency Maintenance:** Upgrading `xlsx@0.18.5` (deferred until package changes are explicitly approved).
