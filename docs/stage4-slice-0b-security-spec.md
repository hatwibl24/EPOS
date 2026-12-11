# Stage 4 – Slice 0B: Firestore Security Specification & Rule Audit

This document records the data invariants, ownership relationships, adversarial test payloads ("Dirty Dozen"), and Red Team review for the Slice 0B `firestore.rules`.

## 1. Master Source of Truth & Relationship Map

- `/managers/{managerId}` — Root verified manager identity document (`managerId == request.auth.uid`). Contains private PII (`email`, optional `phone`). Unlistable (`allow list: if false`).
- `/stores/{storeId}` — Tenant root owned by a verified manager (`ownerUid == request.auth.uid`). Creation requires an existing `/managers/{request.auth.uid}` document.
- `/stores/{storeId}/branches/{branchId}` — Child subcollection under a store. Access is gated on both `resource.data.ownerUid == request.auth.uid` and a parent Master Gate lookup (`ownsParentStore(storeId)`).
- **All other paths (`/{document=**}`)** — Including `workers`, `workerSecrets`, `products`, `inventory`, `sales`, `shifts`, `refunds`, `expenses`, `customers`, `itemRequests`, `auditLogs`, `aiSessions`, and `test/connection` — are **denied unconditionally** (`allow read, write: if false`).

## 2. Core Data Invariants

1. Every permitted read and write requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. Authorization never trusts custom token claims (`request.auth.token.role`, `isAdmin`) or client-supplied ownership fields differing from `request.auth.uid`.
3. Every document ID targeted by `get`, `create`, or `update` must satisfy `1 <= size <= 128` and match `^[a-zA-Z0-9_\-]+$`.
4. Every string field is strictly length-bounded (matching `firebase-blueprint.json` verbatim).
5. Every `create` enforces `hasAll` and `hasOnly` (blocking shadow fields and any attempt to attach `pin`, `pinHash`, `password`, or `isAdmin`).
6. Every `update` runs the full `isValid[Entity]()` validator first, enforces server timestamps (`incoming().updatedAt == request.time`), preserves immutable identifiers and `createdAt`, blocks transitions out of terminal `status == 'archived'`, and allowlists mutated fields with `affectedKeys().hasOnly(...)`.
7. Client SDK `delete` is disabled across all three foundation collections to preserve tenancy history and prevent orphaned records.

## 3. Adversarial "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)

1. **Unauthenticated read of a store:** `GET /stores/store-1` with `auth == null`.
2. **Unverified email creating a manager profile:** `CREATE /managers/uid-1` with `email_verified: false`.
3. **Self-assigned role escalation:** `CREATE /managers/uid-1` with `{"uid": "uid-1", "role": "admin", ...}`.
4. **Email spoofing mismatch:** `CREATE /managers/uid-1` with token email `a@example.com` and body `"email": "victim@example.com"`.
5. **Manager PII enumeration:** `LIST /managers` as an authenticated, verified manager.
6. **Cross-tenant manager profile read:** `GET /managers/uid-other` signed in as `uid-1`.
7. **Shadow field injection (including plaintext PIN):** `CREATE /stores/store-1` containing extra key `"pin": "1234"` or `"isVerified": true`.
8. **Orphaned store without manager profile:** `CREATE /stores/store-1` when `/managers/uid-1` does not exist.
9. **Ownership hijack on create or update:** `UPDATE /stores/store-1` changing `"ownerUid"` from `"uid-1"` to `"uid-2"`.
10. **Forged client timestamp:** `CREATE /stores/store-1` with `createdAt` or `updatedAt` set to a past client timestamp instead of `request.time`.
11. **Terminal state resurrection:** `UPDATE /stores/store-1` changing `"status"` from `"archived"` back to `"active"`.
12. **Resource/ID poisoning & unauthorized business collection write:** `CREATE /stores/<200-char-id>` or `CREATE /sales/sale-1` or `CREATE /workers/w-1` (rejected by `isValidId` and the global default-deny catch-all).

## 4. Red Team Audit Conflict Report

| Collection | Shadow Update Test | Email Spoofing Test | PII Blanket Test | Query Trust Test | Identity Spoofing | State Shortcutting | Resource Poisoning | Value Poisoning | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/{document=**}` | Pass (deny all) | Pass (deny all) | Pass (deny all) | Pass (deny all) | Pass (deny all) | Pass (deny all) | Pass (deny all) | Pass (deny all) | **Pass** |
| `/managers/{managerId}` | Pass (`hasOnly` + `affectedKeys().hasOnly`) | Pass (`email_verified == true` + token equality) | Pass (`get` owner-only, `list: false`) | Pass (`list: false`) | Pass (`uid == managerId == auth.uid`, immutable) | Pass (`role == 'manager'`, immutable) | Pass (`isValidId` + string `.size()` caps) | Pass (`isValidManagerProfile` wraps `update`) | **Pass** |
| `/stores/{storeId}` | Pass (`hasOnly` + `affectedKeys().hasOnly`) | Pass (`email_verified == true`) | Pass (owner-only read) | Pass (`list` checks `existing().ownerUid == auth.uid`) | Pass (`ownerUid == auth.uid`, immutable) | Pass (must create as `active`; `archived` terminal) | Pass (`isValidId` + string `.size()` + int range `1..60`) | Pass (`isValidStore` wraps `update`) | **Pass** |
| `/stores/{storeId}/branches/{branchId}` | Pass (`hasOnly` + `affectedKeys().hasOnly`) | Pass (`email_verified == true`) | Pass (owner + parent Master Gate) | Pass (`list` checks `ownerUid` + `ownsParentStore`) | Pass (`ownerUid`, `storeId`, `branchId` immutable) | Pass (parent store must be `active` on create; `archived` terminal) | Pass (`isValidId` + string `.size()` caps) | Pass (`isValidBranch` wraps `update`) | **Pass** |

## 5. Verification Limitation Note

The project rules are checked statically with `@firebase/eslint-plugin-security-rules`, verified structurally in `tests/e2e/backend-foundation.spec.ts`, and deployed directly to Firestore via AI Studio's rule deployment service. Full live Firebase Emulator Suite execution (`@firebase/rules-unit-testing`) is not installed in Slice 0B because Java/emulator binaries are not provisioned in this container; run it in CI or locally before launching multi-user production traffic.
