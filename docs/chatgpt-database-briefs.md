# Messages for ChatGPT (Supabase work)

Send these to ChatGPT **one at a time, in order**. Wait for each one to finish and paste its reply back to Claude before sending the next.

Replace `<YOUR-VERCEL-DOMAIN>` with your live site address (for example `epos-xyz.vercel.app`) before sending.

---

## Message 1 — Ground rules (send first)

```
You are helping on a retail Point of Sale app. The code lives in the GitHub repo hatwibl24/epos (public). The database is the Supabase project "pos-production" (ref hwakghfquonfknmswsxy, region eu-west-1). Another engineer (Claude) writes the app and API code; you handle the Supabase side.

Rules for everything I send you:
1. Every schema change must be a migration. Before running anything, show me the exact SQL. After running it, give me the full SQL as one block so it can be saved in the repo under supabase/migrations/ with a name like 2026121X0001_short_name.sql.
2. Read the existing migrations in the repo (supabase/migrations/*.sql) first and follow their style: tables in public have RLS enabled, sensitive tables live in the private schema with zero client grants, writes go through SECURITY DEFINER functions with a fixed search_path, and audit_logs is append-only.
3. Never store a plaintext PIN, password or token anywhere. Only hashes. Hashing is done in the Node server (scrypt), not in SQL.
4. Do not drop, rename or change existing tables or columns unless my message says so.
5. Never paste secret keys (service role / sb_secret / database password) into chat replies.
6. When done, reply with: what you ran, whether it succeeded, and the SQL block.
Reply "ready" if you understand.
```

---

## Message 2 — Apply the pending manager PIN migration

```
Task: apply an existing migration that has not been applied to production yet.

1. Open supabase/migrations/202612130001_slice1_manager_pin_credentials.sql in hatwibl24/epos and apply it to the pos-production database exactly as written. Do not edit it.
2. Then run the checks in supabase/verification/slice1_manager_pin_verification.sql and tell me every result (pass/fail per check).
3. Confirm these exist afterwards: table private.manager_pin_credentials, and the slice1_*_manager_pin_* functions. Confirm anon and authenticated roles have NO direct access to private.manager_pin_credentials.

No SQL block needed for this one since the file is already in the repo; just report the results.
```

---

## Message 3 — Auth settings, email sending and email templates

```
Task: configure Supabase Auth for real users. Use the dashboard or the Management API, whichever you have.

A. URL configuration
- Site URL: https://<YOUR-VERCEL-DOMAIN>
- Redirect URLs (allow list): https://<YOUR-VERCEL-DOMAIN>/**, http://localhost:3000/**, and Vercel preview URLs https://*-hatwibl24.vercel.app/**

B. Email + password provider
- Email provider: enabled. "Confirm email": ON. "Secure email change": ON.
- Minimum password length: 8.
- Email OTP / link expiry: 3600 seconds.

C. Google provider
- Enabled. Tell me exactly which Authorized redirect URI I must paste into Google Cloud Console (it is the Supabase callback URL). Do not invent a Google client ID; ask me for it.

D. Email sending (important)
- Supabase's built-in email server only sends to project team members and at a very low rate, so real managers will not receive confirmation emails. Walk me through connecting a custom SMTP provider. Use Resend (free tier) unless you have a reason not to: sender name "Point of Sale", sender address no-reply@<my domain>. Tell me which values I need to get from Resend and where to paste them. Do not put the SMTP password in chat.
- Set the auth email rate limit to a sensible production value once custom SMTP works (e.g. 30/hour).

E. Email templates
The repo has finished HTML templates in supabase/email-templates/. Paste each one in as-is (they use Supabase's Go template variables like {{ .ConfirmationURL }}, {{ .Email }}, {{ .NewEmail }}, {{ .Token }}):
- Confirm signup -> confirm-signup.html, subject: "Confirm your email"
- Reset password -> reset-password.html, subject: "Reset your password"
- Magic link -> magic-link.html, subject: "Your sign-in link"
- Change email address -> change-email.html, subject: "Confirm your new email"
- Reauthentication -> reauthentication.html, subject: "Your verification code"

Then send a test signup to an address I give you and tell me whether it arrived.
Report each of A–E as done / needs my input.
```

---

## Message 4 — Staff (workers) and registered devices tables

```
Task: create the database tables for shop staff and for devices (tills/phones) that a manager has set up. Today staff and their PINs live only in the browser; this moves them to the database. Make one migration.

How login works now (design the tables for this):
- A manager signs in on a device with email+password. That device is now "registered" to their business.
- The manager locks the device for staff. A worker types the shop name + location, sees the list of staff at that branch, taps their own name, then enters their 4-digit PIN.
- Because the person is picked FIRST, PINs no longer need to be unique inside a store.

1. New table public.workers
   - id uuid PK default gen_random_uuid()
   - business_id uuid, store_id uuid, branch_id uuid, with a composite FK (branch_id, store_id, business_id) -> public.branches(id, store_id, business_id) ON DELETE RESTRICT, same pattern as other tables
   - full_name text, 1–120 chars after trim
   - role text check in ('cashier', 'assistant_manager')
   - status text default 'active' check in ('active', 'suspended', 'archived')
   - contact text null (email or phone, used for assistant managers), max 160 chars
   - created_by_manager_id uuid -> public.managers(id)
   - created_at, updated_at timestamptz default now(), with the same updated_at trigger the other tables use
   - index on (branch_id, status)
   - RLS ON. SELECT policy: allowed only when the signed-in user is an active member of that business in public.business_memberships. No INSERT/UPDATE/DELETE policies for clients (writes will go through server functions).
   - No PIN column of any kind.

2. Change private.worker_pin_credentials
   - Drop the unique constraint worker_pin_store_lookup_unique and the column pin_lookup_hmac (no longer needed since the worker is picked by name first; keeping a unique PIN-lookup leaks whether a PIN is already taken).
   - Add FK worker_id -> public.workers(id) ON DELETE RESTRICT.
   - Keep zero client grants.

3. Change private.worker_sessions
   - Add FK worker_id -> public.workers(id) ON DELETE RESTRICT.
   - Add column device_id uuid null -> private.registered_devices(id) (create that table first, see 3b).

3b. New table private.registered_devices
   - id uuid PK, business_id uuid -> public.businesses(id), registered_by_manager_id uuid -> public.managers(id)
   - label text null (e.g. "Front till"), max 80 chars
   - token_hash text not null unique, at least 32 chars (only the hash of a device token; never the token)
   - last_seen_at timestamptz, revoked_at timestamptz null, created_at timestamptz default now()
   - index on (business_id) where revoked_at is null
   - Zero client grants (private schema).

4. Every new or changed table gets the same audit-log trigger pattern the existing migrations use, if they have one for this kind of table.

5. Do NOT write the login/PIN functions yet. Claude will write the server API and the SECURITY DEFINER functions next and will send you that migration to apply.

When done: give me the full migration SQL as one block, plus a list showing RLS status and policies for public.workers, and confirm anon cannot select from it.
```

---

## Message 5 — Final check (after 1–4)

```
Run a read-only health check on pos-production and report:
1. Every table in public and private, with RLS on/off and row counts.
2. Every RLS policy (table, name, command, using/with check).
3. Every function in public and private that is SECURITY DEFINER, and whether its search_path is set.
4. Any table in public that has RLS off (there should be none).
5. Which migrations from hatwibl24/epos supabase/migrations/ are applied, and whether any applied change is missing from the repo.
Do not change anything in this step.
```
