-- =====================================================================
-- Michelle Coy Reading Competition: 12_closed_round_guard.sql   (no scoring once judging is closed)
--   Before this file, a judge could still save scores and finalize a sheet after the Head
--   Judge CLOSED judging for that reader in that round (10_multi_round.sql only refused
--   'not_opened'). From now on a score sheet can only be changed or finalized while judging
--   is OPEN for that reader in that round.
--   * save_entry_scores / turn_in_entry: refuse unless the entry is 'open'.
--   * The same rule applies to everyone who scores as a judge, including the Head Judge and
--     a Site Admin on the panel. To let judges finish or fix a sheet, the Head Judge opens
--     judging for that reader again (Open judging), then closes it when done.
--   * reopen_entry_sheet (Head Judge / Site Admin) still works at any time before results
--     are posted: it turns a sheet back to a draft. If judging is closed, the judge can edit
--     it only after the Head Judge opens judging for that reader again.
--   * Second line of defence: triggers on scores and sheets refuse a signed-in user's write
--     to an entry that is not open, even if 10_multi_round.sql is run again later and puts
--     the old function bodies back. Exempt: deletes (only the Head Judge / Site Admin setup
--     tools delete scores: set_reader_rounds with confirm, substitute_reader), a reopen
--     (turned_in -> draft), and work with no signed-in user (SQL editor / maintenance).
--   * Existing scores and sheets are NOT changed by this file.
-- Run after 01-11. Safe to run again. If 10 is ever run again, run this file again after it.
-- =====================================================================

-- ---------- the rule, with the message the judge sees ----------
create or replace function public._entry_write_check(p_entry uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare st text;
begin
  select judging_status into st from public.reader_rounds where id = p_entry;
  if st is null then raise exception 'That reader is no longer in this round.'; end if;
  if st = 'not_opened' then raise exception 'The Head Judge has not opened judging for this reader yet.'; end if;
  if st = 'closed' then raise exception 'Judging is closed for this reader. Ask the Head Judge to open judging again if you need to finish or change this sheet.'; end if;
end $$;

-- ---------- judges (incl. Head Judge): autosave, turn in: only while open ----------
create or replace function public.save_entry_scores(p_entry uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sh text; it jsonb; sc int; n int := 0;
begin
  if me is null or not public.on_panel(me) then raise exception 'Only judges on the panel can score.'; end if;
  if public._published() then raise exception 'Results have been posted, so scores are locked.'; end if;
  perform public._entry_write_check(p_entry);
  select status into sh from public.sheets where entry_id = p_entry and judge_id = me;
  if sh = 'turned_in' then raise exception 'You have already turned in this sheet. Ask the Head Judge to reopen it.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then raise exception 'Bad score data.'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if not exists (select 1 from public.criteria where id = (it->>'criterion_id')::uuid) then continue; end if;
    sc := nullif(it->>'score', '')::int;
    if sc is not null and (sc < 1 or sc > 5) then raise exception 'Scores must be 1 to 5.'; end if;
    insert into public.scores (entry_id, judge_id, criterion_id, score, comment, updated_at)
    values (p_entry, me, (it->>'criterion_id')::uuid, sc, left(coalesce(it->>'comment', ''), 1000), now())
    on conflict (entry_id, judge_id, criterion_id)
      do update set score = excluded.score, comment = excluded.comment, updated_at = now();
    n := n + 1;
  end loop;
  insert into public.sheets (entry_id, judge_id, status, updated_at) values (p_entry, me, 'draft', now())
    on conflict (entry_id, judge_id) do update set updated_at = now();
  return jsonb_build_object('saved', n, 'at', now());
end $$;

create or replace function public.turn_in_entry(p_entry uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); missing int;
begin
  if me is null or not public.on_panel(me) then raise exception 'Only judges on the panel can score.'; end if;
  if public._published() then raise exception 'Results have been posted, so scores are locked.'; end if;
  perform public._entry_write_check(p_entry);
  if exists (select 1 from public.sheets where entry_id = p_entry and judge_id = me and status = 'turned_in') then
    raise exception 'You have already turned in this sheet.';
  end if;
  select count(*) into missing from public.criteria c
   where not exists (select 1 from public.scores s where s.entry_id = p_entry and s.judge_id = me
                       and s.criterion_id = c.id and s.score is not null);
  if missing > 0 then raise exception 'Please score every criterion before you finalize (% still unscored).', missing; end if;
  insert into public.sheets (entry_id, judge_id, status, turned_in_at, updated_at)
  values (p_entry, me, 'turned_in', now(), now())
  on conflict (entry_id, judge_id) do update set status = 'turned_in', turned_in_at = now(), updated_at = now();
  perform public._log('turn_in_sheet', jsonb_build_object('entry', p_entry));
end $$;

-- ---------- second line of defence: table triggers ----------
create or replace function public.scores_open_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;              -- SQL editor / maintenance scripts
  perform public._entry_write_check(new.entry_id);
  return new;
end $$;
drop trigger if exists t_scores_open_guard on public.scores;
create trigger t_scores_open_guard before insert or update on public.scores
  for each row execute function public.scores_open_guard();

create or replace function public.sheets_open_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;              -- SQL editor / maintenance scripts
  -- a reopen (turned in -> draft) is allowed at any time; reopen_entry_sheet checks who may do it
  if tg_op = 'UPDATE' and old.status = 'turned_in' and new.status = 'draft' then return new; end if;
  perform public._entry_write_check(new.entry_id);
  return new;
end $$;
drop trigger if exists t_sheets_open_guard on public.sheets;
create trigger t_sheets_open_guard before insert or update on public.sheets
  for each row execute function public.sheets_open_guard();

-- ---------- privileges ----------
revoke all on function public._entry_write_check(uuid), public.scores_open_guard(), public.sheets_open_guard(),
  public.save_entry_scores(uuid, jsonb), public.turn_in_entry(uuid)
  from public, anon, authenticated;
grant execute on function public.save_entry_scores(uuid, jsonb), public.turn_in_entry(uuid) to authenticated;

-- Check: the guard is in place
select json_build_object(
  'save_checks_closed', position('_entry_write_check' in pg_get_functiondef('public.save_entry_scores(uuid,jsonb)'::regprocedure)) > 0,
  'turn_in_checks_closed', position('_entry_write_check' in pg_get_functiondef('public.turn_in_entry(uuid)'::regprocedure)) > 0,
  'triggers', (select json_agg(tgname order by tgname) from pg_trigger where tgname in ('t_scores_open_guard', 't_sheets_open_guard') and not tgisinternal)
) as closed_round_guard;
