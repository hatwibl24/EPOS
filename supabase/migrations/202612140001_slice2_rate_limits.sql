-- =============================================================================
-- Slice 2: Shared server-side rate limiting
-- Used by the Node API for public endpoints (worker shop lookup, worker PIN
-- sign-in, device code requests) where no signed-in identity exists yet.
-- =============================================================================

CREATE TABLE IF NOT EXISTS private.api_rate_limits (
  bucket_key text PRIMARY KEY
    CONSTRAINT api_rate_limits_bucket_key_chk
    CHECK (char_length(bucket_key) BETWEEN 3 AND 200),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  hit_count integer NOT NULL DEFAULT 0
    CONSTRAINT api_rate_limits_hit_count_chk
    CHECK (hit_count BETWEEN 0 AND 1000000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS api_rate_limits_updated_idx
  ON private.api_rate_limits (updated_at);

COMMENT ON TABLE private.api_rate_limits IS
  'Server-only fixed-window rate-limit counters keyed by an opaque bucket key (e.g. hashed IP + endpoint).';

REVOKE ALL ON TABLE private.api_rate_limits
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE private.api_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.api_rate_limits FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- Count one hit in a bucket; returns whether it is allowed.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_hit_rate_limit(
  p_bucket_key text,
  p_max integer,
  p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval;
  v_row private.api_rate_limits%ROWTYPE;
BEGIN
  IF p_bucket_key IS NULL
     OR char_length(p_bucket_key) NOT BETWEEN 3 AND 200
     OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 10000
     OR p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400 THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid rate limit parameters.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_window := make_interval(secs => p_window_seconds);

  INSERT INTO private.api_rate_limits AS r (bucket_key, window_started_at, hit_count, updated_at)
  VALUES (p_bucket_key, v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN r.window_started_at + v_window <= v_now THEN v_now
      ELSE r.window_started_at
    END,
    hit_count = CASE
      WHEN r.window_started_at + v_window <= v_now THEN 1
      ELSE LEAST(r.hit_count + 1, 1000000)
    END,
    updated_at = v_now
  RETURNING r.* INTO v_row;

  RETURN jsonb_build_object(
    'allowed', v_row.hit_count <= p_max,
    'remaining', GREATEST(p_max - v_row.hit_count, 0),
    'retryAfterSeconds', CASE
      WHEN v_row.hit_count <= p_max THEN 0
      ELSE GREATEST(1, ceil(extract(epoch FROM (v_row.window_started_at + v_window - v_now)))::integer)
    END
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- Housekeeping: delete stale buckets.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.slice2_purge_rate_limits(
  p_older_than_seconds integer DEFAULT 86400
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted integer;
BEGIN
  IF p_older_than_seconds IS NULL OR p_older_than_seconds NOT BETWEEN 60 AND 2592000 THEN
    RAISE EXCEPTION 'SLICE2_VALIDATION_ERROR: Invalid purge window.'
      USING ERRCODE = 'check_violation';
  END IF;

  DELETE FROM private.api_rate_limits
  WHERE updated_at < now() - make_interval(secs => p_older_than_seconds);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('deleted', v_deleted);
END;
$$;

ALTER FUNCTION public.slice2_hit_rate_limit(text, integer, integer) OWNER TO postgres;
ALTER FUNCTION public.slice2_purge_rate_limits(integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.slice2_hit_rate_limit(text, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.slice2_purge_rate_limits(integer)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.slice2_hit_rate_limit(text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.slice2_purge_rate_limits(integer) TO service_role;
