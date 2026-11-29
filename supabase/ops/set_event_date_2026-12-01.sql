-- Move the live competition to Tuesday, December 1, 2026 at 9:00 AM (Daniel, 29 Nov 2026).
-- event_settings is a single-row table (id = 1). Since the multi-round update (10_multi_round.sql)
-- the reading date is still kept per reader (readers.reading_date, shown as the Date on the
-- score sheet and in the Excel export); reader_rounds has no date of its own.
-- Do not run until Daniel approves. Venue is not stored in the database (flyer only).
-- NOTE: the flyer image on the landing page still says Thursday, 19th November; it is not changed here.
begin;
update public.event_settings
   set event_date = date '2026-12-01',
       start_time = time '09:00',
       updated_at = now()
 where id = 1;
update public.readers set reading_date = date '2026-12-01'
 where reading_date is null or reading_date in (date '2026-11-19', date '2026-11-20');
commit;
-- Check
select (select json_build_object('event_date', event_date, 'start_time', start_time) from public.event_settings where id = 1) as event,
       (select json_agg(distinct reading_date) from public.readers) as reader_dates;
