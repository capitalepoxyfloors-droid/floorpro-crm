-- One direct call that books one person on one job.
--
-- NOT APPLIED. Do not run this on the live project (cngbsmmdfxmerlqnkate)
-- or the test project (nndjnywtkgxwvxajwztg) until it is approved.
-- The website does not call this function. Bots keep writing the three stores
-- by hand until this file has been applied. See docs/schedule-data-model.md.
--
-- The grid reads scheduled_slots (the date is the suffix of job_type).
-- The job card reads settings.job_records crewDays. The cell opens the job in
-- settings.slot_job_map. An office reload rewrites the map to match the slot
-- label, so a bot that updates only one of the three gets undone.
--
-- fp_set_crew_schedule(job_id, crew, dates) sets that person's days on that
-- job to exactly `dates` and writes all three. crew is the full name, or the
-- sort_order as digits. An empty dates array takes the person off the job's
-- days. It does not touch day logs or time off.
--
-- Rollback: supabase/rollback/20261201140000_set_crew_schedule.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.fp_set_crew_schedule(
  p_job_id text,
  p_crew text,
  p_dates date[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  jwt_role text;
  app_role text;
  v_idx integer;
  v_full text;
  v_n integer;
  v_raw text;
  v_map_raw text;
  v_jobs jsonb;
  v_job jsonb;
  v_map jsonb;
  v_days jsonb;
  v_extra jsonb;
  v_names text[] := ARRAY[]::text[];
  v_name text;
  v_crew_names text;
  v_start date;
  v_end date;
  v_d date;
  v_work date[] := ARRAY[]::date[];
  v_old date[] := ARRAY[]::date[];
  v_new date[] := ARRAY[]::date[];
  v_drop date[] := ARRAY[]::date[];
  v_text text;
  v_wknd boolean;
  v_explicit boolean := false;
  v_named boolean := false;
  v_customer text;
  v_type text;
  v_anchor date;
  v_week integer;
  v_day integer;
  v_key text;
  v_cur text;
  v_slot_date date;
  v_suffix text;
  v_id uuid;
  v_label text;
  v_job_type text;
  v_found boolean := false;
  v_i integer;
  v_stamp text;
  v_inserted uuid[] := ARRAY[]::uuid[];
  v_deleted uuid[] := ARRAY[]::uuid[];
  v_map_set text[] := ARRAY[]::text[];
  v_map_cleared text[] := ARRAY[]::text[];
  v_map_left text[] := ARRAY[]::text[];
  v_ord integer;
BEGIN
  jwt_role := coalesce(auth.jwt() ->> 'role', '');
  app_role := private.fp_role();
  IF jwt_role = 'anon' OR app_role = 'crew' THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  IF jwt_role = 'authenticated' AND coalesce(app_role, '') NOT IN ('owner', 'office') THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  IF jwt_role NOT IN ('', 'service_role', 'authenticated') THEN
    RAISE EXCEPTION 'not allowed';
  END IF;

  IF p_job_id IS NULL OR btrim(p_job_id) = '' THEN
    RAISE EXCEPTION 'job id is required';
  END IF;
  IF p_crew IS NULL OR btrim(p_crew) = '' THEN
    RAISE EXCEPTION 'crew is required';
  END IF;
  IF p_dates IS NULL THEN
    RAISE EXCEPTION 'dates is required';
  END IF;

  SELECT count(*) INTO v_n
  FROM public.crew AS c
  WHERE lower(btrim(c.full_name)) = lower(btrim(p_crew));
  IF v_n > 1 THEN
    RAISE EXCEPTION 'more than one crew member has that name';
  ELSIF v_n = 1 THEN
    SELECT c.sort_order, c.full_name INTO v_idx, v_full
    FROM public.crew AS c
    WHERE lower(btrim(c.full_name)) = lower(btrim(p_crew));
  ELSIF btrim(p_crew) ~ '^[0-9]+$' THEN
    v_idx := btrim(p_crew)::integer;
    SELECT count(*) INTO v_n FROM public.crew AS c WHERE c.sort_order = v_idx;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'no single crew member at that position';
    END IF;
    SELECT c.full_name INTO v_full FROM public.crew AS c WHERE c.sort_order = v_idx;
  ELSE
    RAISE EXCEPTION 'crew member not found';
  END IF;
  IF v_idx IS NULL OR v_idx < 0 OR v_idx > 64 OR v_full IS NULL OR btrim(v_full) = '' THEN
    RAISE EXCEPTION 'crew member not found';
  END IF;

  SELECT s.value INTO v_raw FROM public.settings AS s WHERE s.key = 'crew_inactive';
  IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    BEGIN
      v_days := v_raw::jsonb;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'crew_inactive is damaged';
    END;
    IF jsonb_typeof(v_days) = 'object' AND v_days ? v_idx::text THEN
      RAISE EXCEPTION 'crew is inactive';
    END IF;
  END IF;

  SELECT coalesce(array_agg(d ORDER BY d), ARRAY[]::date[]) INTO v_new
  FROM (
    SELECT DISTINCT x AS d
    FROM unnest(p_dates) AS x
    WHERE x IS NOT NULL
  ) AS s;
  IF coalesce(array_length(v_new, 1), 0) > 366 THEN
    RAISE EXCEPTION 'too many dates';
  END IF;

  -- Same Monday the office page uses for map keys. America/Chicago.
  -- schedule_base_date is a drift check stored as a UTC date, not this Monday.
  v_anchor := date_trunc('week', (pg_catalog.clock_timestamp() AT TIME ZONE 'America/Chicago'))::date;

  SELECT s.value INTO v_raw
  FROM public.settings AS s
  WHERE s.key = 'job_records'
  FOR UPDATE;
  SELECT s.value INTO v_map_raw
  FROM public.settings AS s
  WHERE s.key = 'slot_job_map'
  FOR UPDATE;

  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RAISE EXCEPTION 'job was not found';
  END IF;
  BEGIN
    v_jobs := v_raw::jsonb;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'job_records is damaged';
  END;
  IF jsonb_typeof(v_jobs) <> 'array' THEN
    RAISE EXCEPTION 'job_records is damaged';
  END IF;

  v_i := 0;
  FOR v_job, v_ord IN
    SELECT t.value, t.ord
    FROM jsonb_array_elements(v_jobs) WITH ORDINALITY AS t(value, ord)
  LOOP
    IF v_job ->> 'id' = p_job_id THEN
      v_found := true;
      v_i := v_ord - 1;
      EXIT;
    END IF;
  END LOOP;
  IF NOT v_found THEN
    RAISE EXCEPTION 'job was not found';
  END IF;

  v_customer := btrim(coalesce(v_job ->> 'customer', ''));
  IF v_customer = '' THEN
    RAISE EXCEPTION 'job has no customer name';
  END IF;

  IF coalesce(v_job ->> 'startDate', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_start := (v_job ->> 'startDate')::date;
  END IF;
  IF coalesce(v_job ->> 'endDate', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_end := (v_job ->> 'endDate')::date;
  END IF;
  IF coalesce(array_length(v_new, 1), 0) > 0 AND (v_start IS NULL OR v_end IS NULL) THEN
    RAISE EXCEPTION 'job needs a start and end date before days can be booked';
  END IF;
  IF v_start IS NOT NULL AND v_end IS NOT NULL AND v_end >= v_start THEN
    IF v_end - v_start > 800 THEN
      RAISE EXCEPTION 'job date span is too long';
    END IF;
    v_wknd := EXTRACT(ISODOW FROM v_start) IN (6, 7)
      OR EXTRACT(ISODOW FROM v_end) IN (6, 7);
    v_d := v_start;
    WHILE v_d <= v_end LOOP
      IF v_wknd OR EXTRACT(ISODOW FROM v_d) NOT IN (6, 7) THEN
        v_work := v_work || v_d;
      END IF;
      v_d := v_d + 1;
    END LOOP;
  END IF;
  IF jsonb_typeof(v_job -> 'extraDays') = 'array' THEN
    FOR v_text IN SELECT jsonb_array_elements_text(v_job -> 'extraDays') LOOP
      IF v_text ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_work := v_work || v_text::date;
      END IF;
    END LOOP;
  END IF;
  SELECT coalesce(array_agg(d ORDER BY d), ARRAY[]::date[]) INTO v_work
  FROM (SELECT DISTINCT unnest(v_work) AS d) AS s;

  IF jsonb_typeof(v_job -> 'crewDays') = 'object' THEN
    v_days := v_job -> 'crewDays';
  ELSE
    v_days := '{}'::jsonb;
  END IF;
  v_explicit := jsonb_typeof(v_days -> v_full) = 'array';
  FOR v_text IN
    SELECT btrim(part)
    FROM regexp_split_to_table(coalesce(v_job ->> 'crewNames', ''), ',') AS part
    WHERE btrim(part) <> ''
  LOOP
    v_names := v_names || v_text;
    IF v_text = v_full THEN
      v_named := true;
    END IF;
  END LOOP;
  IF v_explicit THEN
    FOR v_text IN SELECT jsonb_array_elements_text(v_days -> v_full) LOOP
      IF v_text ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_old := v_old || v_text::date;
      END IF;
    END LOOP;
  ELSIF v_named THEN
    v_old := v_work;
  END IF;
  SELECT coalesce(array_agg(d ORDER BY d), ARRAY[]::date[]) INTO v_old
  FROM (SELECT DISTINCT unnest(v_old) AS d) AS s;

  -- Freeze "on every work day" before any new extraDays, or those people
  -- would inherit the new dates on the next office load.
  FOREACH v_name IN ARRAY v_names LOOP
    IF jsonb_typeof(v_days -> v_name) IS DISTINCT FROM 'array' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(to_char(d, 'YYYY-MM-DD')) ORDER BY d), '[]'::jsonb)
        INTO v_extra
      FROM unnest(v_work) AS d;
      v_days := jsonb_set(v_days, ARRAY[v_name], v_extra, true);
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(to_jsonb(to_char(d, 'YYYY-MM-DD')) ORDER BY d), '[]'::jsonb)
    INTO v_extra
  FROM unnest(v_new) AS d;
  v_days := jsonb_set(v_days, ARRAY[v_full], v_extra, true);
  IF NOT v_named THEN
    v_names := v_names || v_full;
  END IF;
  v_crew_names := array_to_string(v_names, ', ');

  IF jsonb_typeof(v_job -> 'extraDays') = 'array' THEN
    v_extra := v_job -> 'extraDays';
  ELSE
    v_extra := '[]'::jsonb;
  END IF;
  FOREACH v_d IN ARRAY v_new LOOP
    IF NOT v_d = ANY(v_work) THEN
      v_extra := v_extra || to_jsonb(to_char(v_d, 'YYYY-MM-DD'));
    END IF;
  END LOOP;

  v_type := btrim(coalesce(v_job ->> 'jobType', ''));
  IF v_type = '' THEN
    v_type := 'epoxy';
  END IF;
  IF v_type ~ ':\d{4}-\d{2}-\d{2}$' THEN
    v_type := regexp_replace(v_type, ':\d{4}-\d{2}-\d{2}$', '');
  END IF;

  IF v_map_raw IS NULL OR btrim(v_map_raw) = '' THEN
    v_map := '{}'::jsonb;
  ELSE
    BEGIN
      v_map := v_map_raw::jsonb;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'slot_job_map is damaged';
    END;
    IF jsonb_typeof(v_map) <> 'object' THEN
      RAISE EXCEPTION 'slot_job_map is damaged';
    END IF;
  END IF;

  v_drop := v_old;

  FOR v_id, v_label, v_job_type IN
    SELECT sl.id, sl.label, sl.job_type
    FROM public.scheduled_slots AS sl
    WHERE sl.crew_idx = v_idx
    FOR UPDATE
  LOOP
    -- Same rule as the page: the date is the text after the last colon.
    IF position(':' IN coalesce(v_job_type, '')) = 0 OR v_label IS DISTINCT FROM v_customer THEN
      CONTINUE;
    END IF;
    v_suffix := regexp_replace(v_job_type, '^.*:', '');
    IF v_suffix !~ '^\d{4}-\d{2}-\d{2}$' THEN
      CONTINUE;
    END IF;
    v_slot_date := v_suffix::date;
    IF v_slot_date = ANY(v_new) THEN
      CONTINUE;
    END IF;
    v_week := floor((v_slot_date - v_anchor)::numeric / 7)::integer;
    v_day := EXTRACT(ISODOW FROM v_slot_date)::integer;
    v_day := CASE WHEN v_day = 7 THEN 6 ELSE v_day - 1 END;
    v_key := v_idx::text || '_' || v_week::text || '_' || v_day::text;
    v_cur := v_map ->> v_key;
    -- A day this person was assigned on this job is removed even when the map
    -- already points at someone else. That leftover row is what an office
    -- reload would use to put the map back. A same-named row that was never
    -- this person's day on this job stays unless the map still says this job.
    IF NOT v_slot_date = ANY(v_old) AND v_cur IS DISTINCT FROM p_job_id THEN
      CONTINUE;
    END IF;
    DELETE FROM public.scheduled_slots WHERE id = v_id;
    v_deleted := v_deleted || v_id;
    IF NOT v_slot_date = ANY(v_drop) THEN
      v_drop := v_drop || v_slot_date;
    END IF;
  END LOOP;

  FOREACH v_d IN ARRAY v_new LOOP
    SELECT sl.id INTO v_id
    FROM public.scheduled_slots AS sl
    WHERE sl.crew_idx = v_idx
      AND sl.label = v_customer
      AND sl.job_type ~ (to_char(v_d, 'YYYY-MM-DD') || '$')
    LIMIT 1;
    IF v_id IS NOT NULL THEN
      CONTINUE;
    END IF;
    v_week := floor((v_d - v_anchor)::numeric / 7)::integer;
    v_day := EXTRACT(ISODOW FROM v_d)::integer;
    v_day := CASE WHEN v_day = 7 THEN 6 ELSE v_day - 1 END;
    INSERT INTO public.scheduled_slots (crew_idx, week_offset, day_idx, label, job_type)
    VALUES (v_idx, v_week, v_day, v_customer, v_type || ':' || to_char(v_d, 'YYYY-MM-DD'))
    RETURNING id INTO v_id;
    v_inserted := v_inserted || v_id;
  END LOOP;

  FOREACH v_d IN ARRAY v_new LOOP
    v_week := floor((v_d - v_anchor)::numeric / 7)::integer;
    v_day := EXTRACT(ISODOW FROM v_d)::integer;
    v_day := CASE WHEN v_day = 7 THEN 6 ELSE v_day - 1 END;
    v_key := v_idx::text || '_' || v_week::text || '_' || v_day::text;
    v_cur := v_map ->> v_key;
    IF v_cur IS NULL OR v_cur = p_job_id THEN
      IF v_cur IS DISTINCT FROM p_job_id THEN
        v_map := jsonb_set(v_map, ARRAY[v_key], to_jsonb(p_job_id), true);
        v_map_set := v_map_set || v_key;
      END IF;
    ELSE
      v_map_left := v_map_left || v_key;
    END IF;
  END LOOP;
  FOREACH v_d IN ARRAY v_drop LOOP
    IF v_d = ANY(v_new) THEN
      CONTINUE;
    END IF;
    v_week := floor((v_d - v_anchor)::numeric / 7)::integer;
    v_day := EXTRACT(ISODOW FROM v_d)::integer;
    v_day := CASE WHEN v_day = 7 THEN 6 ELSE v_day - 1 END;
    v_key := v_idx::text || '_' || v_week::text || '_' || v_day::text;
    IF v_map ->> v_key = p_job_id THEN
      v_map := v_map - v_key;
      v_map_cleared := v_map_cleared || v_key;
    END IF;
  END LOOP;

  v_stamp := to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_job := jsonb_set(v_job, ARRAY['crewDays'], v_days, true);
  v_job := jsonb_set(v_job, ARRAY['crewNames'], to_jsonb(v_crew_names), true);
  v_job := jsonb_set(v_job, ARRAY['extraDays'], v_extra, true);
  v_job := jsonb_set(v_job, ARRAY['updated_at'], to_jsonb(v_stamp), true);
  v_jobs := jsonb_set(v_jobs, ARRAY[v_i::text], v_job, false);

  UPDATE public.settings SET value = v_jobs::text WHERE key = 'job_records';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_records row is missing';
  END IF;
  UPDATE public.settings SET value = v_map::text WHERE key = 'slot_job_map';
  IF NOT FOUND THEN
    INSERT INTO public.settings (key, value) VALUES ('slot_job_map', v_map::text);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'job_id', p_job_id,
    'crew_idx', v_idx,
    'crew', v_full,
    'dates', COALESCE((
      SELECT jsonb_agg(to_jsonb(to_char(d, 'YYYY-MM-DD')) ORDER BY d)
      FROM unnest(v_new) AS d
    ), '[]'::jsonb),
    'slots_inserted', COALESCE(to_jsonb(v_inserted), '[]'::jsonb),
    'slots_deleted', COALESCE(to_jsonb(v_deleted), '[]'::jsonb),
    'map_set', COALESCE(to_jsonb(v_map_set), '[]'::jsonb),
    'map_cleared', COALESCE(to_jsonb(v_map_cleared), '[]'::jsonb),
    'map_left_on_other_job', COALESCE(to_jsonb(v_map_left), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fp_set_crew_schedule(text, text, date[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fp_set_crew_schedule(text, text, date[]) TO service_role;

COMMENT ON FUNCTION public.fp_set_crew_schedule(text, text, date[]) IS
  'Book one crew member on one job. Writes job_records crewDays, scheduled_slots, and slot_job_map together. Not for crew. See docs/schedule-data-model.md.';

COMMIT;
