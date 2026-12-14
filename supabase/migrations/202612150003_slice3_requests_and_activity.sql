-- =============================================================================
-- Slice 3C: Restock requests, customer item requests, stock counts,
-- shift handover notes, store activity feed.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.restock_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  product_name text NOT NULL,
  stock_at_request numeric(12,3) NOT NULL,
  requested_qty numeric(12,3) NOT NULL CHECK (requested_qty > 0),
  approved_qty numeric(12,3) CHECK (approved_qty IS NULL OR approved_qty > 0),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  requested_by_type text NOT NULL CHECK (requested_by_type IN ('manager','assistant_manager','cashier')),
  requested_by_id uuid,
  requested_by_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','received')),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT restock_requests_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT restock_requests_product_fkey FOREIGN KEY (product_id, store_id, business_id)
    REFERENCES public.products(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS restock_requests_branch_status_idx
  ON public.restock_requests (branch_id, status, requested_at DESC);

-- "A customer asked for something we don't stock"
CREATE TABLE IF NOT EXISTS public.item_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  item_name text NOT NULL CHECK (char_length(btrim(item_name)) BETWEEN 1 AND 160),
  customer_phone text CHECK (customer_phone IS NULL OR (char_length(customer_phone) <= 32 AND customer_phone ~ '^[0-9+()\s-]*$')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  requested_by_type text NOT NULL CHECK (requested_by_type IN ('manager','assistant_manager','cashier')),
  requested_by_id uuid,
  requested_by_name text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ordered','stocked','dismissed')),
  linked_product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT item_requests_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS item_requests_branch_status_idx
  ON public.item_requests (branch_id, status, created_at DESC);

-- Physical stock counts. Accepting one records count_adjustment movements for
-- the difference (counted - stock at count time), so sales made after the count
-- are not wiped out.
CREATE TABLE IF NOT EXISTS public.stock_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  category text NOT NULL DEFAULT 'All' CHECK (char_length(category) BETWEEN 1 AND 60),
  counted_by_type text NOT NULL CHECK (counted_by_type IN ('manager','assistant_manager','cashier')),
  counted_by_id uuid,
  counted_by_name text NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','accepted','rejected')),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  counted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_counts_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS stock_counts_branch_status_idx ON public.stock_counts (branch_id, status, counted_at DESC);

CREATE TABLE IF NOT EXISTS public.stock_count_lines (
  count_id uuid NOT NULL REFERENCES public.stock_counts(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name text NOT NULL,
  category text,
  system_stock numeric(12,3) NOT NULL,
  counted_stock numeric(12,3) NOT NULL CHECK (counted_stock >= 0),
  variance numeric(12,3) GENERATED ALWAYS AS (counted_stock - system_stock) STORED,
  PRIMARY KEY (count_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.handover_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE RESTRICT,
  author_type text NOT NULL CHECK (author_type IN ('manager','assistant_manager','cashier')),
  author_id uuid,
  author_name text NOT NULL,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT handover_notes_branch_fkey FOREIGN KEY (branch_id, store_id, business_id)
    REFERENCES public.branches(id, store_id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS handover_notes_branch_time_idx ON public.handover_notes (branch_id, created_at DESC);

-- Readable feed for managers ("who did what"); no 250-entry cap any more.
CREATE TABLE IF NOT EXISTS public.store_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  store_id uuid NOT NULL,
  branch_id uuid,
  kind text NOT NULL CHECK (kind IN ('sale','void','refund','shift','stock','credit','expense','staff','security','settings')),
  actor_type text NOT NULL CHECK (actor_type IN ('manager','assistant_manager','cashier','system')),
  actor_id uuid,
  actor_name text NOT NULL,
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 300),
  details text CHECK (details IS NULL OR char_length(details) <= 1000),
  reference_type text,
  reference_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_activity_store_fkey FOREIGN KEY (store_id, business_id)
    REFERENCES public.stores(id, business_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS store_activity_store_time_idx ON public.store_activity (store_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS store_activity_branch_time_idx ON public.store_activity (branch_id, occurred_at DESC);

-- Permanent: count lines, handover notes, activity
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_count_lines','handover_notes','store_activity'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_append_only', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.slice3_append_only()',
      'trg_' || t || '_append_only', t
    );
  END LOOP;
  FOREACH t IN ARRAY ARRAY['restock_requests','item_requests','stock_counts'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_updated_at', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.set_updated_at()',
      'trg_' || t || '_updated_at', t
    );
  END LOOP;
  FOREACH t IN ARRAY ARRAY['restock_requests','item_requests','stock_counts','handover_notes','store_activity'] LOOP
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

ALTER TABLE public.stock_count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_count_lines FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stock_count_lines FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.stock_count_lines TO authenticated, service_role;
DROP POLICY IF EXISTS stock_count_lines_select_members ON public.stock_count_lines;
CREATE POLICY stock_count_lines_select_members ON public.stock_count_lines FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stock_counts c WHERE c.id = count_id AND authz.is_business_member(c.business_id)));
