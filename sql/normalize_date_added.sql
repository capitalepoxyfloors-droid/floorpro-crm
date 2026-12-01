-- Normalize public.leads.date_added to YYYY-MM-DD.
--
-- DO NOT RUN THIS ON THE LIVE PROJECT (cngbsmmdfxmerlqnkate) until a person
-- has read the preview and approved it. This file is not a migration. The app
-- does not run it. CI does not run it. A person runs it by hand in the
-- Supabase SQL editor, after a backup they have saved outside the database.
--
-- It does not change leads.source. It does not delete leads. It does not
-- touch a row whose date_added is already YYYY-MM-DD.
--
-- What it rewrites, only after apply_change is set to true below:
--   "Added Nov 19"        -> YYYY-MM-DD, month and day from the text,
--                            year from created_at
--   "Added Nov 19, 2026"  -> 2026-11-19
-- Anything else is left exactly as stored and shows up in the second preview.
--
-- The first two statements are read-only. Run those, read the result, and
-- stop if a row looks wrong. The write block does nothing while
-- apply_change is false.

-- Preview 1. Rows this file would rewrite. "after" is null when the text
-- is not a real calendar day or the year cannot be taken from the text
-- or from created_at. Those rows are not updated.
SELECT id,
       btrim(date_added) AS before,
       CASE
         WHEN mo BETWEEN 1 AND 12 AND dy BETWEEN 1 AND 31 AND yr BETWEEN 1900 AND 2100
         THEN (
           SELECT to_char(d, 'YYYY-MM-DD')
           FROM (SELECT (make_date(yr, mo, 1) + (dy - 1)) AS d) daycalc
           WHERE EXTRACT(MONTH FROM d) = mo
         )
         ELSE NULL
       END AS after,
       created_at
FROM (
  SELECT id,
         date_added,
         created_at,
         CASE lower(left(mon, 3))
           WHEN 'jan' THEN 1 WHEN 'feb' THEN 2 WHEN 'mar' THEN 3
           WHEN 'apr' THEN 4 WHEN 'may' THEN 5 WHEN 'jun' THEN 6
           WHEN 'jul' THEN 7 WHEN 'aug' THEN 8 WHEN 'sep' THEN 9
           WHEN 'oct' THEN 10 WHEN 'nov' THEN 11 WHEN 'dec' THEN 12
           ELSE NULL
         END AS mo,
         dy,
         yr
  FROM (
    SELECT id,
           date_added,
           created_at,
           (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[1] AS mon,
           (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[2]::int AS dy,
           COALESCE(
             (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[3]::int,
             EXTRACT(YEAR FROM created_at)::int
           ) AS yr
    FROM public.leads
    WHERE btrim(date_added) ~* '^Added [A-Za-z]{3,9}\.? [0-9]{1,2}(, [0-9]{4})?$'
  ) parsed
) ready
ORDER BY after NULLS FIRST, id;

-- Preview 2. Dates this file will not touch, other than values that are
-- already YYYY-MM-DD. Expect zero rows. If any appear, leave them and
-- do not guess.
SELECT id, date_added
FROM public.leads
WHERE date_added IS NOT NULL
  AND btrim(date_added) <> ''
  AND btrim(date_added) !~ '^\d{4}-\d{2}-\d{2}$'
  AND btrim(date_added) !~* '^Added [A-Za-z]{3,9}\.? [0-9]{1,2}(, [0-9]{4})?$'
ORDER BY id;

-- Write block. Leave apply_change false until the previews above are approved.
-- A second run does not overwrite the backup, and it does not change a row
-- that is already YYYY-MM-DD.
BEGIN;

DO $$
DECLARE
  apply_change boolean := false;
  pending integer;
  unreadable integer;
BEGIN
  IF NOT apply_change THEN
    RAISE NOTICE 'No backup and no update. Set apply_change to true only after a person approves the preview.';
    RETURN;
  END IF;

  SELECT count(*) INTO unreadable
  FROM public.leads
  WHERE btrim(date_added) ~* '^Added [A-Za-z]{3,9}\.? [0-9]{1,2}$'
    AND created_at IS NULL;
  IF unreadable > 0 THEN
    RAISE EXCEPTION '% lead(s) say "Added Mon D" and have no created_at. Nothing was changed.', unreadable;
  END IF;

  CREATE TABLE IF NOT EXISTS public.leads_date_added_backup (
    lead_id uuid PRIMARY KEY,
    date_added text,
    created_at timestamp without time zone,
    backed_up_at timestamp without time zone NOT NULL DEFAULT now()
  );
  ALTER TABLE public.leads_date_added_backup ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.leads_date_added_backup FROM PUBLIC, anon, authenticated;

  -- First backup wins. A later run must not replace the original text
  -- with the already-normalized value.
  INSERT INTO public.leads_date_added_backup (lead_id, date_added, created_at)
  SELECT id, date_added, created_at
  FROM public.leads
  ON CONFLICT (lead_id) DO NOTHING;

  UPDATE public.leads AS l
  SET date_added = n.after
  FROM (
    SELECT id,
           CASE
             WHEN mo BETWEEN 1 AND 12 AND dy BETWEEN 1 AND 31 AND yr BETWEEN 1900 AND 2100
             THEN (
               SELECT to_char(d, 'YYYY-MM-DD')
               FROM (SELECT (make_date(yr, mo, 1) + (dy - 1)) AS d) daycalc
               WHERE EXTRACT(MONTH FROM d) = mo
             )
             ELSE NULL
           END AS after
    FROM (
      SELECT id,
             CASE lower(left(mon, 3))
               WHEN 'jan' THEN 1 WHEN 'feb' THEN 2 WHEN 'mar' THEN 3
               WHEN 'apr' THEN 4 WHEN 'may' THEN 5 WHEN 'jun' THEN 6
               WHEN 'jul' THEN 7 WHEN 'aug' THEN 8 WHEN 'sep' THEN 9
               WHEN 'oct' THEN 10 WHEN 'nov' THEN 11 WHEN 'dec' THEN 12
               ELSE NULL
             END AS mo,
             dy,
             yr
      FROM (
        SELECT id,
               (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[1] AS mon,
               (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[2]::int AS dy,
               COALESCE(
                 (regexp_match(btrim(date_added), '^Added ([A-Za-z]{3,9})\.? ([0-9]{1,2})(?:, ([0-9]{4}))?$', 'i'))[3]::int,
                 EXTRACT(YEAR FROM created_at)::int
               ) AS yr
        FROM public.leads
        WHERE btrim(date_added) ~* '^Added [A-Za-z]{3,9}\.? [0-9]{1,2}(, [0-9]{4})?$'
      ) parsed
    ) ready
  ) AS n
  WHERE l.id = n.id
    AND n.after IS NOT NULL
    AND btrim(l.date_added) IS DISTINCT FROM n.after;

  GET DIAGNOSTICS pending = ROW_COUNT;
  RAISE NOTICE 'Updated % lead date(s). Originals are in public.leads_date_added_backup.', pending;
END $$;

COMMIT;
