-- =============================================================================
-- Slice 3B: Shifts, customers, sales (items, payments), voids/refunds,
-- approval requests, customer credit (entries, repayments, allocations),
-- expenses, held carts.
-- Same rules as 202612150001 (device-generated uuids, composite FKs,
-- append-only money history, read-only RLS for business members).
-- =============================================================================

-- Common "who did it" shape: actor_type + actor_id (worker or manager id) + name snapshot.

-- -----------------------------------------------------------------------------
-- 1. Shifts (cash drawer sessions)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  opened_by_type text NOT NULL CHECK (opened_by_type IN ('manager','assistant_manager','cashier')),
  opened_by_id uuid,
  opened_by_name text NOT NULL CHECK (char_length(opened_by_name) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','reviewed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_float numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
  closed_at timestamptz,
  -- totals frozen when the shift closes
  cash_sales numeric(14,2),
  momo_sales numeric(14,2),
  card_sales numeric(14,2),
  credit_sales numeric(14,2),
  cash_refunds numeric(14,2),
  cash_repayments numeric(14,2),
  cash_expenses numeric(14,2),
  expected_cash numeric(14,2),
  counted_cash numeric(14,2) CHECK (counted_cash IS NULL OR counted_cash >= 0),
  denominations jsonb CHECK (denominations IS NULL OR jsonb_typeof(denominations) = 'object'),
  variance numeric(14,2),
  close_note text CHECK (close_note IS NULL OR char_length(close_note) <= 500),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shifts_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT shifts_closed_fields_chk CHECK (
    status = 'open' OR (closed_at IS NOT NULL AND counted_cash IS NOT NULL AND expected_cash IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS shifts_branch_opened_idx ON public.shifts (branch_id, opened_at DESC);
-- one open drawer per person per branch
CREATE UNIQUE INDEX IF NOT EXISTS shifts_one_open_per_person_uidx
  ON public.shifts (branch_id, opened_by_id) WHERE status = 'open' AND opened_by_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Customers (for credit / "pay later")
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  home_branch_id uuid,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone text CHECK (phone IS NULL OR (char_length(phone) <= 32 AND phone ~ '^[0-9+()\s-]*$')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  credit_limit numeric(14,2) CHECK (credit_limit IS NULL OR credit_limit >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked','archived')),
  created_by_type text NOT NULL CHECK (created_by_type IN ('manager','assistant_manager','cashier')),
  created_by_id uuid,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_store_fkey FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT customers_id_store_business_unique UNIQUE (id, store_id, business_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_store_phone_uidx
  ON public.customers (store_id, regexp_replace(phone, '\D', '', 'g'))
  WHERE phone IS NOT NULL AND status <> 'archived';
CREATE INDEX IF NOT EXISTS customers_store_name_idx ON public.customers (store_id, lower(name));

-- -----------------------------------------------------------------------------
-- 3. Sales
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE RESTRICT,
  receipt_seq bigint NOT NULL CHECK (receipt_seq >= 1),
  receipt_number text NOT NULL CHECK (char_length(receipt_number) BETWEEN 3 AND 40),
  offline_receipt_number text CHECK (offline_receipt_number IS NULL OR char_length(offline_receipt_number) <= 40),
  cashier_type text NOT NULL CHECK (cashier_type IN ('manager','assistant_manager','cashier')),
  cashier_id uuid,
  cashier_name text NOT NULL CHECK (char_length(cashier_name) BETWEEN 1 AND 120),
  customer_id uuid,
  customer_name text,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','partially_refunded','voided')),
  item_count numeric(12,3) NOT NULL CHECK (item_count > 0),
  subtotal numeric(14,2) NOT NULL CHECK (subtotal > 0),
  discount_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  tax_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total_amount numeric(14,2) NOT NULL CHECK (total_amount > 0),
  cost_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_total >= 0),
  amount_tendered numeric(14,2) NOT NULL CHECK (amount_tendered >= 0),
  change_due numeric(14,2) NOT NULL DEFAULT 0 CHECK (change_due >= 0),
  refunded_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (refunded_total >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  sold_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'online' CHECK (source IN ('online','offline_sync')),
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  voided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT sales_customer_fkey FOREIGN KEY (customer_id, store_id, business_id)
    REFERENCES public.customers(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT sales_branch_receipt_seq_unique UNIQUE (branch_id, receipt_seq),
  CONSTRAINT sales_branch_receipt_number_unique UNIQUE (branch_id, receipt_number),
  -- VAT either already inside the prices, or added on top
  CONSTRAINT sales_totals_chk CHECK (
    total_amount = subtotal - discount_total
      OR total_amount = subtotal - discount_total + tax_total
  ),
  CONSTRAINT sales_refunded_le_total_chk CHECK (refunded_total <= total_amount),
  CONSTRAINT sales_id_branch_unique UNIQUE (id, branch_id)
);
CREATE INDEX IF NOT EXISTS sales_branch_sold_at_idx ON public.sales (branch_id, sold_at DESC);
CREATE INDEX IF NOT EXISTS sales_store_sold_at_idx ON public.sales (store_id, sold_at DESC);
CREATE INDEX IF NOT EXISTS sales_shift_idx ON public.sales (shift_id);
CREATE INDEX IF NOT EXISTS sales_customer_idx ON public.sales (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS sales_cashier_idx ON public.sales (cashier_id, sold_at DESC);

-- Lines: price, cost and name frozen at the time of sale (profit never changes later).
CREATE TABLE IF NOT EXISTS public.sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE RESTRICT,
  line_no smallint NOT NULL CHECK (line_no BETWEEN 1 AND 500),
  product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  is_unlisted boolean NOT NULL DEFAULT false,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  barcode text,
  category text,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price > 0),
  unit_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0),
  refunded_quantity numeric(12,3) NOT NULL DEFAULT 0 CHECK (refunded_quantity >= 0),
  CONSTRAINT sale_items_sale_line_unique UNIQUE (sale_id, line_no),
  CONSTRAINT sale_items_unlisted_chk CHECK (is_unlisted = (product_id IS NULL)),
  CONSTRAINT sale_items_refund_le_qty_chk CHECK (refunded_quantity <= quantity)
);
CREATE INDEX IF NOT EXISTS sale_items_product_idx ON public.sale_items (product_id) WHERE product_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sale_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE RESTRICT,
  method text NOT NULL CHECK (method IN ('cash','mobile_money','card','credit')),
  provider text CHECK (provider IS NULL OR provider IN ('MTN MoMo','Airtel Money')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 80),
  CONSTRAINT sale_payments_provider_chk CHECK (method = 'mobile_money' OR provider IS NULL)
);
CREATE INDEX IF NOT EXISTS sale_payments_sale_idx ON public.sale_payments (sale_id);

-- -----------------------------------------------------------------------------
-- 4. Voids & refunds (each one its own record) and approval requests
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('void','refund')),
  requested_by_type text NOT NULL CHECK (requested_by_type IN ('manager','assistant_manager','cashier')),
  requested_by_id uuid,
  requested_by_name text NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  refund_method text CHECK (refund_method IS NULL OR refund_method IN ('cash','mobile_money','card','credit')),
  items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items) = 'array'),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  reviewed_by_type text CHECK (reviewed_by_type IS NULL OR reviewed_by_type IN ('manager','assistant_manager')),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approval_requests_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT approval_requests_sale_fkey FOREIGN KEY (sale_id, branch_id)
    REFERENCES public.sales(id, branch_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS approval_requests_branch_status_idx
  ON public.approval_requests (branch_id, status, requested_at DESC);

CREATE TABLE IF NOT EXISTS public.sale_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('void','refund')),
  refund_method text NOT NULL CHECK (refund_method IN ('cash','mobile_money','card','credit')),
  total_refunded numeric(14,2) NOT NULL CHECK (total_refunded > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  shift_id uuid REFERENCES public.shifts(id) ON DELETE RESTRICT,
  approval_request_id uuid REFERENCES public.approval_requests(id) ON DELETE RESTRICT,
  requested_by_type text NOT NULL CHECK (requested_by_type IN ('manager','assistant_manager','cashier')),
  requested_by_id uuid,
  requested_by_name text NOT NULL,
  approved_by_type text NOT NULL CHECK (approved_by_type IN ('manager','assistant_manager')),
  approved_by_id uuid,
  approved_by_name text NOT NULL,
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sale_refunds_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT sale_refunds_sale_fkey FOREIGN KEY (sale_id, branch_id)
    REFERENCES public.sales(id, branch_id) ON DELETE RESTRICT,
  CONSTRAINT sale_refunds_not_self_approved_chk CHECK (
    requested_by_type <> 'cashier' OR requested_by_id IS DISTINCT FROM approved_by_id
  )
);
CREATE INDEX IF NOT EXISTS sale_refunds_sale_idx ON public.sale_refunds (sale_id);
CREATE INDEX IF NOT EXISTS sale_refunds_shift_idx ON public.sale_refunds (shift_id);

CREATE TABLE IF NOT EXISTS public.sale_refund_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id uuid NOT NULL REFERENCES public.sale_refunds(id) ON DELETE RESTRICT,
  sale_item_id uuid NOT NULL REFERENCES public.sale_items(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  name text NOT NULL,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price > 0),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  restocked boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS sale_refund_items_refund_idx ON public.sale_refund_items (refund_id);

-- -----------------------------------------------------------------------------
-- 5. Customer credit: what is owed, what was paid, and which debt each payment cleared
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  written_off_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (written_off_amount >= 0),
  balance numeric(14,2) GENERATED ALWAYS AS (amount - paid_amount - written_off_amount) STORED,
  due_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_entries_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT credit_entries_customer_fkey FOREIGN KEY (customer_id, store_id, business_id)
    REFERENCES public.customers(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT credit_entries_sale_fkey FOREIGN KEY (sale_id, branch_id)
    REFERENCES public.sales(id, branch_id) ON DELETE RESTRICT,
  CONSTRAINT credit_entries_not_overpaid_chk CHECK (paid_amount + written_off_amount <= amount)
);
CREATE INDEX IF NOT EXISTS credit_entries_customer_open_idx
  ON public.credit_entries (customer_id, created_at) WHERE settled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.credit_repayments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE RESTRICT,
  payment_seq bigint NOT NULL CHECK (payment_seq >= 1),
  receipt_number text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','mobile_money','card')),
  provider text CHECK (provider IS NULL OR provider IN ('MTN MoMo','Airtel Money')),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 80),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  collected_by_type text NOT NULL CHECK (collected_by_type IN ('manager','assistant_manager','cashier')),
  collected_by_id uuid,
  collected_by_name text NOT NULL,
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_repayments_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT credit_repayments_customer_fkey FOREIGN KEY (customer_id, store_id, business_id)
    REFERENCES public.customers(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT credit_repayments_branch_seq_unique UNIQUE (branch_id, payment_seq),
  CONSTRAINT credit_repayments_provider_chk CHECK (method = 'mobile_money' OR provider IS NULL)
);
CREATE INDEX IF NOT EXISTS credit_repayments_customer_idx ON public.credit_repayments (customer_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS credit_repayments_shift_idx ON public.credit_repayments (shift_id);

CREATE TABLE IF NOT EXISTS public.credit_allocations (
  repayment_id uuid NOT NULL REFERENCES public.credit_repayments(id) ON DELETE RESTRICT,
  credit_entry_id uuid NOT NULL REFERENCES public.credit_entries(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (repayment_id, credit_entry_id)
);

-- -----------------------------------------------------------------------------
-- 6. Expenses
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE RESTRICT,
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN (
    'Delivery / Boda','Utilities / Yaka','Staff / Lunch','Stock Restock','Supplies','Rent','Transport','Other'
  )),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_from text NOT NULL CHECK (paid_from IN ('Cash Drawer','Mobile Money','Bank / Other')),
  recorded_by_type text NOT NULL CHECK (recorded_by_type IN ('manager','assistant_manager','cashier')),
  recorded_by_id uuid,
  recorded_by_name text NOT NULL,
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expenses_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS expenses_branch_time_idx ON public.expenses (branch_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS expenses_shift_idx ON public.expenses (shift_id);

-- -----------------------------------------------------------------------------
-- 7. Held carts ("park this customer, serve the next one")
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.held_carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  held_by_type text NOT NULL CHECK (held_by_type IN ('manager','assistant_manager','cashier')),
  held_by_id uuid,
  held_by_name text NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 200),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','resumed','discarded')),
  held_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT held_carts_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS held_carts_branch_open_idx ON public.held_carts (branch_id, held_at DESC) WHERE status = 'held';

-- -----------------------------------------------------------------------------
-- 8. Permanent records: lines, payments, refunds, repayments can't be edited
-- -----------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sale_payments','sale_refunds','sale_refund_items','credit_allocations','credit_repayments','expenses'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_append_only', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.slice3_append_only()',
      'trg_' || t || '_append_only', t
    );
  END LOOP;
END;
$$;

-- sales and sale_items: no deletes; only status / refund bookkeeping may change.
CREATE OR REPLACE FUNCTION private.slice3_guard_sale_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sales are permanent records and cannot be deleted.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'sales' THEN
    IF (NEW.id, NEW.branch_id, NEW.receipt_seq, NEW.receipt_number, NEW.total_amount, NEW.subtotal,
        NEW.cost_total, NEW.amount_tendered, NEW.change_due, NEW.sold_at, NEW.cashier_id, NEW.shift_id)
       IS DISTINCT FROM
       (OLD.id, OLD.branch_id, OLD.receipt_seq, OLD.receipt_number, OLD.total_amount, OLD.subtotal,
        OLD.cost_total, OLD.amount_tendered, OLD.change_due, OLD.sold_at, OLD.cashier_id, OLD.shift_id) THEN
      RAISE EXCEPTION 'A completed sale cannot be edited; record a void or refund instead.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    NEW.updated_at := now();
  ELSE
    IF (NEW.id, NEW.sale_id, NEW.product_id, NEW.unit_price, NEW.unit_cost, NEW.quantity, NEW.line_total)
       IS DISTINCT FROM
       (OLD.id, OLD.sale_id, OLD.product_id, OLD.unit_price, OLD.unit_cost, OLD.quantity, OLD.line_total) THEN
      RAISE EXCEPTION 'Sale lines cannot be edited; record a refund instead.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION private.slice3_guard_sale_update() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice3_guard_sale_update() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_sales_guard ON public.sales;
CREATE TRIGGER trg_sales_guard BEFORE UPDATE OR DELETE ON public.sales
  FOR EACH ROW EXECUTE FUNCTION private.slice3_guard_sale_update();
DROP TRIGGER IF EXISTS trg_sale_items_guard ON public.sale_items;
CREATE TRIGGER trg_sale_items_guard BEFORE UPDATE OR DELETE ON public.sale_items
  FOR EACH ROW EXECUTE FUNCTION private.slice3_guard_sale_update();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shifts','customers','approval_requests','credit_entries'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_updated_at', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.set_updated_at()',
      'trg_' || t || '_updated_at', t
    );
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. RLS: business members may read; writes only through the server
-- -----------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shifts','customers','sales','approval_requests','sale_refunds','credit_entries','credit_repayments','expenses','held_carts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated, service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_members', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (authz.is_business_member(business_id))',
      t || '_select_members', t
    );
  END LOOP;
END;
$$;

-- child tables: readable when the parent sale / refund / repayment is
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sale_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sale_refund_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_refund_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.credit_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_allocations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sale_items, public.sale_payments, public.sale_refund_items, public.credit_allocations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.sale_items, public.sale_payments, public.sale_refund_items, public.credit_allocations
  TO authenticated, service_role;

DROP POLICY IF EXISTS sale_items_select_members ON public.sale_items;
CREATE POLICY sale_items_select_members ON public.sale_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sale_id AND authz.is_business_member(s.business_id)));
DROP POLICY IF EXISTS sale_payments_select_members ON public.sale_payments;
CREATE POLICY sale_payments_select_members ON public.sale_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sale_id AND authz.is_business_member(s.business_id)));
DROP POLICY IF EXISTS sale_refund_items_select_members ON public.sale_refund_items;
CREATE POLICY sale_refund_items_select_members ON public.sale_refund_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sale_refunds r WHERE r.id = refund_id AND authz.is_business_member(r.business_id)));
DROP POLICY IF EXISTS credit_allocations_select_members ON public.credit_allocations;
CREATE POLICY credit_allocations_select_members ON public.credit_allocations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.credit_repayments r WHERE r.id = repayment_id AND authz.is_business_member(r.business_id)));
