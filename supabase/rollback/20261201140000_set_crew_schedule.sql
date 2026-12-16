-- Removes public.fp_set_crew_schedule. Does not change job records, slot rows, or the slot map.

BEGIN;

REVOKE ALL ON FUNCTION public.fp_set_crew_schedule(text, text, date[]) FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.fp_set_crew_schedule(text, text, date[]);

COMMIT;
