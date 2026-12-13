# Operational Persistence Map (Stage 4 – Slice 1 Hardening)

This document records the exact boundary between **authoritative cloud persistence** in Supabase (`hwakghfquonfknmswsxy`, `eu-west-1`) and **browser-local operational state** (`localStorage`) in the current Slice 1 codebase.

---

## 1. Cloud-Persisted & Server-Authoritative State (Supabase)

These entities survive refreshes, browser resets, and cross-device sign-in via the server API (`/api/auth/*`, `/api/manager/*`) backed by PostgreSQL:

| Domain | Storage Location | Server API / RPCs | Notes |
|---|---|---|---|
| Manager identity & verification | `auth.users`, `auth.sessions` | Supabase Auth + `GET /api/auth/session` | Verified via `auth.getUser(token)`; email confirmation checked from `email_confirmed_at`. |
| Manager profile | `public.managers` | `GET /api/manager/workspace`, `PATCH /api/manager/profile`, `POST /api/manager/onboarding` | Stores `id`, normalized `email`, `display_name`, `phone`, `auth_provider`. |
| Manager override PIN | `private.manager_pin_credentials` *(pending migration `202612130001` application)* | `GET/PUT/POST /api/manager/pin` -> `slice1_*_manager_pin_*` `SECURITY DEFINER` RPCs | Stores salted `scrypt-v1` / `scrypt-pepper-v1` hash, salt, failed attempt count, lockout expiry, and rate-limit window. Zero plaintext PINs are stored anywhere in PostgreSQL or the browser. |
| Businesses & owner memberships | `public.businesses`, `public.business_memberships` | `GET /api/manager/workspace`, `POST /api/manager/onboarding`, `POST /api/manager/businesses` | Tenant ownership & active memberships enforced server-side. |
| Stores & branches (identity/config core) | `public.stores`, `public.branches` | `GET/POST /api/manager/businesses/:businessId/stores`, `.../branches` | Stores `store_name`, `currency`, `inactivity_lock_minutes`, branch `name`, `location`, `phone`, `is_primary`, `status`. |
| Audit log & request idempotency | `public.audit_logs`, `private.manager_idempotency_records` | Atomic `SECURITY DEFINER` creation & PIN RPCs | Append-only immutable audit trail; durable idempotency replay and payload-mismatch conflict checks. |

---

## 2. Browser-Local Only State (`CloudOpsStoreOverlay`)

The following operational POS datasets are **not yet persisted in Supabase** and remain stored strictly in browser `localStorage` under `pos_cloud_ops_v1:<userId>` via `src/lib/cloudWorkspaceAdapter.ts`. They survive same-browser page reloads, **but do not sync across devices or survive clearing browser storage**:

- **Manager override PIN (`managerPin`)**: **Removed completely** (`manager.pin = ''` in `CloudPosApp` and stripped/scrubbed on read and write in `loadCloudOpsOverlay` / `saveCloudOpsOverlay`). Void/refund manager PIN checks in cloud mode always call `POST /api/manager/pin`.
- **Store & branch operational preferences (`storeConfigOps`, `branchOps`)**: `businessType`, `employeeCount`, `estimatedGoodsCount`, `dailyTarget`, `weeklyTarget`, `lowStockThresholdDefault`, `vatEnabled`, `vatRate`, `receiptFooterMessage`, `autoPrintReceipt`, `showStoreContactOnReceipt`, `acceptedPaymentMethods`, `acceptedMobileMoneyProviders`, `inventoryStartMode`, `hardwareSetup`. *(Renames/store detail edits in Settings are also local-only until Slice 2+ store-patch endpoints exist.)*
- **Branch staff & client-side worker PINs (`workers`, `assistantManagers`)**: Cashier names/roles/PINs and assistant manager assignments/PINs created during onboarding or in Team settings remain browser-local in `CloudOpsStoreOverlay` (`private.worker_pin_credentials` and `private.worker_sessions` exist in Slice 0C schema only, not yet wired in Slice 1).
- **Inventory & catalog (`products`, `stockCounts`)**: Starter catalogs, imported spreadsheets, added/edited products, barcodes, stock levels, and physical count audits.
- **POS register transactions & shifts (`sales`, `heldCarts`, `receiptCounter`, `shifts`, `offlineQueue`)**: Completed sales, voids/refunds, held carts, cash drawer shift floats/handovers, and queued offline receipts.
- **Expenses & credit ledger (`expenses`, `customers`, `creditEntries`, `creditRepayments`)**: Expense logs, customer profiles, credit sales balances, and repayments.
- **Manager/cashier workflows & logs (`approvals`, `restockRequests`, `itemRequests`, `handoverNotes`, `activityLog`)**: Pending void/refund approval queue, restock/item requests, shift handover notes, and store activity logs.
- **UI appearance preferences (`pos_ui_preferences_v1`)** and **local demo preview (`pos_multi_store_state_v3`)**: Strictly local browser state (`authoritative: false`).

---

## 3. Implications & Planned Cloud Progression

1. Any cashier PINs, assistant manager PINs, products, sales, shifts, expenses, and customer credit records entered during Slice 1 exist only in the active browser's `localStorage` (`pos_cloud_ops_v1:<userId>`).
2. Applying `supabase/migrations/202612130001_slice1_manager_pin_credentials.sql` activates cross-device persistence for manager override PIN credentials immediately; moving remaining `CloudOpsStoreOverlay` operational tables (products, worker auth, product/restock requests, sales, shifts) to Supabase belongs to **Slice 2+** and must not be represented as already cloud-synced before those migrations and APIs are implemented.
