# Schedule data

The calendar is not one table. A day on the grid is stored in three places, and an office reload will put them back in line with the slot row. Editing only one of them is how a direct database change gets undone.

This describes the page in `index.html`. Nothing here changes the screens.

## The three stores

| Store | Where | What it answers |
| --- | --- | --- |
| Slot rows | `public.scheduled_slots` | What the grid draws |
| Job record | `settings.job_records`, one object per job | Who the job says is assigned, and the day logs |
| Slot map | `settings.slot_job_map` | Which job card a primary cell opens |

`pto_blocks` is time off, not a job bar. `dayLogs` on the job is notes, crew present, and hours. Neither one places a job on the calendar.

### Slot rows are what the grid draws

Each row is one person on one date. The columns the page uses are `crew_idx`, `label`, and `job_type`.

- `crew_idx` is that person's `crew.sort_order` (Seth 0, Brendon 1, Will 2, Cody 3, Hunter 4). It is not `crew.id`.
- `label` is the job's customer name, exactly, including the words after the dash (`Dierkes - Garage`).
- `job_type` is the job type, a colon, and the calendar date: `flake-good:2026-12-01`. The date is the last thing after the last colon, and it must be `YYYY-MM-DD`.

On load, the page throws away the stored `week_offset` and `day_idx` whenever `job_type` ends in a date. It places the bar on that date. Changing only `week_offset` does not move the bar. A row whose date is still this Tuesday is drawn this Tuesday even if `week_offset` says 2 or 3.

There is no `job_id` column. Two jobs with the same customer name look alike here. The map is what tells them apart, and only when the names still match.

A second row for the same person and date with a different label is a double-book. Both stay. The bar that runs across the cell is whichever job started earlier for that person. The other one is the small extra pill. That choice is made again on every load.

### The job record is the assignment the office edits

`settings.job_records` is one JSON array. The schedule fields on a job are:

- `customer` — copied onto `scheduled_slots.label`
- `jobType` — the part of `job_type` before the date (`flake-good`, `epoxy`, …)
- `startDate` and `endDate` — the span. Weekdays only, unless the start or the end falls on a weekend, in which case the span includes Saturday and Sunday
- `extraDays` — more dates, outside or inside that span
- `crewNames` — comma-separated full names
- `crewDays` — object of full name to a list of `YYYY-MM-DD`. No list for a name means "every day in the span." An empty list means "on the job, but on no days." A list is kept only for dates inside the span plus `extraDays`

Saving a job from the app patches that one job (`fp_patch_job_records`). It does not, by itself, rewrite the slot rows or the map. After a job-card save, the office page also runs the slot sync for that job, which inserts a slot when this person's assigned day has none. It does not remove a slot just because `crewDays` changed; a separate cleanup does that, and only after re-reading the job and the slot rows.

### The map only opens the job card

`settings.slot_job_map` is one JSON object. The key is `crewIndex_weekOffset_dayIndex`, for example `1_0_1`.

- `crewIndex` is `crew.sort_order`
- `weekOffset` is whole weeks from this week's Monday. The office browsers use America/Chicago. `0` is this week, `1` is next week
- `dayIndex` is Monday `0` through Sunday `6`

The value is the job's `id`. The map records the primary cell only. The extra pill is not in the map.

The page trusts that id only when the job's `customer` equals the slot's `label`. If it does not, the page ignores the id and picks the same-named job whose dates cover that day.

`settings.updated_at` on this row is not a save clock. The page writes `{key, value}` and does not set `updated_at`. There is no trigger that bumps it for this key. A newer map can still show an old timestamp.

## What an office reload does when they disagree

These run for an owner or office sign-in after a full load. They do not run for crew, and they do not run just because a tab regains focus.

1. `deduplicateSlotsByJobRecord` re-reads slot rows and job records. If a slot's date is outside the job it resolves to, that slot row is deleted. If the map's job is a different customer than the slot label, the map key is rewritten to the job whose name is on the row. That rewrite is then saved.
2. For a job that has `extraDays`, `jcSyncCrewSlots` inserts any missing slot for a person who is assigned that day. It does not delete extras.

So the slot row wins the map on the next office load. A map edit that leaves the old label on `scheduled_slots` is put back. That is what happened on December 1: `crewDays` and `slot_job_map` were pointed at Dierkes while the CASA slot rows were still there. The next office load saw the CASA label, decided the Dierkes id did not belong on that cell, and saved the CASA id back. The Dierkes `crewDays` were a different save and stayed.

Focus (switching back to a tab) re-reads jobs, the map, and slot rows into that tab. It does not run the repair above, and it does not write.

## What a stale tab can still overwrite

A tab left open does not push its whole old map over newer saves.

`saveSlotJobMap` re-reads the server map and keeps the server value for every key this tab has not changed since it loaded. A tab whose memory still says CASA, and that has not edited those keys, writes the newer server value back for those keys.

It can still write keys it did change, and it can still insert, update, or delete individual slot rows:

- The office-load repair above writes map keys when the slot label and the mapped job disagree. That uses a fresh read of the rows, not the tab's old memory. Once the rows match the job you want, a reload keeps that job. It does not put the old one back.
- Dragging, rescheduling, deleting, or saving a job card writes the slots and the map keys that action touches. Those keys count as local edits, so they win over a newer server value for the same key.
- Tapping a slot that has no matching job card rewrites that person's map keys from the labels currently in memory, then saves. A tab that has focused since the row fix has already reloaded the rows. A tap that wins the race before that reload finishes can still stamp the old labels.

There is no path that replaces every `scheduled_slots` row from memory. Inserts check the database for the same person, date, and job before adding another row. Deletes go by the row id the tab loaded, or by person, week, day, and label.

Crew never run the office-load repair. Their schedule saves are the action they just took (a day log, a slot they were sent to), not a full map replace.

## What a bot must write today

The helper in the next section is not on the live database. Until it is applied, a direct edit has to touch all three stores itself. Do the slot rows and the map in the same session, and do not paste an old copy of either JSON blob over the whole value.

For one person, on one job, for a new set of dates:

1. In that one job inside `settings.job_records`, set `crewDays["Full Name"]` to the date list. Add the name to `crewNames` if it is missing. Leave every other job on the array alone. If a date sits outside `startDate`–`endDate`, add that date to `extraDays`, and first copy the current span onto every other named person who does not already have a `crewDays` list. Otherwise the next reload treats those people as booked on the new date too.
2. In `scheduled_slots`, delete that person's old row for the old date (match `crew_idx`, `label` = the job's `customer`, and the date at the end of `job_type`). Insert the new row with `label` = `customer` and `job_type` = `jobType:YYYY-MM-DD`. Set `week_offset` and `day_idx` too, but the date suffix is the one the grid reads. Do not try to move a bar by changing `week_offset` alone.
3. In `settings.slot_job_map`, set `crewIndex_weekOffset_dayIndex` to the job id for a cell this job now owns, and remove the key when this job no longer owns it. Leave a key that already points at a different job; that cell is a double-book and the other job is still primary. Week offset is weeks from this Monday in America/Chicago, not from `settings.schedule_base_date` (that value is only a drift check, and it is stored as a UTC date).

To move Tuesday from job A to job B, do all three steps for A without Tuesday, then all three for B with Tuesday. If A's slot row is still there when an office page loads, the map key for that cell is written back to A.

## Helper, not applied yet

`public.fp_set_crew_schedule(job_id, crew, dates)` is in `supabase/migrations/20261201140000_set_crew_schedule.sql`. It has not been applied to the test project or the live project. Applying it is a separate approval. Until then the call does not exist, and the three steps above are the whole procedure.

After it is applied, one person and one job is:

```sql
SELECT public.fp_set_crew_schedule(
  'job-uuid',
  'Brendon Bennett',
  ARRAY['2026-12-02', '2026-12-03']::date[]
);
```

`crew` is the full name, or the `sort_order` digits (`'1'`). `dates` is the full list of days that person should be on that job, not a list of days to add. An empty array takes them off the job's days. A name that is on the job with no `crewDays` list is already booked on every day in the span; the dates you pass replace that, and the days you leave out lose that person's slot row and map key. The function updates that job's `crewDays` (and `crewNames` / `extraDays` when it has to), replaces that person's slot rows for that job, and patches the map keys for those days. It does not change day logs, time off, or anyone else's explicit day list except to freeze an implied "every day" list before it adds an `extraDays` date.

Move a day by calling it for the old job without that date, then for the new job with that date. The return value lists the slot ids it inserted and deleted and the map keys it set or cleared. Crew cannot run it.

## Other whole-blob settings

These are the same shape of risk as the map used to look, and this change does not alter them. Each is one JSON value. The page re-reads, three-way merges, and writes the whole value back. Keys this tab did not touch are kept. A key the tab thinks it edited wins, including when that "edit" is an old value it put back. Two saves that overlap can still drop each other's edits, because the write is not locked.

Crew can save these from the app: `job_photos`, `job_docs`, `material_requests`, `material_notes`, and `slot_job_map`. Office saves of `pto_requests` use that same merge. A crew time-off save does not: it goes through `fp_crew_write_pto_requests`, which locks the row and replaces only that crew member's requests. Job records go through `fp_patch_job_records`.
