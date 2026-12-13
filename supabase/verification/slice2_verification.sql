-- =============================================================================
-- Slice 2 functional verification (safe to run on production).
-- Everything runs inside one DO block that ends by raising an exception, so
-- every row it creates is rolled back. The exception message carries the
-- results: "SLICE2_TEST_RESULTS: <n> passed, <m> failed | <details>".
-- =============================================================================
DO $verify$
DECLARE
  v_results text[] := ARRAY[]::text[];
  v_fail integer := 0;
  v_pass integer := 0;
  v_mgr uuid;
  v_other_mgr uuid;
  v_branch record;
  v_worker jsonb;
  v_worker_id uuid;
  v_res jsonb;
  v_staff jsonb;
  v_hash text := repeat('ab', 64);
  v_salt text := repeat('cd', 16);
  v_token text := repeat('e1', 32);
  v_err text;
  i integer;
BEGIN
  -- Pick a real manager who is an active member of a business with an active branch
  SELECT bm.manager_id INTO v_mgr
  FROM public.business_memberships bm
  JOIN public.businesses bz ON bz.id = bm.business_id AND bz.status = 'active'
  JOIN public.stores s ON s.business_id = bm.business_id AND s.status = 'active'
  JOIN public.branches b ON b.store_id = s.id AND b.status = 'active'
  WHERE bm.status = 'active'
  ORDER BY b.created_at
  LIMIT 1;

  SELECT b.id, b.name, b.location, b.store_id INTO v_branch
  FROM public.branches b
  JOIN public.stores s ON s.id = b.store_id
  JOIN public.business_memberships bm ON bm.business_id = s.business_id AND bm.manager_id = v_mgr AND bm.status = 'active'
  WHERE b.status = 'active' AND s.status = 'active'
  ORDER BY b.created_at LIMIT 1;

  -- A manager who is NOT a member of that branch's business
  SELECT m.id INTO v_other_mgr FROM public.managers m
  WHERE NOT EXISTS (
    SELECT 1 FROM public.business_memberships bm JOIN public.stores s ON s.business_id = bm.business_id
    WHERE bm.manager_id = m.id AND s.id = v_branch.store_id AND bm.status = 'active')
  LIMIT 1;

  -- 1. create worker
  v_worker := public.slice2_create_worker(v_mgr, v_branch.id, '  Zz  Verify   Cashier ', 'cashier', NULL, v_hash, v_salt, 'scrypt-v1');
  v_worker_id := (v_worker->>'id')::uuid;
  IF v_worker->>'fullName' = 'Zz Verify Cashier' THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'create: name not normalized'::text); END IF;

  -- 2. duplicate name rejected
  BEGIN
    PERFORM public.slice2_create_worker(v_mgr, v_branch.id, 'zz verify cashier', 'cashier', NULL, v_hash, v_salt, 'scrypt-v1');
    v_fail := v_fail + 1; v_results := array_append(v_results, 'duplicate name was accepted'::text);
  EXCEPTION WHEN unique_violation THEN v_pass := v_pass + 1;
  END;

  -- 3. non-member manager forbidden
  IF v_other_mgr IS NOT NULL THEN
    BEGIN
      PERFORM public.slice2_create_worker(v_other_mgr, v_branch.id, 'Intruder', 'cashier', NULL, v_hash, v_salt, 'scrypt-v1');
      v_fail := v_fail + 1; v_results := array_append(v_results, 'non-member created a worker'::text);
    EXCEPTION WHEN insufficient_privilege THEN v_pass := v_pass + 1;
    END;
  ELSE
    v_results := array_append(v_results, 'skip: no non-member manager available'::text);
  END IF;

  -- 4. shop lookup finds the branch (or asks for manager name when names collide)
  v_res := public.slice2_find_terminal_branch(upper(v_branch.name), '  ' || v_branch.location || ' ', NULL);
  IF v_res->>'status' = 'found' AND (v_res#>>'{branch,branchId}')::uuid = v_branch.id THEN
    v_pass := v_pass + 1;
  ELSIF v_res->>'status' = 'needs_manager_name' THEN
    v_pass := v_pass + 1; v_results := array_append(v_results, 'note: branch name+location shared, manager name required'::text);
  ELSE
    v_fail := v_fail + 1; v_results := array_append(v_results, ('lookup: ' || v_res::text)::text);
  END IF;
  IF (public.slice2_find_terminal_branch('no such shop zz', 'nowhere zz', NULL))->>'status' = 'not_found' THEN
    v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'lookup: unknown shop not reported not_found'::text); END IF;
  IF (v_res->'branch') ? 'managerKey' THEN v_fail := v_fail + 1; v_results := array_append(v_results, 'lookup leaks managerKey'::text); ELSE v_pass := v_pass + 1; END IF;

  -- 5. staff list shows only safe fields
  v_staff := public.slice2_list_terminal_staff(v_branch.id);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_staff) e WHERE (e->>'workerId')::uuid = v_worker_id)
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_staff) e, jsonb_object_keys(e) k
                     WHERE k NOT IN ('workerId', 'fullName', 'role', 'status')) THEN
    v_pass := v_pass + 1;
  ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('staff list: ' || v_staff::text)::text); END IF;

  -- 6. PIN verification: 5 failures lock the worker
  v_res := public.slice2_begin_worker_pin_verification(v_worker_id, v_branch.id, 8, 60);
  IF v_res->>'pin_hash' = v_hash THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'begin pin: wrong hash'::text); END IF;
  FOR i IN 1..5 LOOP
    v_res := public.slice2_complete_worker_pin_verification(v_worker_id, false, 5, 900);
  END LOOP;
  IF v_res->>'locked_until' IS NOT NULL THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('lockout: ' || v_res::text)::text); END IF;
  BEGIN
    PERFORM public.slice2_begin_worker_pin_verification(v_worker_id, v_branch.id, 8, 60);
    v_fail := v_fail + 1; v_results := array_append(v_results, 'locked worker could begin verification'::text);
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err LIKE 'SLICE2_PIN_LOCKED_OUT:RETRY_AFTER=%' THEN v_pass := v_pass + 1;
    ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('lock msg: ' || v_err)::text); END IF;
  END;

  -- 7. Manager PIN reset clears the lockout
  PERFORM public.slice2_set_worker_pin(v_mgr, v_worker_id, repeat('12', 64), repeat('34', 16), 'scrypt-pepper-v1');
  v_res := public.slice2_begin_worker_pin_verification(v_worker_id, v_branch.id, 8, 60);
  IF v_res->>'hash_algorithm' = 'scrypt-pepper-v1' THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'pin reset failed'::text); END IF;

  -- 8. Sessions: create, read, suspend -> invalid
  v_res := public.slice2_create_worker_session(v_worker_id, v_token, 'Verify till', 3600);
  IF (v_res#>>'{worker,id}')::uuid = v_worker_id AND (v_res->>'valid')::boolean THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('session create: ' || v_res::text)::text); END IF;
  IF (public.slice2_get_worker_session(v_token)->>'valid')::boolean THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'session not valid after create'::text); END IF;
  PERFORM public.slice2_update_worker(v_mgr, v_worker_id, NULL, NULL, 'suspended', NULL);
  v_res := public.slice2_get_worker_session(v_token);
  IF NOT (v_res->>'valid')::boolean THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'suspended worker session still valid'::text); END IF;
  BEGIN
    PERFORM public.slice2_begin_worker_pin_verification(v_worker_id, v_branch.id, 8, 60);
    v_fail := v_fail + 1; v_results := array_append(v_results, 'suspended worker could begin PIN'::text);
  EXCEPTION WHEN insufficient_privilege THEN v_pass := v_pass + 1;
  END;

  -- 9. Manager trusted devices: trust, check, wrong hash, cap at 20
  v_res := public.slice2_trust_manager_device(v_mgr, repeat('0f', 32), 'Verify device');
  IF (public.slice2_check_manager_device(v_mgr, repeat('0f', 32))->>'trusted')::boolean THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'trusted device not recognised'::text); END IF;
  IF NOT (public.slice2_check_manager_device(v_mgr, repeat('0e', 32))->>'trusted')::boolean THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, 'unknown device trusted'::text); END IF;
  IF v_other_mgr IS NOT NULL AND NOT (public.slice2_check_manager_device(v_other_mgr, repeat('0f', 32))->>'trusted')::boolean THEN v_pass := v_pass + 1;
  ELSIF v_other_mgr IS NOT NULL THEN v_fail := v_fail + 1; v_results := array_append(v_results, 'device trusted for another manager'::text); END IF;
  FOR i IN 1..21 LOOP
    PERFORM public.slice2_trust_manager_device(v_mgr, md5('verify-device-' || i) || md5('x' || i), NULL);
  END LOOP;
  IF jsonb_array_length(public.slice2_list_manager_devices(v_mgr)) = 20 THEN v_pass := v_pass + 1;
  ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('device cap: ' || jsonb_array_length(public.slice2_list_manager_devices(v_mgr)))::text); END IF;

  -- 10. Rate limit
  PERFORM public.slice2_hit_rate_limit('verify:bucket', 2, 60);
  PERFORM public.slice2_hit_rate_limit('verify:bucket', 2, 60);
  v_res := public.slice2_hit_rate_limit('verify:bucket', 2, 60);
  IF NOT (v_res->>'allowed')::boolean AND (v_res->>'retryAfterSeconds')::int > 0 THEN v_pass := v_pass + 1;
  ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('rate limit: ' || v_res::text)::text); END IF;

  -- 11. Email immutability still enforced outside the confirmed-sync path
  BEGIN
    UPDATE public.managers SET email = 'zz-hijack@example.com' WHERE id = v_mgr;
    v_fail := v_fail + 1; v_results := array_append(v_results, 'manager email changed without confirmed sync'::text);
  EXCEPTION WHEN check_violation THEN v_pass := v_pass + 1;
  END;
  v_res := public.slice2_sync_manager_email(v_mgr);
  IF (v_res->>'changed')::boolean = false THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; v_results := array_append(v_results, ('email sync: ' || v_res::text)::text); END IF;

  RAISE EXCEPTION 'SLICE2_TEST_RESULTS: % passed, % failed | %', v_pass, v_fail, array_to_string(v_results, ' ; ');
END;
$verify$;
