-- =============================================================================
-- Slice 3A: Store settings, product catalogue, stock ledger, document numbers
--
-- Moves store data out of the browser. Design rules for every slice 3 table:
-- * ids are uuid and may be generated on the device (offline-safe): writing
--   the same id twice is a no-op in the server functions, never a duplicate.
-- * every row carries business_id / store_id (/ branch_id) bound by composite
--   foreign keys, so a row can never point at another business's branch.
-- * money is numeric(14,2) (UGX uses whole numbers; other currencies cents);
--   quantities are numeric(12,3) so goods sold by weight work later.
-- * money and stock history is append-only; current stock is derived from
--   the stock_movements ledger (concurrent / offline tills never overwrite).
-- * clients may READ their business's rows (RLS); all writes go through the
--   server (service_role), which validates who is acting.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Shared helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Rows in %.% are permanent records and cannot be changed or deleted.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
ALTER FUNCTION private.slice3_append_only() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice3_append_only() FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Store & branch settings (were browser-only "storeConfigOps"/"branchOps")
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.store_settings (
  store_id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  business_type text CHECK (business_type IS NULL OR char_length(business_type) <= 60),
  employee_count integer CHECK (employee_count IS NULL OR employee_count BETWEEN 0 AND 10000),
  estimated_goods_count integer CHECK (estimated_goods_count IS NULL OR estimated_goods_count BETWEEN 0 AND 10000000),
  daily_target numeric(14,2) CHECK (daily_target IS NULL OR daily_target >= 0),
  weekly_target numeric(14,2) CHECK (weekly_target IS NULL OR weekly_target >= 0),
  low_stock_threshold_default numeric(12,3) NOT NULL DEFAULT 10 CHECK (low_stock_threshold_default >= 0),
  vat_enabled boolean NOT NULL DEFAULT false,
  vat_rate numeric(5,2) NOT NULL DEFAULT 18 CHECK (vat_rate BETWEEN 0 AND 100),
  prices_include_vat boolean NOT NULL DEFAULT true,
  receipt_footer_message text CHECK (receipt_footer_message IS NULL OR char_length(receipt_footer_message) <= 240),
  auto_print_receipt boolean NOT NULL DEFAULT false,
  show_store_contact_on_receipt boolean NOT NULL DEFAULT true,
  accepted_payment_methods text[] NOT NULL DEFAULT ARRAY['cash','mobile_money','card','credit']
    CHECK (accepted_payment_methods <@ ARRAY['cash','mobile_money','card','credit']),
  accepted_mobile_money_providers text[] NOT NULL DEFAULT ARRAY['MTN MoMo','Airtel Money']
    CHECK (accepted_mobile_money_providers <@ ARRAY['MTN MoMo','Airtel Money']),
  inventory_start_mode text CHECK (inventory_start_mode IS NULL OR inventory_start_mode IN ('sample','manual','import')),
  hardware_setup jsonb NOT NULL DEFAULT '{"cameraBarcodeScanner": true, "barcodeReader": true, "thermalPrinter": false}'::jsonb
    CHECK (jsonb_typeof(hardware_setup) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_settings_store_fkey FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.branch_settings (
  branch_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  business_id uuid NOT NULL,
  receipt_prefix text NOT NULL CHECK (receipt_prefix ~ '^[A-Z0-9]{1,6}$'),
  business_type text CHECK (business_type IS NULL OR char_length(business_type) <= 60),
  employee_count integer CHECK (employee_count IS NULL OR employee_count BETWEEN 0 AND 10000),
  estimated_goods_count integer CHECK (estimated_goods_count IS NULL OR estimated_goods_count BETWEEN 0 AND 10000000),
  weekly_target numeric(14,2) CHECK (weekly_target IS NULL OR weekly_target >= 0),
  accepted_payment_methods text[]
    CHECK (accepted_payment_methods IS NULL OR accepted_payment_methods <@ ARRAY['cash','mobile_money','card','credit']),
  accepted_mobile_money_providers text[]
    CHECK (accepted_mobile_money_providers IS NULL OR accepted_mobile_money_providers <@ ARRAY['MTN MoMo','Airtel Money']),
  inventory_start_mode text CHECK (inventory_start_mode IS NULL OR inventory_start_mode IN ('sample','manual','import')),
  hardware_setup jsonb CHECK (hardware_setup IS NULL OR jsonb_typeof(hardware_setup) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT branch_settings_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT branch_settings_store_prefix_unique UNIQUE (store_id, receipt_prefix)
);

-- -----------------------------------------------------------------------------
-- 2. Products and current stock
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  category text NOT NULL DEFAULT 'General' CHECK (char_length(btrim(category)) BETWEEN 1 AND 60),
  barcode text CHECK (barcode IS NULL OR barcode ~ '^[A-Za-z0-9._-]{3,64}$'),
  unit text NOT NULL DEFAULT 'pcs' CHECK (unit IN ('pcs','kg','g','l','ml','m','box','pack','dozen','tray','bag','bottle')),
  cost_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  selling_price numeric(14,2) NOT NULL CHECK (selling_price > 0),
  is_quick_pick boolean NOT NULL DEFAULT false,
  low_stock_threshold numeric(12,3) NOT NULL DEFAULT 10 CHECK (low_stock_threshold >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by_actor_type text NOT NULL DEFAULT 'manager' CHECK (created_by_actor_type IN ('manager','assistant_manager','cashier','system')),
  created_by_actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_store_fkey FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT products_id_store_business_unique UNIQUE (id, store_id, business_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS products_store_name_active_uidx
  ON public.products (store_id, lower(btrim(name))) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS products_store_barcode_active_uidx
  ON public.products (store_id, barcode) WHERE status = 'active' AND barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_store_category_idx ON public.products (store_id, category) WHERE status = 'active';

-- Extra barcodes for a product (supplier codes, multipacks). pack_quantity:
-- scanning a "crate of 24" barcode adds 24 units of the product.
CREATE TABLE IF NOT EXISTS public.product_barcodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  product_id uuid NOT NULL,
  barcode text NOT NULL CHECK (barcode ~ '^[A-Za-z0-9._-]{3,64}$'),
  pack_quantity numeric(12,3) NOT NULL DEFAULT 1 CHECK (pack_quantity > 0),
  label text CHECK (label IS NULL OR char_length(label) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_barcodes_product_fkey FOREIGN KEY (product_id, store_id, business_id)
    REFERENCES public.products(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT product_barcodes_store_barcode_unique UNIQUE (store_id, barcode)
);
CREATE INDEX IF NOT EXISTS product_barcodes_product_idx ON public.product_barcodes (product_id);

-- Current stock per branch: maintained ONLY by the stock_movements trigger.
CREATE TABLE IF NOT EXISTS public.product_stock (
  product_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  store_id uuid NOT NULL,
  business_id uuid NOT NULL,
  quantity numeric(12,3) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, branch_id),
  CONSTRAINT product_stock_product_fkey FOREIGN KEY (product_id, store_id, business_id)
    REFERENCES public.products(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT product_stock_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS product_stock_branch_idx ON public.product_stock (branch_id);

-- -----------------------------------------------------------------------------
-- 3. Stock ledger: every change to stock is one +/- line (append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity_delta numeric(12,3) NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL CHECK (reason IN (
    'opening','restock','sale','void','refund','count_adjustment',
    'manual_adjustment','damage','transfer_in','transfer_out'
  )),
  unit_cost numeric(14,2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  reference_type text CHECK (reference_type IS NULL OR reference_type IN (
    'sale','sale_refund','restock_request','stock_count','product','transfer'
  )),
  reference_id uuid,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  actor_type text NOT NULL CHECK (actor_type IN ('manager','assistant_manager','cashier','system')),
  actor_id uuid,
  actor_name text NOT NULL CHECK (char_length(actor_name) BETWEEN 1 AND 120),
  device_ref text CHECK (device_ref IS NULL OR char_length(device_ref) <= 64),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_movements_product_fkey FOREIGN KEY (product_id, store_id, business_id)
    REFERENCES public.products(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT stock_movements_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS stock_movements_product_branch_idx
  ON public.stock_movements (product_id, branch_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_reference_idx
  ON public.stock_movements (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS stock_movements_branch_time_idx
  ON public.stock_movements (branch_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION private.slice3_apply_stock_movement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.product_stock (product_id, branch_id, store_id, business_id, quantity, updated_at)
  VALUES (NEW.product_id, NEW.branch_id, NEW.store_id, NEW.business_id, NEW.quantity_delta, now())
  ON CONFLICT (product_id, branch_id) DO UPDATE
  SET quantity = public.product_stock.quantity + EXCLUDED.quantity,
      updated_at = now();
  RETURN NEW;
END;
$$;
ALTER FUNCTION private.slice3_apply_stock_movement() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice3_apply_stock_movement() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_stock_movements_apply ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_apply
  AFTER INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION private.slice3_apply_stock_movement();

DROP TRIGGER IF EXISTS trg_stock_movements_append_only ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_append_only
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION private.slice3_append_only();

-- -----------------------------------------------------------------------------
-- 4. Document numbers per branch (receipts, credit payments), server-assigned
-- -----------------------------------------------------------------------------
ALTER TABLE private.branch_counters
  ADD COLUMN IF NOT EXISTS next_payment_number bigint NOT NULL DEFAULT 1001
    CONSTRAINT branch_counters_next_payment_chk CHECK (next_payment_number >= 1);

-- Atomically takes the next number for a branch ('receipt' or 'payment').
CREATE OR REPLACE FUNCTION private.slice3_take_branch_number(p_branch_id uuid, p_kind text)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_branch record;
  v_number bigint;
BEGIN
  IF p_kind NOT IN ('receipt', 'payment') THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Unknown document kind.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT b.id, b.store_id, b.business_id INTO v_branch FROM public.branches b WHERE b.id = p_branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE3_NOT_FOUND: Branch not found.' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO private.branch_counters (branch_id, store_id, business_id)
  VALUES (v_branch.id, v_branch.store_id, v_branch.business_id)
  ON CONFLICT (branch_id) DO NOTHING;

  IF p_kind = 'receipt' THEN
    UPDATE private.branch_counters SET next_receipt_number = next_receipt_number + 1, updated_at = now()
    WHERE branch_id = p_branch_id
    RETURNING next_receipt_number - 1 INTO v_number;
  ELSE
    UPDATE private.branch_counters SET next_payment_number = next_payment_number + 1, updated_at = now()
    WHERE branch_id = p_branch_id
    RETURNING next_payment_number - 1 INTO v_number;
  END IF;
  RETURN v_number;
END;
$$;
ALTER FUNCTION private.slice3_take_branch_number(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice3_take_branch_number(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Branch receipt prefix: first 3 letters of the branch name, made unique in the store.
CREATE OR REPLACE FUNCTION private.slice3_ensure_branch_settings(p_branch_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_branch record;
  v_base text;
  v_prefix text;
  v_n integer := 1;
BEGIN
  SELECT bs.receipt_prefix INTO v_prefix FROM public.branch_settings bs WHERE bs.branch_id = p_branch_id;
  IF FOUND THEN RETURN v_prefix; END IF;

  SELECT b.id, b.store_id, b.business_id, b.name INTO v_branch FROM public.branches b WHERE b.id = p_branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE3_NOT_FOUND: Branch not found.' USING ERRCODE = 'no_data_found';
  END IF;
  v_base := left(upper(regexp_replace(v_branch.name, '[^A-Za-z0-9]', '', 'g')), 3);
  IF v_base = '' THEN v_base := 'BR'; END IF;
  v_prefix := v_base;
  WHILE EXISTS (SELECT 1 FROM public.branch_settings s WHERE s.store_id = v_branch.store_id AND s.receipt_prefix = v_prefix) LOOP
    v_n := v_n + 1;
    v_prefix := left(v_base, 4) || v_n::text;
  END LOOP;
  INSERT INTO public.branch_settings (branch_id, store_id, business_id, receipt_prefix)
  VALUES (v_branch.id, v_branch.store_id, v_branch.business_id, v_prefix)
  ON CONFLICT (branch_id) DO NOTHING;
  SELECT bs.receipt_prefix INTO v_prefix FROM public.branch_settings bs WHERE bs.branch_id = p_branch_id;
  RETURN v_prefix;
END;
$$;
ALTER FUNCTION private.slice3_ensure_branch_settings(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.slice3_ensure_branch_settings(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Every existing branch gets settings + a receipt prefix now.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.branches LOOP
    PERFORM private.slice3_ensure_branch_settings(r.id);
  END LOOP;
END;
$$;
INSERT INTO public.store_settings (store_id, business_id)
SELECT s.id, s.business_id FROM public.stores s
ON CONFLICT (store_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. updated_at triggers, RLS (read for business members), grants
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_store_settings_updated_at ON public.store_settings;
CREATE TRIGGER trg_store_settings_updated_at BEFORE UPDATE ON public.store_settings
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
DROP TRIGGER IF EXISTS trg_branch_settings_updated_at ON public.branch_settings;
CREATE TRIGGER trg_branch_settings_updated_at BEFORE UPDATE ON public.branch_settings
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['store_settings','branch_settings','products','product_barcodes','product_stock','stock_movements'] LOOP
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
