-- =============================================================================
-- Slice 3D: operations that write store data, and the snapshot that reads it.
--
-- The app sends one operation at a time (slice3_apply_op). Each has a
-- device-generated id: replaying it returns the first result and changes
-- nothing. The Node server resolves WHO is acting and passes it as p_actor;
-- the client is never trusted for identity or approvals.
-- =============================================================================

-- Part of a refund that cancelled the customer's debt instead of paying money out.
ALTER TABLE public.sale_refunds
  ADD COLUMN IF NOT EXISTS credit_applied numeric(14,2) NOT NULL DEFAULT 0
    CONSTRAINT sale_refunds_credit_applied_chk CHECK (credit_applied >= 0 AND credit_applied <= total_refunded);

-- One row per store: serialises writes and tells devices when to re-read.
CREATE TABLE IF NOT EXISTS private.store_sync (
  store_id uuid PRIMARY KEY REFERENCES public.stores(id) ON DELETE RESTRICT,
  version bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS private.store_ops (
  op_id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  actor_type text NOT NULL,
  actor_id uuid,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_ops_store_idx ON private.store_ops (store_id, created_at DESC);
ALTER TABLE private.store_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.store_sync FORCE ROW LEVEL SECURITY;
ALTER TABLE private.store_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.store_ops FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.store_sync, private.store_ops FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_log(
  p_store public.stores, p_branch_id uuid, p_actor jsonb, p_kind text,
  p_summary text, p_details text, p_ref_type text, p_ref_id uuid
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.store_activity
    (business_id, store_id, branch_id, kind, actor_type, actor_id, actor_name, summary, details, reference_type, reference_id)
  VALUES (p_store.business_id, p_store.id, p_branch_id, p_kind, p_actor->>'type', (p_actor->>'id')::uuid,
          p_actor->>'name', left(p_summary, 300), left(p_details, 1000), p_ref_type, p_ref_id);
$$;

CREATE OR REPLACE FUNCTION private.slice3_branch(p_store_id uuid, p_actor jsonb, p_branch_id uuid)
RETURNS public.branches LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v public.branches%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.branches b
  WHERE b.id = p_branch_id AND b.store_id = p_store_id AND b.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE3_NOT_FOUND: Branch not found.' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_actor->>'type' <> 'manager' AND (p_actor->>'branchId')::uuid IS DISTINCT FROM v.id THEN
    RAISE EXCEPTION 'SLICE3_FORBIDDEN: You do not work at this branch.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION private.slice3_require_supervisor(p_actor jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_actor->>'type' NOT IN ('manager', 'assistant_manager') THEN
    RAISE EXCEPTION 'SLICE3_FORBIDDEN: Only a manager or assistant manager can do this.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.slice3_open_shift_of(p_branch_id uuid, p_person_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.id FROM public.shifts s
  WHERE s.branch_id = p_branch_id AND s.opened_by_id = p_person_id AND s.status = 'open';
$$;

-- Money through one drawer. Voided sales stay in the sales figure because the
-- void is its own refund line; removing both would count the void twice.
CREATE OR REPLACE FUNCTION private.slice3_shift_totals(p_shift_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH pay AS (
    SELECT p.method, sum(p.amount) AS amt FROM public.sale_payments p
    JOIN public.sales s ON s.id = p.sale_id WHERE s.shift_id = p_shift_id GROUP BY p.method
  ), ref AS (
    SELECT r.refund_method AS method, sum(r.total_refunded - r.credit_applied) AS amt, sum(r.credit_applied) AS credit
    FROM public.sale_refunds r WHERE r.shift_id = p_shift_id GROUP BY r.refund_method
  ), t AS (
    SELECT
      COALESCE((SELECT amt FROM pay WHERE method = 'cash'), 0) AS cash,
      COALESCE((SELECT amt FROM pay WHERE method = 'mobile_money'), 0) - COALESCE((SELECT amt FROM ref WHERE method = 'mobile_money'), 0) AS momo,
      COALESCE((SELECT amt FROM pay WHERE method = 'card'), 0) - COALESCE((SELECT amt FROM ref WHERE method = 'card'), 0) AS card,
      COALESCE((SELECT amt FROM pay WHERE method = 'credit'), 0) - COALESCE((SELECT sum(credit) FROM ref), 0) AS credit,
      COALESCE((SELECT amt FROM ref WHERE method = 'cash'), 0) AS refunds,
      COALESCE((SELECT sum(amount) FROM public.credit_repayments WHERE shift_id = p_shift_id AND method = 'cash'), 0) AS repay,
      COALESCE((SELECT sum(amount) FROM public.expenses WHERE shift_id = p_shift_id AND paid_from = 'Cash Drawer'), 0) AS spent,
      (SELECT opening_float FROM public.shifts WHERE id = p_shift_id) AS float
  )
  SELECT jsonb_build_object('cash', cash, 'momo', momo, 'card', card, 'credit', credit, 'refunds', refunds,
    'repayments', repay, 'expenses', spent, 'expected', float + cash + repay - refunds - spent) FROM t;
$$;

-- -----------------------------------------------------------------------------
-- Products & stock
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_insert_product(p_store public.stores, p_actor jsonb, p jsonb, p_skip_existing boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_id uuid; v_row record; v_barcode text := NULLIF(btrim(COALESCE(p->>'barcode', '')), '');
BEGIN
  BEGIN
    INSERT INTO public.products (id, business_id, store_id, name, category, barcode, cost_price, selling_price,
      is_quick_pick, low_stock_threshold, created_by_actor_type, created_by_actor_id)
    VALUES (COALESCE((p->>'id')::uuid, gen_random_uuid()), p_store.business_id, p_store.id,
      btrim(regexp_replace(p->>'name', '\s+', ' ', 'g')), COALESCE(NULLIF(btrim(p->>'category'), ''), 'General'), v_barcode,
      COALESCE((p->>'costPrice')::numeric, 0), (p->>'sellingPrice')::numeric, COALESCE((p->>'isQuickPick')::boolean, false),
      COALESCE((p->>'lowStockThreshold')::numeric, 10), p_actor->>'type', (p_actor->>'id')::uuid)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF p_skip_existing THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'SLICE3_CONFLICT: A product with this name or barcode already exists.' USING ERRCODE = 'unique_violation';
  END;
  FOR v_row IN SELECT key::uuid AS branch_id, value::numeric AS qty FROM jsonb_each_text(COALESCE(p->'stock', '{}'::jsonb)) LOOP
    IF v_row.qty > 0 THEN
      PERFORM private.slice3_branch(p_store.id, p_actor, v_row.branch_id);
      INSERT INTO public.stock_movements (business_id, store_id, branch_id, product_id, quantity_delta, reason,
        unit_cost, reference_type, reference_id, actor_type, actor_id, actor_name)
      VALUES (p_store.business_id, p_store.id, v_row.branch_id, v_id, v_row.qty, 'opening',
        COALESCE((p->>'costPrice')::numeric, 0), 'product', v_id, p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name');
    END IF;
  END LOOP;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION private.slice3_op_product(p_store public.stores, p_actor jsonb, p_kind text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_item jsonb; v_id uuid; v_added integer := 0; v_skipped integer := 0; v_prod public.products%ROWTYPE;
  v_patch jsonb; v_branch public.branches%ROWTYPE; v_delta numeric; v_reason text;
BEGIN
  IF p_kind = 'product.create' THEN
    PERFORM private.slice3_require_supervisor(p_actor);
    v_id := private.slice3_insert_product(p_store, p_actor, p, false);
    PERFORM private.slice3_log(p_store, NULL, p_actor, 'stock', 'Added product ' || (p->>'name'), NULL, 'product', v_id);
    RETURN jsonb_build_object('productId', v_id);
  ELSIF p_kind = 'products.import' THEN
    PERFORM private.slice3_require_supervisor(p_actor);
    FOR v_item IN SELECT value FROM jsonb_array_elements(p->'products') LOOP
      IF private.slice3_insert_product(p_store, p_actor, v_item, true) IS NULL THEN v_skipped := v_skipped + 1;
      ELSE v_added := v_added + 1; END IF;
    END LOOP;
    IF v_added > 0 THEN
      PERFORM private.slice3_log(p_store, NULL, p_actor, 'stock', format('Added %s products', v_added), NULL, NULL, NULL);
    END IF;
    RETURN jsonb_build_object('added', v_added, 'skipped', v_skipped);
  END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = (p->>'productId')::uuid AND store_id = p_store.id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLICE3_NOT_FOUND: Product not found.' USING ERRCODE = 'no_data_found';
  END IF;

  IF p_kind = 'product.update' THEN
    v_patch := COALESCE(p->'patch', '{}'::jsonb);
    -- a cashier may only link a barcode to a product that has none
    IF p_actor->>'type' = 'cashier'
       AND ((v_patch - 'barcode') <> '{}'::jsonb OR v_prod.barcode IS NOT NULL) THEN
      RAISE EXCEPTION 'SLICE3_FORBIDDEN: Only a manager can change this product.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    BEGIN
      UPDATE public.products SET
        name = CASE WHEN v_patch ? 'name' THEN btrim(regexp_replace(v_patch->>'name', '\s+', ' ', 'g')) ELSE name END,
        category = CASE WHEN v_patch ? 'category' THEN COALESCE(NULLIF(btrim(v_patch->>'category'), ''), 'General') ELSE category END,
        barcode = CASE WHEN v_patch ? 'barcode' THEN NULLIF(btrim(v_patch->>'barcode'), '') ELSE barcode END,
        cost_price = CASE WHEN v_patch ? 'costPrice' THEN (v_patch->>'costPrice')::numeric ELSE cost_price END,
        selling_price = CASE WHEN v_patch ? 'sellingPrice' THEN (v_patch->>'sellingPrice')::numeric ELSE selling_price END,
        is_quick_pick = CASE WHEN v_patch ? 'isQuickPick' THEN (v_patch->>'isQuickPick')::boolean ELSE is_quick_pick END,
        low_stock_threshold = CASE WHEN v_patch ? 'lowStockThreshold' THEN (v_patch->>'lowStockThreshold')::numeric ELSE low_stock_threshold END,
        status = CASE WHEN (v_patch->>'archived')::boolean THEN 'archived' ELSE status END
      WHERE id = v_prod.id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'SLICE3_CONFLICT: A product with this name or barcode already exists.' USING ERRCODE = 'unique_violation';
    END;
    IF v_patch ? 'sellingPrice' AND (v_patch->>'sellingPrice')::numeric <> v_prod.selling_price THEN
      PERFORM private.slice3_log(p_store, NULL, p_actor, 'stock',
        format('Changed price of %s from %s to %s', v_prod.name, trim_scale(v_prod.selling_price), v_patch->>'sellingPrice'), NULL, 'product', v_prod.id);
    END IF;
    RETURN jsonb_build_object('productId', v_prod.id);
  END IF;

  -- stock.adjust
  PERFORM private.slice3_require_supervisor(p_actor);
  v_branch := private.slice3_branch(p_store.id, p_actor, (p->>'branchId')::uuid);
  v_delta := (p->>'delta')::numeric;
  v_reason := COALESCE(p->>'reason', CASE WHEN v_delta > 0 THEN 'restock' ELSE 'manual_adjustment' END);
  IF v_reason NOT IN ('restock', 'manual_adjustment', 'count_adjustment', 'damage') THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Unknown stock change.' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.stock_movements (business_id, store_id, branch_id, product_id, quantity_delta, reason, unit_cost, note, actor_type, actor_id, actor_name)
  VALUES (p_store.business_id, p_store.id, v_branch.id, v_prod.id, v_delta, v_reason, v_prod.cost_price, p->>'note',
    p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name');
  PERFORM private.slice3_log(p_store, v_branch.id, p_actor, 'stock',
    format('%s %s%s %s', CASE v_reason WHEN 'restock' THEN 'Restocked' WHEN 'count_adjustment' THEN 'Stock count changed' ELSE 'Adjusted' END,
      CASE WHEN v_delta > 0 THEN '+' ELSE '' END, trim_scale(v_delta), v_prod.name), p->>'note', 'product', v_prod.id);
  RETURN jsonb_build_object('productId', v_prod.id);
END;
$$;

-- -----------------------------------------------------------------------------
-- Selling
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_op_sale(p_store public.stores, p_actor jsonb, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_branch public.branches%ROWTYPE; v_offline boolean := COALESCE((p->>'offline')::boolean, false);
  v_id uuid := (p->>'id')::uuid; v_shift public.shifts%ROWTYPE; v_customer public.customers%ROWTYPE;
  v_line record; v_prod public.products%ROWTYPE; v_need record; v_have numeric;
  v_total numeric := 0; v_count numeric := 0; v_cost numeric := 0; v_paid numeric; v_excess numeric; v_credit numeric;
  v_payments jsonb; v_tendered numeric := (p->>'amountTendered')::numeric; v_seq bigint; v_receipt text; v_sold timestamptz;
BEGIN
  v_branch := private.slice3_branch(p_store.id, p_actor, (p->>'branchId')::uuid);
  IF v_id IS NULL OR jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: The cart is empty.' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_line IN SELECT value AS i, ordinality AS n FROM jsonb_array_elements(p->'items') WITH ORDINALITY LOOP
    IF (v_line.i->>'quantity')::numeric IS NULL OR (v_line.i->>'quantity')::numeric <= 0
       OR (v_line.i->>'unitPrice')::numeric IS NULL OR (v_line.i->>'unitPrice')::numeric <= 0 THEN
      RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Invalid price or quantity for %.', v_line.i->>'name' USING ERRCODE = 'check_violation';
    END IF;
    v_total := v_total + (v_line.i->>'unitPrice')::numeric * (v_line.i->>'quantity')::numeric;
    v_count := v_count + (v_line.i->>'quantity')::numeric;
    IF v_line.i->>'productId' IS NOT NULL THEN
      SELECT * INTO v_prod FROM public.products WHERE id = (v_line.i->>'productId')::uuid AND store_id = p_store.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'SLICE3_NOT_FOUND: % is no longer in the product list.', v_line.i->>'name' USING ERRCODE = 'no_data_found';
      END IF;
      -- an offline sale already happened at the old price; record what was charged
      IF NOT v_offline AND round(v_prod.selling_price) <> round((v_line.i->>'unitPrice')::numeric) THEN
        RAISE EXCEPTION 'SLICE3_CONFLICT: The price of % is now %. Remove it from the cart and add it again.',
          v_prod.name, trim_scale(v_prod.selling_price) USING ERRCODE = 'unique_violation';
      END IF;
      v_cost := v_cost + v_prod.cost_price * (v_line.i->>'quantity')::numeric;
    END IF;
  END LOOP;

  IF NOT v_offline THEN
    FOR v_need IN SELECT (value->>'productId')::uuid AS pid, min(value->>'name') AS name, sum((value->>'quantity')::numeric) AS qty
      FROM jsonb_array_elements(p->'items') WHERE value->>'productId' IS NOT NULL GROUP BY 1 LOOP
      SELECT quantity INTO v_have FROM public.product_stock WHERE product_id = v_need.pid AND branch_id = v_branch.id;
      IF COALESCE(v_have, 0) < v_need.qty THEN
        RAISE EXCEPTION 'SLICE3_CONFLICT: Only % of % left. Another till may have just sold some.',
          trim_scale(GREATEST(COALESCE(v_have, 0), 0)), v_need.name USING ERRCODE = 'unique_violation';
      END IF;
    END LOOP;
  END IF;

  v_payments := COALESCE(p->'payments', '[]'::jsonb);
  SELECT sum((value->>'amount')::numeric) INTO v_paid FROM jsonb_array_elements(v_payments);
  IF v_paid IS NULL OR v_paid < v_total OR v_tendered IS NULL OR v_tendered < v_total THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Amount paid cannot be less than the total.' USING ERRCODE = 'check_violation';
  END IF;
  v_excess := v_paid - v_total; -- change given back always comes out of the cash part
  IF v_excess > COALESCE((SELECT sum((value->>'amount')::numeric) FROM jsonb_array_elements(v_payments) WHERE value->>'method' = 'cash'), 0) THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Payments add up to more than the total.' USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(sum((value->>'amount')::numeric), 0) INTO v_credit FROM jsonb_array_elements(v_payments) WHERE value->>'method' = 'credit';
  IF p->>'customerId' IS NOT NULL THEN
    SELECT * INTO v_customer FROM public.customers WHERE id = (p->>'customerId')::uuid AND store_id = p_store.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Customer not found.' USING ERRCODE = 'no_data_found'; END IF;
  END IF;
  IF v_credit > 0 AND v_customer.id IS NULL THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Select a customer for credit sales.' USING ERRCODE = 'check_violation';
  END IF;

  IF p->>'shiftId' IS NOT NULL THEN
    SELECT * INTO v_shift FROM public.shifts WHERE id = (p->>'shiftId')::uuid AND branch_id = v_branch.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Shift not found. Open a shift first.' USING ERRCODE = 'no_data_found'; END IF;
    IF v_shift.status <> 'open' AND NOT v_offline THEN
      RAISE EXCEPTION 'SLICE3_CONFLICT: This shift is already closed. Open a new shift.' USING ERRCODE = 'unique_violation';
    END IF;
  END IF;

  v_sold := CASE WHEN v_offline THEN LEAST(now(), GREATEST(COALESCE((p->>'soldAt')::timestamptz, now()), now() - interval '60 days')) ELSE now() END;
  v_seq := private.slice3_take_branch_number(v_branch.id, 'receipt');
  v_receipt := private.slice3_ensure_branch_settings(v_branch.id) || '-' || v_seq;

  INSERT INTO public.sales (id, business_id, store_id, branch_id, shift_id, receipt_seq, receipt_number, offline_receipt_number,
    cashier_type, cashier_id, cashier_name, customer_id, customer_name, item_count, subtotal, total_amount, cost_total,
    amount_tendered, change_due, currency, sold_at, source, device_ref)
  VALUES (v_id, p_store.business_id, p_store.id, v_branch.id, v_shift.id, v_seq, v_receipt, p->>'offlineReceiptNumber',
    p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name', v_customer.id, v_customer.name, v_count, v_total, v_total, v_cost,
    v_tendered, v_tendered - v_total, p_store.currency, v_sold, CASE WHEN v_offline THEN 'offline_sync' ELSE 'online' END, p_actor->>'deviceRef');

  INSERT INTO public.sale_items (sale_id, line_no, product_id, is_unlisted, name, barcode, category, unit_price, unit_cost, quantity, line_total)
  SELECT v_id, t.n, pr.id, pr.id IS NULL, t.i->>'name', pr.barcode, pr.category, (t.i->>'unitPrice')::numeric, COALESCE(pr.cost_price, 0),
    (t.i->>'quantity')::numeric, (t.i->>'unitPrice')::numeric * (t.i->>'quantity')::numeric
  FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS t(i, n)
  LEFT JOIN public.products pr ON pr.id = (t.i->>'productId')::uuid;

  FOR v_line IN SELECT value AS i FROM jsonb_array_elements(v_payments) LOOP
    v_paid := (v_line.i->>'amount')::numeric;
    IF v_line.i->>'method' = 'cash' AND v_excess > 0 THEN
      v_have := LEAST(v_excess, v_paid); v_paid := v_paid - v_have; v_excess := v_excess - v_have;
    END IF;
    IF v_paid > 0 THEN
      INSERT INTO public.sale_payments (sale_id, method, provider, amount) VALUES (v_id, v_line.i->>'method', v_line.i->>'provider', v_paid);
    END IF;
  END LOOP;

  INSERT INTO public.stock_movements (business_id, store_id, branch_id, product_id, quantity_delta, reason, unit_cost,
    reference_type, reference_id, actor_type, actor_id, actor_name, occurred_at)
  SELECT p_store.business_id, p_store.id, v_branch.id, si.product_id, -sum(si.quantity), 'sale', max(si.unit_cost),
    'sale', v_id, p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name', v_sold
  FROM public.sale_items si WHERE si.sale_id = v_id AND si.product_id IS NOT NULL GROUP BY si.product_id ORDER BY si.product_id;

  IF v_credit > 0 THEN
    INSERT INTO public.credit_entries (business_id, store_id, branch_id, customer_id, sale_id, amount, created_at)
    VALUES (p_store.business_id, p_store.id, v_branch.id, v_customer.id, v_id, v_credit, v_sold);
  END IF;
  PERFORM private.slice3_log(p_store, v_branch.id, p_actor, 'sale', format('Completed sale %s (%s)', v_receipt, trim_scale(v_total)),
    CASE WHEN v_offline THEN 'Sold offline' END, 'sale', v_id);
  RETURN jsonb_build_object('saleId', v_id, 'receiptNumber', v_receipt, 'soldAt', v_sold);
END;
$$;

-- -----------------------------------------------------------------------------
-- Voids & refunds
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_refund_sale(
  p_store public.stores, p_requester jsonb, p_approver jsonb, p jsonb, p_request_id uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_sale public.sales%ROWTYPE; v_refund uuid := COALESCE((p->>'refundId')::uuid, gen_random_uuid());
  v_void boolean := p->>'type' = 'void'; v_method text := COALESCE(p->>'method', 'cash'); v_total numeric := 0;
  v_item record; v_li record; v_left numeric; v_take numeric; v_lines jsonb := '[]'::jsonb;
  v_credit public.credit_entries%ROWTYPE; v_applied numeric := 0; v_shift uuid; v_status text;
BEGIN
  IF p_approver->>'type' IS NULL OR p_approver->>'type' NOT IN ('manager', 'assistant_manager') THEN
    RAISE EXCEPTION 'SLICE3_FORBIDDEN: Manager or assistant manager approval is required.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_requester->>'type' = 'cashier' AND p_requester->>'id' = p_approver->>'id' THEN
    RAISE EXCEPTION 'SLICE3_FORBIDDEN: Cashiers cannot approve their own void or refund.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_sale FROM public.sales WHERE id = (p->>'saleId')::uuid AND store_id = p_store.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Sale not found.' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM private.slice3_branch(p_store.id, p_approver, v_sale.branch_id);
  IF v_sale.status = 'voided' THEN
    RAISE EXCEPTION 'SLICE3_CONFLICT: This sale is already voided.' USING ERRCODE = 'unique_violation';
  END IF;

  IF v_void THEN
    FOR v_li IN SELECT * FROM public.sale_items WHERE sale_id = v_sale.id AND quantity > refunded_quantity ORDER BY line_no LOOP
      v_lines := v_lines || jsonb_build_object('id', v_li.id, 'qty', v_li.quantity - v_li.refunded_quantity);
    END LOOP;
  ELSE
    FOR v_item IN SELECT value->>'productId' AS pid, value->>'name' AS name, sum((value->>'quantity')::numeric) AS qty
      FROM jsonb_array_elements(p->'items') GROUP BY 1, 2 LOOP
      v_left := v_item.qty;
      FOR v_li IN SELECT * FROM public.sale_items WHERE sale_id = v_sale.id AND product_id IS NOT DISTINCT FROM v_item.pid::uuid
        AND name = v_item.name AND quantity > refunded_quantity ORDER BY line_no LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, v_li.quantity - v_li.refunded_quantity);
        v_left := v_left - v_take;
        v_lines := v_lines || jsonb_build_object('id', v_li.id, 'qty', v_take);
      END LOOP;
      IF v_left > 0 OR v_item.qty <= 0 THEN
        RAISE EXCEPTION 'SLICE3_CONFLICT: That many % cannot be refunded on this receipt.', v_item.name USING ERRCODE = 'unique_violation';
      END IF;
    END LOOP;
  END IF;
  SELECT COALESCE(sum(si.unit_price * (l.value->>'qty')::numeric), 0) INTO v_total
  FROM jsonb_array_elements(v_lines) l JOIN public.sale_items si ON si.id = (l.value->>'id')::uuid;
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Select at least one item to refund.' USING ERRCODE = 'check_violation';
  END IF;

  -- goods bought on credit: cancel the debt first, only pay out what was really paid
  SELECT * INTO v_credit FROM public.credit_entries WHERE sale_id = v_sale.id FOR UPDATE;
  IF FOUND AND v_credit.balance > 0 THEN
    v_applied := LEAST(v_credit.balance, v_total);
    UPDATE public.credit_entries SET written_off_amount = written_off_amount + v_applied,
      settled_at = CASE WHEN balance - v_applied <= 0 THEN now() END WHERE id = v_credit.id;
  END IF;
  IF v_applied >= v_total THEN v_method := 'credit'; END IF;
  IF v_method = 'credit' AND v_applied < v_total THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Choose how the money is given back.' USING ERRCODE = 'check_violation';
  END IF;

  -- money leaves the drawer of the person giving it back
  v_shift := COALESCE(private.slice3_open_shift_of(v_sale.branch_id, (p_requester->>'id')::uuid),
    (SELECT id FROM public.shifts WHERE id = v_sale.shift_id AND status = 'open'),
    private.slice3_open_shift_of(v_sale.branch_id, (p_approver->>'id')::uuid));

  INSERT INTO public.sale_refunds (id, business_id, store_id, branch_id, sale_id, kind, refund_method, total_refunded, credit_applied,
    reason, note, shift_id, approval_request_id, requested_by_type, requested_by_id, requested_by_name,
    approved_by_type, approved_by_id, approved_by_name, device_ref)
  VALUES (v_refund, p_store.business_id, p_store.id, v_sale.branch_id, v_sale.id, CASE WHEN v_void THEN 'void' ELSE 'refund' END,
    v_method, v_total, v_applied, COALESCE(NULLIF(btrim(p->>'reason'), ''), 'Not given'), NULLIF(btrim(p->>'note'), ''), v_shift, p_request_id,
    p_requester->>'type', (p_requester->>'id')::uuid, p_requester->>'name',
    p_approver->>'type', (p_approver->>'id')::uuid, p_approver->>'name', p_requester->>'deviceRef');
  INSERT INTO public.sale_refund_items (refund_id, sale_item_id, product_id, name, unit_price, quantity, amount, restocked)
  SELECT v_refund, si.id, si.product_id, si.name, si.unit_price, (l.value->>'qty')::numeric, si.unit_price * (l.value->>'qty')::numeric, si.product_id IS NOT NULL
  FROM jsonb_array_elements(v_lines) l JOIN public.sale_items si ON si.id = (l.value->>'id')::uuid;
  UPDATE public.sale_items si SET refunded_quantity = si.refunded_quantity + (l.value->>'qty')::numeric
  FROM jsonb_array_elements(v_lines) l WHERE si.id = (l.value->>'id')::uuid;
  INSERT INTO public.stock_movements (business_id, store_id, branch_id, product_id, quantity_delta, reason, unit_cost,
    reference_type, reference_id, actor_type, actor_id, actor_name)
  SELECT p_store.business_id, p_store.id, v_sale.branch_id, si.product_id, sum((l.value->>'qty')::numeric),
    CASE WHEN v_void THEN 'void' ELSE 'refund' END, max(si.unit_cost), 'sale_refund', v_refund,
    p_approver->>'type', (p_approver->>'id')::uuid, p_approver->>'name'
  FROM jsonb_array_elements(v_lines) l JOIN public.sale_items si ON si.id = (l.value->>'id')::uuid
  WHERE si.product_id IS NOT NULL GROUP BY si.product_id;

  v_status := CASE WHEN v_sale.refunded_total + v_total >= v_sale.total_amount THEN 'voided' ELSE 'partially_refunded' END;
  UPDATE public.sales SET refunded_total = refunded_total + v_total, status = v_status,
    voided_at = CASE WHEN v_status = 'voided' THEN now() END WHERE id = v_sale.id;
  PERFORM private.slice3_log(p_store, v_sale.branch_id, p_approver, CASE WHEN v_void THEN 'void' ELSE 'refund' END,
    format('%s %s (%s)', CASE WHEN v_void THEN 'Voided sale' ELSE 'Refunded on' END, v_sale.receipt_number, trim_scale(v_total)),
    format('%s · Requested by %s', p->>'reason', p_requester->>'name'), 'sale', v_sale.id);
  RETURN jsonb_build_object('refundId', v_refund, 'status', v_status, 'total', v_total);
END;
$$;

CREATE OR REPLACE FUNCTION private.slice3_op_approval(p_store public.stores, p_actor jsonb, p_approver jsonb, p_kind text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_sale public.sales%ROWTYPE; v_req public.approval_requests%ROWTYPE; v_by jsonb; v_ok boolean;
BEGIN
  IF p_kind = 'approval.submit' THEN
    SELECT * INTO v_sale FROM public.sales WHERE id = (p->>'saleId')::uuid AND store_id = p_store.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Sale not found.' USING ERRCODE = 'no_data_found'; END IF;
    PERFORM private.slice3_branch(p_store.id, p_actor, v_sale.branch_id);
    IF v_sale.status = 'voided' THEN RAISE EXCEPTION 'SLICE3_CONFLICT: This sale is already voided.' USING ERRCODE = 'unique_violation'; END IF;
    INSERT INTO public.approval_requests (id, business_id, store_id, branch_id, sale_id, kind, requested_by_type, requested_by_id,
      requested_by_name, reason, note, refund_method, items, amount)
    VALUES ((p->>'id')::uuid, p_store.business_id, p_store.id, v_sale.branch_id, v_sale.id, p->>'type', p_actor->>'type', (p_actor->>'id')::uuid,
      p_actor->>'name', p->>'reason', NULLIF(btrim(p->>'note'), ''), p->>'method', COALESCE(p->'items', '[]'::jsonb), (p->>'amount')::numeric);
    PERFORM private.slice3_log(p_store, v_sale.branch_id, p_actor, p->>'type',
      format('Sent %s approval request for %s', p->>'type', v_sale.receipt_number), p->>'reason', 'sale', v_sale.id);
    RETURN jsonb_build_object('requestId', p->>'id');
  END IF;

  v_by := COALESCE(p_approver, p_actor);
  PERFORM private.slice3_require_supervisor(v_by);
  SELECT * INTO v_req FROM public.approval_requests WHERE id = (p->>'requestId')::uuid AND store_id = p_store.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Request not found.' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM private.slice3_branch(p_store.id, v_by, v_req.branch_id);
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'SLICE3_CONFLICT: This request was already answered.' USING ERRCODE = 'unique_violation'; END IF;
  v_ok := p->>'decision' = 'approved';
  IF v_ok THEN
    PERFORM private.slice3_refund_sale(p_store,
      jsonb_build_object('type', v_req.requested_by_type, 'id', v_req.requested_by_id, 'name', v_req.requested_by_name), v_by,
      jsonb_build_object('saleId', v_req.sale_id, 'type', v_req.kind, 'items', v_req.items, 'method', v_req.refund_method,
        'reason', v_req.reason, 'note', v_req.note), v_req.id);
  ELSE
    PERFORM private.slice3_log(p_store, v_req.branch_id, v_by, v_req.kind, format('Rejected %s request', v_req.kind), p->>'note', 'sale', v_req.sale_id);
  END IF;
  UPDATE public.approval_requests SET status = CASE WHEN v_ok THEN 'approved' ELSE 'rejected' END, reviewed_by_type = v_by->>'type',
    reviewed_by_id = (v_by->>'id')::uuid, reviewed_by_name = v_by->>'name', reviewed_at = now(), review_note = NULLIF(btrim(p->>'note'), '')
  WHERE id = v_req.id;
  RETURN jsonb_build_object('requestId', v_req.id);
END;
$$;

-- -----------------------------------------------------------------------------
-- Shifts
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_op_shift(p_store public.stores, p_actor jsonb, p_kind text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_branch public.branches%ROWTYPE; v_shift public.shifts%ROWTYPE; t jsonb; v_counted numeric;
BEGIN
  IF p_kind = 'shift.open' THEN
    v_branch := private.slice3_branch(p_store.id, p_actor, (p->>'branchId')::uuid);
    IF private.slice3_open_shift_of(v_branch.id, (p_actor->>'id')::uuid) IS NOT NULL THEN
      RAISE EXCEPTION 'SLICE3_CONFLICT: You already have an open shift at this branch.' USING ERRCODE = 'unique_violation';
    END IF;
    INSERT INTO public.shifts (id, business_id, store_id, branch_id, opened_by_type, opened_by_id, opened_by_name, opening_float, device_ref)
    VALUES ((p->>'id')::uuid, p_store.business_id, p_store.id, v_branch.id, p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name',
      (p->>'openingFloat')::numeric, p_actor->>'deviceRef');
    PERFORM private.slice3_log(p_store, v_branch.id, p_actor, 'shift', format('Opened shift with float %s', p->>'openingFloat'), NULL, 'shift', (p->>'id')::uuid);
    RETURN jsonb_build_object('shiftId', p->>'id');
  END IF;

  SELECT * INTO v_shift FROM public.shifts WHERE id = (p->>'shiftId')::uuid AND store_id = p_store.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Shift not found.' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM private.slice3_branch(p_store.id, p_actor, v_shift.branch_id);

  IF p_kind = 'shift.close' THEN
    IF v_shift.opened_by_id IS DISTINCT FROM (p_actor->>'id')::uuid THEN PERFORM private.slice3_require_supervisor(p_actor); END IF;
    IF v_shift.status <> 'open' THEN RAISE EXCEPTION 'SLICE3_CONFLICT: This shift is already closed.' USING ERRCODE = 'unique_violation'; END IF;
    t := private.slice3_shift_totals(v_shift.id);
    v_counted := (p->>'countedCash')::numeric;
    UPDATE public.shifts SET status = 'closed', closed_at = now(), cash_sales = (t->>'cash')::numeric, momo_sales = (t->>'momo')::numeric,
      card_sales = (t->>'card')::numeric, credit_sales = (t->>'credit')::numeric, cash_refunds = (t->>'refunds')::numeric,
      cash_repayments = (t->>'repayments')::numeric, cash_expenses = (t->>'expenses')::numeric, expected_cash = (t->>'expected')::numeric,
      counted_cash = v_counted, variance = v_counted - (t->>'expected')::numeric, denominations = p->'denominations',
      close_note = NULLIF(btrim(p->>'note'), '')
    WHERE id = v_shift.id;
    PERFORM private.slice3_log(p_store, v_shift.branch_id, p_actor, 'shift',
      format('Closed shift (counted %s, expected %s)', trim_scale(v_counted), trim_scale((t->>'expected')::numeric)), NULLIF(btrim(p->>'note'), ''), 'shift', v_shift.id);
    RETURN jsonb_build_object('shiftId', v_shift.id, 'totals', t, 'variance', v_counted - (t->>'expected')::numeric);
  END IF;

  PERFORM private.slice3_require_supervisor(p_actor);
  IF v_shift.status <> 'closed' THEN RAISE EXCEPTION 'SLICE3_CONFLICT: Only a closed shift can be reviewed.' USING ERRCODE = 'unique_violation'; END IF;
  UPDATE public.shifts SET status = 'reviewed', reviewed_by_id = (p_actor->>'id')::uuid, reviewed_by_name = p_actor->>'name',
    reviewed_at = now(), review_note = NULLIF(btrim(p->>'note'), '') WHERE id = v_shift.id;
  PERFORM private.slice3_log(p_store, v_shift.branch_id, p_actor, 'shift', 'Reviewed shift for ' || v_shift.opened_by_name, p->>'note', 'shift', v_shift.id);
  RETURN jsonb_build_object('shiftId', v_shift.id);
END;
$$;

-- -----------------------------------------------------------------------------
-- Customers, credit repayments, expenses (all move drawer cash)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_op_cash(p_store public.stores, p_actor jsonb, p_kind text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_branch public.branches%ROWTYPE; v_cust public.customers%ROWTYPE; v_seq bigint; v_no text; v_left numeric; v_take numeric; e record;
  v_shift uuid; v_id uuid := (p->>'id')::uuid; v_owed numeric;
BEGIN
  v_branch := private.slice3_branch(p_store.id, p_actor, (p->>'branchId')::uuid);
  v_shift := private.slice3_open_shift_of(v_branch.id, (p_actor->>'id')::uuid);

  IF p_kind = 'customer.create' THEN
    BEGIN
      INSERT INTO public.customers (id, business_id, store_id, home_branch_id, name, phone, note, created_by_type, created_by_id, created_by_name)
      VALUES (v_id, p_store.business_id, p_store.id, v_branch.id, btrim(p->>'name'), NULLIF(btrim(p->>'phone'), ''), NULLIF(btrim(p->>'note'), ''),
        p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name');
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'SLICE3_CONFLICT: A customer with this phone number already exists.' USING ERRCODE = 'unique_violation';
    END;
    RETURN jsonb_build_object('customerId', v_id);
  ELSIF p_kind = 'expense.create' THEN
    -- drawer money: the spender's own shift, else the branch's only open drawer
    IF p->>'paidFrom' = 'Cash Drawer' THEN
      v_shift := COALESCE(v_shift, (SELECT id FROM public.shifts WHERE branch_id = v_branch.id AND status = 'open' ORDER BY opened_at DESC LIMIT 1));
    ELSE v_shift := NULL; END IF;
    INSERT INTO public.expenses (id, business_id, store_id, branch_id, shift_id, description, category, amount, paid_from,
      recorded_by_type, recorded_by_id, recorded_by_name)
    VALUES (v_id, p_store.business_id, p_store.id, v_branch.id, v_shift, p->>'description', p->>'category', (p->>'amount')::numeric, p->>'paidFrom',
      p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name');
    PERFORM private.slice3_log(p_store, v_branch.id, p_actor, 'expense', format('Recorded expense %s (%s)', p->>'description', p->>'amount'), p->>'paidFrom', 'expense', v_id);
    RETURN jsonb_build_object('expenseId', v_id);
  END IF;

  -- credit.repay: oldest debt first
  SELECT * INTO v_cust FROM public.customers WHERE id = (p->>'customerId')::uuid AND store_id = p_store.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Customer not found.' USING ERRCODE = 'no_data_found'; END IF;
  v_left := (p->>'amount')::numeric;
  SELECT COALESCE(sum(balance), 0) INTO v_owed FROM public.credit_entries WHERE customer_id = v_cust.id;
  IF v_left IS NULL OR v_left <= 0 OR v_left > v_owed THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: % owes %. Enter an amount up to that.', v_cust.name, trim_scale(v_owed) USING ERRCODE = 'check_violation';
  END IF;
  v_seq := private.slice3_take_branch_number(v_branch.id, 'payment');
  v_no := 'PAY-' || private.slice3_ensure_branch_settings(v_branch.id) || '-' || v_seq;
  INSERT INTO public.credit_repayments (id, business_id, store_id, branch_id, customer_id, shift_id, payment_seq, receipt_number, amount, method,
    provider, note, collected_by_type, collected_by_id, collected_by_name)
  VALUES (v_id, p_store.business_id, p_store.id, v_branch.id, v_cust.id, v_shift, v_seq, v_no, v_left, p->>'method', p->>'provider',
    NULLIF(btrim(p->>'note'), ''), p_actor->>'type', (p_actor->>'id')::uuid, p_actor->>'name');
  FOR e IN SELECT id, balance FROM public.credit_entries WHERE customer_id = v_cust.id AND balance > 0 ORDER BY created_at, id FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := LEAST(v_left, e.balance); v_left := v_left - v_take;
    UPDATE public.credit_entries SET paid_amount = paid_amount + v_take, settled_at = CASE WHEN e.balance - v_take <= 0 THEN now() END WHERE id = e.id;
    INSERT INTO public.credit_allocations (repayment_id, credit_entry_id, amount) VALUES (v_id, e.id, v_take);
  END LOOP;
  PERFORM private.slice3_log(p_store, v_branch.id, p_actor, 'credit', format('Collected credit payment %s from %s', p->>'amount', v_cust.name), v_no, 'credit_repayment', v_id);
  RETURN jsonb_build_object('repaymentId', v_id, 'receiptNumber', v_no);
END;
$$;

-- -----------------------------------------------------------------------------
-- Entry points (server only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.slice3_authorize(p_actor jsonb, p_store_id uuid)
RETURNS public.stores LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_store public.stores%ROWTYPE;
BEGIN
  SELECT * INTO v_store FROM public.stores WHERE id = p_store_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'SLICE3_NOT_FOUND: Store not found.' USING ERRCODE = 'no_data_found'; END IF;
  IF p_actor->>'type' = 'manager' THEN
    PERFORM private.slice2_assert_business_member((p_actor->>'id')::uuid, v_store.business_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.workers w WHERE w.id = (p_actor->>'id')::uuid AND w.store_id = p_store_id AND w.status = 'active'
      AND w.role = p_actor->>'type' AND w.branch_id = (p_actor->>'branchId')::uuid) THEN
    RAISE EXCEPTION 'SLICE3_FORBIDDEN: This staff account cannot use this store.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v_store;
END;
$$;

CREATE OR REPLACE FUNCTION public.slice3_apply_op(p_actor jsonb, p_approver jsonb, p_store_id uuid, p_op_id uuid, p_kind text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_store public.stores%ROWTYPE; v_prev private.store_ops%ROWTYPE; v_result jsonb;
BEGIN
  IF p_op_id IS NULL OR p_kind IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Invalid request.' USING ERRCODE = 'check_violation';
  END IF;
  v_store := private.slice3_authorize(p_actor, p_store_id);
  INSERT INTO private.store_sync (store_id) VALUES (p_store_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM private.store_sync WHERE store_id = p_store_id FOR UPDATE; -- one writer per store at a time

  SELECT * INTO v_prev FROM private.store_ops WHERE op_id = p_op_id;
  IF FOUND THEN
    IF v_prev.store_id <> p_store_id OR v_prev.kind <> p_kind THEN
      RAISE EXCEPTION 'SLICE3_CONFLICT: This request id was already used.' USING ERRCODE = 'unique_violation';
    END IF;
    RETURN v_prev.result || jsonb_build_object('replayed', true);
  END IF;

  v_result := CASE
    WHEN p_kind IN ('product.create', 'products.import', 'product.update', 'stock.adjust') THEN private.slice3_op_product(v_store, p_actor, p_kind, p_data)
    WHEN p_kind = 'sale.create' THEN private.slice3_op_sale(v_store, p_actor, p_data)
    WHEN p_kind = 'sale.refund' THEN private.slice3_refund_sale(v_store, p_actor, COALESCE(p_approver, p_actor), p_data, NULL)
    WHEN p_kind IN ('approval.submit', 'approval.resolve') THEN private.slice3_op_approval(v_store, p_actor, p_approver, p_kind, p_data)
    WHEN p_kind IN ('shift.open', 'shift.close', 'shift.review') THEN private.slice3_op_shift(v_store, p_actor, p_kind, p_data)
    WHEN p_kind IN ('customer.create', 'expense.create', 'credit.repay') THEN private.slice3_op_cash(v_store, p_actor, p_kind, p_data)
  END;
  IF v_result IS NULL THEN
    RAISE EXCEPTION 'SLICE3_VALIDATION_ERROR: Unknown operation.' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO private.store_ops (op_id, store_id, kind, actor_type, actor_id, result)
  VALUES (p_op_id, p_store_id, p_kind, p_actor->>'type', (p_actor->>'id')::uuid, v_result);
  UPDATE private.store_sync SET version = version + 1 WHERE store_id = p_store_id;
  RETURN v_result;
END;
$$;

-- Everything a device shows. Workers only get their own branch, and cashiers
-- never receive cost prices. Returns {"unchanged": true} when up to date.
CREATE OR REPLACE FUNCTION public.slice3_store_snapshot(p_actor jsonb, p_store_id uuid, p_known_version bigint, p_days integer DEFAULT 90, p_max_sales integer DEFAULT 2000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_version bigint; v_branch uuid; v_cost boolean := p_actor->>'type' <> 'cashier'; v_since timestamptz;
BEGIN
  PERFORM private.slice3_authorize(p_actor, p_store_id);
  SELECT version INTO v_version FROM private.store_sync WHERE store_id = p_store_id;
  v_version := COALESCE(v_version, 0);
  IF p_known_version = v_version THEN RETURN jsonb_build_object('unchanged', true, 'version', v_version); END IF;
  IF p_actor->>'type' <> 'manager' THEN v_branch := (p_actor->>'branchId')::uuid; END IF;
  v_since := now() - make_interval(days => LEAST(GREATEST(p_days, 1), 400));

  RETURN jsonb_build_object(
    'version', v_version,
    'products', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category, 'barcode', p.barcode,
        'costPrice', CASE WHEN v_cost THEN p.cost_price ELSE 0 END, 'sellingPrice', p.selling_price, 'isQuickPick', p.is_quick_pick,
        'lowStockThreshold', p.low_stock_threshold,
        'stock', COALESCE((SELECT jsonb_object_agg(ps.branch_id, ps.quantity) FROM public.product_stock ps
          WHERE ps.product_id = p.id AND (v_branch IS NULL OR ps.branch_id = v_branch)), '{}'::jsonb)) ORDER BY p.created_at DESC, p.name)
      FROM public.products p WHERE p.store_id = p_store_id AND p.status = 'active'), '[]'::jsonb),
    'sales', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'receiptNumber', s.receipt_number, 'branchId', s.branch_id,
        'workerId', s.cashier_id, 'workerName', s.cashier_name, 'totalAmount', s.total_amount, 'amountTendered', s.amount_tendered,
        'changeDue', s.change_due, 'createdAt', s.sold_at, 'status', s.status, 'voidedAt', s.voided_at, 'customerId', s.customer_id,
        'customerName', s.customer_name, 'shiftId', s.shift_id,
        'items', (SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'name', i.name, 'unitPrice', i.unit_price, 'quantity', i.quantity,
            'subtotal', i.line_total, 'isUnlisted', i.is_unlisted, 'unitCost', CASE WHEN v_cost AND NOT i.is_unlisted THEN i.unit_cost END) ORDER BY i.line_no)
          FROM public.sale_items i WHERE i.sale_id = s.id),
        'payments', (SELECT jsonb_agg(jsonb_build_object('method', y.method, 'provider', y.provider, 'amount', y.amount)) FROM public.sale_payments y WHERE y.sale_id = s.id),
        'refunds', (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'method', r.refund_method, 'total', r.total_refunded,
            'creditApplied', r.credit_applied, 'reason', r.reason, 'note', r.note, 'shiftId', r.shift_id, 'requestedById', r.requested_by_id,
            'requestedByName', r.requested_by_name, 'approvedById', r.approved_by_id, 'approvedByName', r.approved_by_name, 'createdAt', r.occurred_at,
            'items', (SELECT jsonb_agg(jsonb_build_object('productId', ri.product_id, 'name', ri.name, 'unitPrice', ri.unit_price,
              'quantity', ri.quantity, 'subtotal', ri.amount)) FROM public.sale_refund_items ri WHERE ri.refund_id = r.id)) ORDER BY r.occurred_at)
          FROM public.sale_refunds r WHERE r.sale_id = s.id)) ORDER BY s.sold_at DESC, s.receipt_seq DESC)
      FROM (SELECT * FROM public.sales x WHERE x.store_id = p_store_id AND (v_branch IS NULL OR x.branch_id = v_branch) AND x.sold_at >= v_since
        ORDER BY x.sold_at DESC LIMIT LEAST(GREATEST(p_max_sales, 1), 5000)) s), '[]'::jsonb),
    'shifts', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'business_id' - 'store_id' - 'device_ref' - 'updated_at' ORDER BY h.opened_at DESC)
      FROM public.shifts h WHERE h.store_id = p_store_id AND (v_branch IS NULL OR h.branch_id = v_branch) AND (h.opened_at >= v_since OR h.status = 'open')), '[]'::jsonb),
    'approvals', COALESCE((SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object('receipt_number', s.receipt_number) ORDER BY a.requested_at DESC)
      FROM public.approval_requests a JOIN public.sales s ON s.id = a.sale_id
      WHERE a.store_id = p_store_id AND (v_branch IS NULL OR a.branch_id = v_branch) AND (a.requested_at >= v_since OR a.status = 'pending')), '[]'::jsonb),
    'customers', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'branchId', c.home_branch_id, 'name', c.name, 'phone', c.phone,
        'note', c.note, 'createdAt', c.created_at) ORDER BY c.created_at DESC) FROM public.customers c WHERE c.store_id = p_store_id AND c.status <> 'archived'), '[]'::jsonb),
    'creditEntries', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'customerId', e.customer_id, 'customerName', c.name, 'branchId', e.branch_id,
        'saleId', e.sale_id, 'receiptNumber', s.receipt_number, 'amount', e.amount, 'paidAmount', e.paid_amount, 'balance', e.balance,
        'createdAt', e.created_at, 'settledAt', e.settled_at) ORDER BY e.created_at DESC)
      FROM public.credit_entries e JOIN public.customers c ON c.id = e.customer_id JOIN public.sales s ON s.id = e.sale_id
      WHERE e.store_id = p_store_id AND (e.balance > 0 OR e.created_at >= v_since)), '[]'::jsonb),
    'creditRepayments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'customerId', r.customer_id, 'customerName', c.name, 'branchId', r.branch_id,
        'shiftId', r.shift_id, 'amount', r.amount, 'method', r.method, 'provider', r.provider, 'collectedById', r.collected_by_id,
        'collectedByName', r.collected_by_name, 'receiptNumber', r.receipt_number, 'note', r.note, 'createdAt', r.occurred_at) ORDER BY r.occurred_at DESC)
      FROM public.credit_repayments r JOIN public.customers c ON c.id = r.customer_id
      WHERE r.store_id = p_store_id AND (v_branch IS NULL OR r.branch_id = v_branch) AND r.occurred_at >= v_since), '[]'::jsonb),
    'expenses', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'branchId', x.branch_id, 'shiftId', x.shift_id, 'description', x.description,
        'category', x.category, 'amount', x.amount, 'paidFrom', x.paid_from, 'recordedBy', x.recorded_by_name, 'createdAt', x.occurred_at) ORDER BY x.occurred_at DESC)
      FROM public.expenses x WHERE x.store_id = p_store_id AND (v_branch IS NULL OR x.branch_id = v_branch) AND x.occurred_at >= v_since), '[]'::jsonb),
    'activity', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'branchId', l.branch_id, 'kind', l.kind, 'actorId', l.actor_id, 'actorName', l.actor_name,
        'actorType', l.actor_type, 'summary', l.summary, 'details', l.details, 'createdAt', l.occurred_at) ORDER BY l.occurred_at DESC)
      FROM (SELECT * FROM public.store_activity z WHERE z.store_id = p_store_id AND (v_branch IS NULL OR z.branch_id = v_branch)
        ORDER BY z.occurred_at DESC LIMIT 250) l), '[]'::jsonb)
  );
END;
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname LIKE 'slice3_%' AND n.nspname IN ('public', 'private') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
    IF f.nspname = 'public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig); END IF;
  END LOOP;
END;
$$;
