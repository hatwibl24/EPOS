# Messages for ChatGPT (Supabase database work)

> **Status (2026-12-13):** Claude now has direct Supabase access and has applied prompts 2, 4, 5, 6 and 7 itself
> (migrations `202612130002`, `202612140001`–`202612140005`, verified by `supabase/verification/slice2_verification.sql`: 22/22 passed).
> Only **Prompt 3** (Auth settings, SMTP, Google, templates) still needs doing — in the Supabase dashboard. ChatGPT is no longer needed.

Send these **one at a time, in order**. After each one, paste ChatGPT's reply (and any SQL it gives back) to Claude, so the SQL is saved in the repo under `supabase/migrations/`.

Before sending, replace `<YOUR-VERCEL-DOMAIN>` with your live site address.

---

## Prompt 1 — Ground rules

```
You are the database engineer for a retail Point of Sale app. Code: GitHub repo hatwibl24/epos (public). Database: Supabase project "pos-production", ref hwakghfquonfknmswsxy, region eu-west-1. Claude writes the app and the Node API (Vercel functions in /api); you own the Supabase side.

Rules for everything I send:
1. Every schema change is a migration file. Use the exact file names I give. Before running, show me the SQL. After running, give me the full file content as one SQL block so it can be committed to supabase/migrations/.
2. Copy the conventions of supabase/migrations/202612130001_slice1_manager_pin_credentials.sql exactly:
   - server-only tables live in schema private, with REVOKE ALL FROM PUBLIC, anon, authenticated, service_role; ENABLE + FORCE ROW LEVEL SECURITY; no policies.
   - every function is in schema public, LANGUAGE plpgsql, SECURITY DEFINER, SET search_path = '', fully schema-qualified names inside, RETURNS jsonb, OWNER TO postgres, REVOKE ALL FROM PUBLIC, anon, authenticated, service_role, then GRANT EXECUTE TO service_role only.
   - validation errors: RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: <message>' USING ERRCODE = 'check_violation'. Not-found: 'SLICE2_NOT_FOUND: <message>' USING ERRCODE = 'no_data_found'. Permission: 'SLICE2_FORBIDDEN: <message>' USING ERRCODE = 'insufficient_privilege'. Conflicts: 'SLICE2_CONFLICT: <message>' USING ERRCODE = 'unique_violation'.
   - every write that changes business data inserts a row into public.audit_logs like the slice1 functions do.
3. Never store a plaintext PIN, password, code or token. Only hashes. PIN hashing (scrypt) and token generation happen in the Node server; SQL only stores and compares what it is given.
4. Do not drop, rename or alter existing tables, columns or functions unless my message says so explicitly.
5. Never paste secret keys (service role / sb_secret / database password) into chat.
6. After each task reply with: what you ran, success or failure, and the SQL file block.
Reply "ready" if you understand.
```

---

## Prompt 2 — Apply the pending manager PIN migration

```
Apply supabase/migrations/202612130001_slice1_manager_pin_credentials.sql from hatwibl24/epos to pos-production exactly as written (do not edit it). Then run every check in supabase/verification/slice1_manager_pin_verification.sql and report pass/fail per check. Confirm private.manager_pin_credentials exists and that anon and authenticated cannot read it or execute the slice1_*_manager_pin_* functions. No SQL block needed; it is already in the repo.
```

---

## Prompt 3 — Auth settings, email codes, SMTP, Google, templates

```
Configure Supabase Auth for production. Use the dashboard or Management API.

A. URLs
- Site URL: https://<YOUR-VERCEL-DOMAIN>
- Redirect URL allow list: https://<YOUR-VERCEL-DOMAIN>/**  and  http://localhost:3000/**

B. Email provider
- Enable email provider: ON
- Confirm email: ON
- Secure email change: ON (the code goes to the CURRENT email as well as the new one)
- Secure password change: ON
- Email OTP length: 6
- Email OTP expiration: 600 seconds
- Minimum password length: 8, require letters and digits

C. Google provider
- Enable Google. Tell me the exact "Authorized redirect URI" to paste into Google Cloud Console (the Supabase /auth/v1/callback URL). Ask me for the Google Client ID and Secret; do not invent them, and do not echo the secret back.

D. Custom SMTP (required: the built-in sender only reaches project team members)
- Provider: Resend. Sender name: Point of Sale. Sender address: no-reply@<my domain>.
- Tell me exactly which values to copy from Resend (host smtp.resend.com, port 465, username "resend", password = a Resend API key) and where they go. I will paste the key myself.
- After SMTP works, set the email rate limit to 60 per hour.

E. Email templates: paste the HTML files from hatwibl24/epos supabase/email-templates/ exactly as they are:
- Confirm signup        -> confirm-signup.html     subject: Your verification code
- Magic Link            -> magic-link.html         subject: New device sign-in code
- Change Email Address  -> change-email.html       subject: Confirm your email change
- Reset Password        -> reset-password.html     subject: Reset your password
- Reauthentication      -> reauthentication.html   subject: Your security code
The app uses the 6-digit {{ .Token }} in these emails for: sign-up verification, new-device sign-in, and email change. Make sure each template keeps {{ .Token }}.

F. Send a test signup to an address I give you and confirm the email arrives with a 6-digit code.
Report A–F as done / needs my input.
```

---

## Prompt 4 — Migration 202612140001_slice2_rate_limits.sql

```
Create migration supabase/migrations/202612140001_slice2_rate_limits.sql:

1. Table private.api_rate_limits
   - bucket_key text PRIMARY KEY, CHECK char_length(bucket_key) BETWEEN 3 AND 200
   - window_started_at timestamptz NOT NULL DEFAULT now()
   - hit_count integer NOT NULL DEFAULT 0 CHECK (hit_count BETWEEN 0 AND 1000000)
   - updated_at timestamptz NOT NULL DEFAULT now()
   - index on (updated_at)
   - private-table rules from Prompt 1.

2. Function public.slice2_hit_rate_limit(p_bucket_key text, p_max integer, p_window_seconds integer) RETURNS jsonb
   - validate: p_bucket_key 3–200 chars, p_max 1–10000, p_window_seconds 1–86400.
   - atomically (INSERT ... ON CONFLICT DO UPDATE, or SELECT ... FOR UPDATE): if now() >= window_started_at + window, reset window_started_at = now(), hit_count = 1; else hit_count = hit_count + 1.
   - return {"allowed": hit_count <= p_max, "remaining": greatest(p_max - hit_count, 0), "retryAfterSeconds": seconds until the window ends when not allowed, else 0}.

3. Function public.slice2_purge_rate_limits(p_older_than_seconds integer DEFAULT 86400) RETURNS jsonb: deletes rows whose updated_at is older than that; returns {"deleted": n}.

Grants per Prompt 1. Return the SQL block.
```

---

## Prompt 5 — Migration 202612140002_slice2_manager_trusted_devices.sql

```
Create migration supabase/migrations/202612140002_slice2_manager_trusted_devices.sql.

Purpose: a manager signs in with email + password. On a device we have never seen, the app emails a 6-digit code (sent and checked by Supabase Auth, not by SQL). After the code is correct, the server creates a random device token, keeps it on the device, and stores only its SHA-256 hash here. Manager API calls from devices not in this table are refused.

1. Table private.manager_trusted_devices
   - id uuid PRIMARY KEY DEFAULT gen_random_uuid()
   - manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT
   - device_token_hash text NOT NULL UNIQUE, CHECK (device_token_hash ~ '^[a-f0-9]{64}$')
   - device_label text NULL, CHECK (device_label IS NULL OR char_length(device_label) <= 120)
   - created_at timestamptz NOT NULL DEFAULT now()
   - last_seen_at timestamptz NOT NULL DEFAULT now()
   - revoked_at timestamptz NULL
   - index manager_trusted_devices_active_idx ON (manager_id) WHERE revoked_at IS NULL
   - private-table rules from Prompt 1.

2. public.slice2_trust_manager_device(p_manager_id uuid, p_device_token_hash text, p_device_label text) RETURNS jsonb
   - validate the hash format; manager must exist in public.managers.
   - insert the row. If the manager now has more than 20 non-revoked devices, set revoked_at = now() on the oldest by last_seen_at until 20 remain.
   - audit_logs: actor_type 'manager', action 'manager.device_trusted', entity_type 'manager_device', entity_id = new id. business_id: use the manager's first active business from public.business_memberships; if the manager has none yet, skip the audit row.
   - return {"deviceId", "createdAt"}.

3. public.slice2_check_manager_device(p_manager_id uuid, p_device_token_hash text) RETURNS jsonb
   - returns {"trusted": true, "deviceId"} only if a row matches manager_id + hash with revoked_at IS NULL; also sets last_seen_at = now() (at most once per minute). Otherwise {"trusted": false}.

4. public.slice2_list_manager_devices(p_manager_id uuid) RETURNS jsonb
   - array of {"deviceId", "label", "createdAt", "lastSeenAt"} for non-revoked devices, newest last_seen first. Never return the hash.

5. public.slice2_revoke_manager_device(p_manager_id uuid, p_device_id uuid) RETURNS jsonb
   - sets revoked_at = now() only if the device belongs to that manager; SLICE2_NOT_FOUND otherwise. Audit 'manager.device_revoked'. Returns {"revoked": true}.

6. public.slice2_sync_manager_email(p_manager_id uuid, p_email text) RETURNS jsonb
   - called by the server after Supabase Auth confirms an email change. Validate email (lowercased, trimmed, 3–254 chars, contains @). Update public.managers.email (normalized the same way the slice1 code normalizes it) and updated_at. Audit 'manager.email_changed' with metadata {"previous_domain", "new_domain"} only (no full addresses). Returns {"email"}.

Grants per Prompt 1. Also write supabase/verification/slice2_manager_devices_verification.sql with checks that: anon/authenticated cannot select the table or execute the functions; an invalid hash is rejected; the 21st device revokes the oldest; revoke of another manager's device fails. Return both SQL blocks.
```

---

## Prompt 6 — Migration 202612140003_slice2_workers.sql

```
Create migration supabase/migrations/202612140003_slice2_workers.sql.

Purpose: shop staff (cashiers and assistant managers) move from the browser into the database. Managers create and edit them; staff never sign up themselves. A worker signs in on ANY device: shop name + location -> list of staff at that branch -> tap own name -> 4-digit PIN. Because the person is picked first, PINs do NOT need to be unique.

STEP 0 (safety): private.worker_pin_credentials and private.worker_sessions were created in slice 0C but never used. Check both have 0 rows. If either has rows, STOP and tell me. If both are empty: DROP TABLE private.worker_sessions; DROP TABLE private.worker_pin_credentials; (they are recreated below in a new shape).

1. Table public.workers
   - id uuid PRIMARY KEY DEFAULT gen_random_uuid()
   - business_id uuid NOT NULL, store_id uuid NOT NULL, branch_id uuid NOT NULL
   - CONSTRAINT workers_branch_fkey FOREIGN KEY (branch_id, store_id, business_id) REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
   - full_name text NOT NULL, CHECK char_length(btrim(full_name)) BETWEEN 1 AND 120
   - role text NOT NULL, CHECK (role IN ('cashier', 'assistant_manager'))
   - status text NOT NULL DEFAULT 'active', CHECK (status IN ('active', 'suspended', 'archived'))
   - contact text NULL, CHECK (contact IS NULL OR char_length(contact) <= 160)
   - created_by_manager_id uuid NOT NULL REFERENCES public.managers(id) ON DELETE RESTRICT
   - created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now() (+ the same updated_at trigger other tables use)
   - UNIQUE INDEX workers_branch_name_active_uidx ON (branch_id, lower(btrim(full_name))) WHERE status <> 'archived'   (two people with the same name in one branch would be confusing in the picker)
   - INDEX workers_branch_status_idx ON (branch_id, status)
   - RLS ENABLED. One policy workers_select_members: FOR SELECT TO authenticated USING the signed-in user (auth.uid()) is an active member of business_id in public.business_memberships (copy how existing policies check membership). No insert/update/delete policies. GRANT SELECT TO authenticated only.

2. Table private.worker_pin_credentials (new shape, mirrors private.manager_pin_credentials)
   - worker_id uuid PRIMARY KEY REFERENCES public.workers(id) ON DELETE RESTRICT
   - pin_hash text NOT NULL CHECK (pin_hash ~ '^[a-f0-9]{128}$')
   - pin_salt text NOT NULL CHECK (pin_salt ~ '^[a-f0-9]{32}$')
   - hash_algorithm text NOT NULL CHECK (hash_algorithm IN ('scrypt-v1', 'scrypt-pepper-v1'))
   - failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 1000)
   - locked_until timestamptz NULL
   - attempt_window_started_at timestamptz NOT NULL DEFAULT now()
   - attempt_window_count integer NOT NULL DEFAULT 0 CHECK (attempt_window_count BETWEEN 0 AND 10000)
   - created_at, updated_at timestamptz NOT NULL DEFAULT now()
   - private-table rules.

3. Manager-side functions (server passes the verified manager id; every one must check that p_manager_id is an active member of the worker's/branch's business in public.business_memberships, else SLICE2_FORBIDDEN):
   a. public.slice2_create_worker(p_manager_id uuid, p_branch_id uuid, p_full_name text, p_role text, p_contact text, p_pin_hash text, p_pin_salt text, p_hash_algorithm text) RETURNS jsonb
      - look up store_id and business_id from public.branches (branch must be status 'active').
      - insert public.workers + private.worker_pin_credentials in one transaction. Duplicate active name in the branch -> SLICE2_CONFLICT 'A staff member with this name already works at this branch.'
      - audit 'worker.created' (metadata: role, branch_id; never the PIN).
      - return the worker as {"id","businessId","storeId","branchId","fullName","role","status","contact","createdAt"}.
   b. public.slice2_update_worker(p_manager_id uuid, p_worker_id uuid, p_full_name text, p_role text, p_status text, p_contact text) RETURNS jsonb
      - any NULL parameter means "leave unchanged". Same duplicate-name rule. Audit 'worker.updated' with which fields changed. Return the worker object.
      - when status changes to 'suspended' or 'archived', also revoke all of that worker's sessions (table from Prompt 7; if Prompt 7 is not applied yet, add this in Prompt 7 instead).
   c. public.slice2_set_worker_pin(p_manager_id uuid, p_worker_id uuid, p_pin_hash text, p_pin_salt text, p_hash_algorithm text) RETURNS jsonb
      - upsert the credential, reset failed_attempts = 0, locked_until = NULL, window counters. Audit 'worker.pin_reset'. Return {"updated": true}.
   d. public.slice2_list_workers(p_manager_id uuid, p_store_id uuid) RETURNS jsonb
      - all non-archived workers of that store (all branches), with "pinConfigured" boolean and "lockedUntil". Never hashes.

Grants per Prompt 1. Also write supabase/verification/slice2_workers_verification.sql: anon cannot select public.workers; an authenticated user who is not a member sees 0 rows; a member sees their workers; no column anywhere is named like '%pin%' in public.workers; duplicate active name is rejected; a non-member manager calling slice2_create_worker gets SLICE2_FORBIDDEN. Return both SQL blocks.
```

---

## Prompt 7 — Migration 202612140004_slice2_terminal_signin.sql

```
Create migration supabase/migrations/202612140004_slice2_terminal_signin.sql: everything a worker needs to sign in on any device, without a manager being signed in. These functions are called only by the Node server (service_role); the server rate-limits by IP using slice2_hit_rate_limit.

1. Table private.worker_sessions (new shape)
   - id uuid PRIMARY KEY DEFAULT gen_random_uuid()
   - worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE RESTRICT
   - business_id uuid NOT NULL, store_id uuid NOT NULL, branch_id uuid NOT NULL, FK (branch_id, store_id, business_id) -> public.branches(id, store_id, business_id)
   - token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$')
   - device_label text NULL CHECK (device_label IS NULL OR char_length(device_label) <= 120)
   - created_at timestamptz NOT NULL DEFAULT now(), last_activity_at timestamptz NOT NULL DEFAULT now()
   - expires_at timestamptz NOT NULL, CHECK (expires_at > created_at)
   - revoked_at timestamptz NULL
   - INDEX worker_sessions_worker_active_idx ON (worker_id) WHERE revoked_at IS NULL
   - private-table rules.

2. public.slice2_find_terminal_branch(p_shop_name text, p_location text, p_manager_name text DEFAULT NULL) RETURNS jsonb
   - normalize all inputs: lower(btrim(regexp_replace(x, '\s+', ' ', 'g'))). Shop name 1–120 chars, location 1–200, manager name optional 1–120.
   - candidates: active branches (b.status='active') of active stores (s.status='active') where (normalized b.name = shop OR normalized s.store_name = shop) AND normalized b.location = location.
   - 0 candidates -> {"status": "not_found"}
   - 1 candidate -> {"status": "found", "branch": {"branchId","branchName","location","storeId","storeName"}}
   - more than 1 and p_manager_name IS NULL -> {"status": "needs_manager_name"} (do NOT reveal how many or which)
   - more than 1 and p_manager_name given -> filter by normalized public.managers.display_name of s.owner_manager_id = manager name; then 0 -> not_found, 1 -> found, >1 -> {"status": "ambiguous"}.

3. public.slice2_list_terminal_staff(p_branch_id uuid) RETURNS jsonb
   - branch must be active, else SLICE2_NOT_FOUND.
   - array of {"workerId","fullName","role","status"} for workers of that branch with status IN ('active','suspended'), ordered active first then full_name. Only these four fields.

4. public.slice2_begin_worker_pin_verification(p_worker_id uuid, p_branch_id uuid, p_rate_limit_max integer DEFAULT 8, p_rate_limit_window_seconds integer DEFAULT 60) RETURNS jsonb
   - same behaviour as public.slice1_begin_manager_pin_verification, but for private.worker_pin_credentials, and the worker must belong to p_branch_id and have status 'active' (suspended -> SLICE2_FORBIDDEN 'Account suspended. Contact your manager.'; archived/missing -> SLICE2_NOT_FOUND).
   - returns the same snapshot shape slice1 returns (pinHash, pinSalt, hashAlgorithm, lockedUntil, retryAfterSeconds, etc.) so the Node code can share the scrypt verifier.

5. public.slice2_complete_worker_pin_verification(p_worker_id uuid, p_succeeded boolean, p_max_failed_attempts integer DEFAULT 5, p_lockout_seconds integer DEFAULT 900) RETURNS jsonb
   - same behaviour and return shape as public.slice1_complete_manager_pin_verification (verified, remainingAttempts, lockedUntil, retryAfterSeconds). Audit 'worker.pin_failed_lockout' when a lockout starts (actor_type 'cashier' or 'assistant_manager', actor_id = worker id).

6. public.slice2_create_worker_session(p_worker_id uuid, p_token_hash text, p_device_label text, p_ttl_seconds integer DEFAULT 1209600) RETURNS jsonb
   - worker must be active. TTL 3600–2592000 seconds. Insert session with expires_at = now() + ttl. Audit 'worker.signed_in'.
   - return {"sessionId","expiresAt","worker":{"id","fullName","role"},"branch":{"id","name","location"},"store":{"id","storeName","currency","inactivityLockMinutes"},"businessId"}.

7. public.slice2_get_worker_session(p_token_hash text) RETURNS jsonb
   - valid only if revoked_at IS NULL, expires_at > now(), and the worker is still status 'active'. If valid, set last_activity_at = now() (at most once per minute) and return the same object shape as 6. Otherwise return {"valid": false, "reason": "expired" | "revoked" | "suspended" | "not_found"}.

8. public.slice2_revoke_worker_session(p_token_hash text) RETURNS jsonb -> sets revoked_at = now(); audit 'worker.signed_out'; returns {"revoked": true|false}.

9. public.slice2_revoke_worker_sessions_for_worker(p_worker_id uuid) RETURNS jsonb -> revokes all active sessions of that worker; returns {"revoked": n}. Make slice2_update_worker call this when status becomes 'suspended' or 'archived' (CREATE OR REPLACE slice2_update_worker in this migration if needed).

Grants per Prompt 1 (service_role only). Also write supabase/verification/slice2_terminal_verification.sql covering: not_found / found / needs_manager_name / ambiguous cases; staff list never contains any pin or hash field; suspended worker cannot begin verification; 5 failed completions lock the worker; expired and revoked sessions return valid=false; anon and authenticated cannot execute any of these functions. Return both SQL blocks.
```

---

## Prompt 8 — Final read-only health check

```
Read-only check of pos-production; change nothing. Report:
1. Every table in public and private: RLS on/off, FORCE RLS on/off, row count.
2. Every RLS policy (table, name, roles, command, using, with check).
3. Every function in public: SECURITY DEFINER yes/no, search_path set yes/no, and which roles can EXECUTE it.
4. Any public table with RLS off (should be none) and any function executable by anon (should be none).
5. Which migrations from hatwibl24/epos supabase/migrations/ are applied, and anything applied that is missing from the repo.
6. Results of every file in supabase/verification/.
```
