-- =====================================================================
-- Michelle Coy Reading Competition: 10_multi_round.sql   (readers read in several rounds)
--   * reader_rounds: one row per reader per round they take part in ("entry"), with
--     an optional Item override for that round (NULL = the round's default Item),
--     its own place in that round's reading order and its own judging status
--     (not_opened / open / closed). Only ONE entry is open at a time.
--   * Every reader takes part in every round by default: a new reader gets an entry
--     in every round, and a new round gets an entry for every reader. The Head Judge
--     or Site Admin unticks a round for one reader with Edit details
--     (set_reader_rounds). Unticking a round that already has scores needs a confirm
--     (p_clear) and deletes those scores.
--   * scores / sheets are now per entry: one score sheet per judge per reader per round.
--     They keep reader_id (filled in automatically) for the overall ranking.
--   * Overall Total = all rounds and all panel judges added up. Public page: overall only.
--   * New RPCs (old single-round ones are dropped so an old browser tab can't write
--     to the wrong place): save_entry_scores, turn_in_entry, reopen_entry_sheet,
--     open_entry, close_entry, move_entry, set_reader_rounds.
--   * readers.round_no / item_id / round / item / judging_status / opened_at / closed_at
--     are no longer used by the site (kept so older files can be re-run).
-- Run after 01-09. Safe to run again. Live data: every existing reader gets an entry in
-- every existing round, keeping its old round's Item override, status and any scores.
-- If 02, 03 or 08 is ever run again, run this file again after them.
-- =====================================================================

-- ---------- table ----------
create table if not exists public.reader_rounds (
  id              uuid primary key default gen_random_uuid(),
  reader_id       uuid not null references public.readers(id) on delete cascade,
  round_no        int  not null references public.rounds(number) on update cascade on delete cascade,
  item_id         uuid references public.items(id),          -- NULL = the round's default Item
  position        int  not null default 0,                   -- place in this round's reading order
  judging_status  text not null default 'not_opened' check (judging_status in ('not_opened','open','closed')),
  opened_at       timestamptz,
  closed_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (reader_id, round_no)
);
create unique index if not exists reader_rounds_one_open on public.reader_rounds (judging_status) where judging_status = 'open';
create index if not exists reader_rounds_order on public.reader_rounds (round_no, position);
drop trigger if exists t_reader_rounds_touch on public.reader_rounds;
create trigger t_reader_rounds_touch before update on public.reader_rounds for each row execute function public.touch_updated_at();

-- ---------- one-time move of existing readers (skips readers that already have entries) ----------
insert into public.reader_rounds (reader_id, round_no, item_id, position, judging_status, opened_at, closed_at)
select r.id, g.number,
       case when g.number = r.round_no then r.item_id end,
       row_number() over (partition by g.number order by r.position, r.created_at, r.id),
       case when g.number = r.round_no then r.judging_status else 'not_opened' end,
       case when g.number = r.round_no then r.opened_at end,
       case when g.number = r.round_no then r.closed_at end
  from public.readers r cross join public.rounds g
 where not exists (select 1 from public.reader_rounds x where x.reader_id = r.id)
on conflict (reader_id, round_no) do nothing;

-- ---------- scores + sheets per entry ----------
alter table public.scores add column if not exists entry_id uuid references public.reader_rounds(id) on delete cascade;
alter table public.sheets add column if not exists entry_id uuid references public.reader_rounds(id) on delete cascade;
update public.scores s set entry_id = e.id from public.readers r, public.reader_rounds e
 where s.entry_id is null and r.id = s.reader_id and e.reader_id = r.id and e.round_no = r.round_no;
update public.sheets s set entry_id = e.id from public.readers r, public.reader_rounds e
 where s.entry_id is null and r.id = s.reader_id and e.reader_id = r.id and e.round_no = r.round_no;
delete from public.scores where entry_id is null;
delete from public.sheets where entry_id is null;
alter table public.scores alter column entry_id set not null;
alter table public.sheets alter column entry_id set not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.scores'::regclass and contype = 'p' and pg_get_constraintdef(oid) like '%entry_id%') then
    alter table public.scores drop constraint if exists scores_pkey;
    alter table public.scores add constraint scores_pkey primary key (entry_id, judge_id, criterion_id);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.sheets'::regclass and contype = 'p' and pg_get_constraintdef(oid) like '%entry_id%') then
    alter table public.sheets drop constraint if exists sheets_pkey;
    alter table public.sheets add constraint sheets_pkey primary key (entry_id, judge_id);
  end if;
end $$;
create index if not exists scores_reader on public.scores (reader_id);
create index if not exists sheets_reader on public.sheets (reader_id);

-- reader_id always follows the entry (nobody types it)
create or replace function public.entry_reader_id() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reader_id := (select reader_id from public.reader_rounds where id = new.entry_id);
  return new;
end $$;
drop trigger if exists t_scores_entry on public.scores;
create trigger t_scores_entry before insert or update of entry_id on public.scores for each row execute function public.entry_reader_id();
drop trigger if exists t_sheets_entry on public.sheets;
create trigger t_sheets_entry before insert or update of entry_id on public.sheets for each row execute function public.entry_reader_id();

-- The old single round / item on readers is now kept in reader_rounds.
update public.readers set round_no = 1, item_id = null where round_no <> 1 or item_id is not null;

-- ---------- a new reader takes part in every round ----------
create or replace function public.reader_rounds_for_new_reader() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.reader_rounds (reader_id, round_no, item_id, position)
  select new.id, g.number, case when g.number = new.round_no then new.item_id end,
         coalesce((select max(x.position) from public.reader_rounds x where x.round_no = g.number), 0) + 1
    from public.rounds g
  on conflict (reader_id, round_no) do nothing;
  if new.round_no <> 1 or new.item_id is not null then
    update public.readers set round_no = 1, item_id = null where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists t_readers_rounds on public.readers;
create trigger t_readers_rounds after insert on public.readers for each row execute function public.reader_rounds_for_new_reader();

-- ---------- access ----------
alter table public.reader_rounds enable row level security;
revoke all on public.reader_rounds from anon, authenticated;
grant select on public.reader_rounds to authenticated;
drop policy if exists reader_rounds_select on public.reader_rounds;
create policy reader_rounds_select on public.reader_rounds for select to authenticated using (public.is_staff());
-- The Site Admin adds readers with name, school, date, district and place; rounds are added by the trigger.
revoke insert, update on public.readers from authenticated;
grant insert (position, student_name, school, reading_date, district_id) on public.readers to authenticated;
grant update (student_name, school, reading_date) on public.readers to authenticated;

-- ---------- old single-round functions go away ----------
drop function if exists public.save_scores(uuid, jsonb);
drop function if exists public.turn_in_sheet(uuid);
drop function if exists public.reopen_sheet(uuid, uuid);
drop function if exists public.open_reader(uuid, boolean);
drop function if exists public.close_reader(uuid);
drop function if exists public.set_reader_details(uuid, int, uuid, uuid);

create or replace function public._entry_label(p_entry uuid) returns text
language sql stable security definer set search_path = public as $$
  select r.student_name || ' (' || public._round_label(e.round_no) || ')'
    from public.reader_rounds e join public.readers r on r.id = e.reader_id where e.id = p_entry
$$;

-- ---------- judges (incl. Head Judge): autosave, turn in ----------
-- p_items: [{"criterion_id":"uuid","score":1..5 or null,"comment":"text"}]
create or replace function public.save_entry_scores(p_entry uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); st text; sh text; it jsonb; sc int; n int := 0;
begin
  if me is null or not public.on_panel(me) then raise exception 'Only judges on the panel can score.'; end if;
  if public._published() then raise exception 'Results have been posted, so scores are locked.'; end if;
  select judging_status into st from public.reader_rounds where id = p_entry;
  if st is null then raise exception 'That reader is no longer in this round.'; end if;
  if st = 'not_opened' then raise exception 'The Head Judge has not opened judging for this reader yet.'; end if;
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
declare me uuid := auth.uid(); st text; missing int;
begin
  if me is null or not public.on_panel(me) then raise exception 'Only judges on the panel can score.'; end if;
  if public._published() then raise exception 'Results have been posted, so scores are locked.'; end if;
  select judging_status into st from public.reader_rounds where id = p_entry;
  if st is null or st = 'not_opened' then raise exception 'The Head Judge has not opened judging for this reader yet.'; end if;
  select count(*) into missing from public.criteria c
   where not exists (select 1 from public.scores s where s.entry_id = p_entry and s.judge_id = me
                       and s.criterion_id = c.id and s.score is not null);
  if missing > 0 then raise exception 'Please score every criterion before you finalize (% still unscored).', missing; end if;
  insert into public.sheets (entry_id, judge_id, status, turned_in_at, updated_at)
  values (p_entry, me, 'turned_in', now(), now())
  on conflict (entry_id, judge_id) do update set status = 'turned_in', turned_in_at = now(), updated_at = now();
  perform public._log('turn_in_sheet', jsonb_build_object('entry', p_entry));
end $$;

-- Head Judge (Site Admin may also): reopen a turned-in sheet
create or replace function public.reopen_entry_sheet(p_entry uuid, p_judge uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_head() or public.is_admin()) then raise exception 'Only the Head Judge can reopen a score sheet.'; end if;
  if public._published() then raise exception 'Results are posted. Ask the Site Admin to revert the finalization first.'; end if;
  update public.sheets set status = 'draft', reopened_at = now(), reopened_by = auth.uid(), updated_at = now()
   where entry_id = p_entry and judge_id = p_judge and status = 'turned_in';
  if not found then raise exception 'That sheet is not turned in, so there is nothing to reopen.'; end if;
  perform public._log('reopen_sheet', jsonb_build_object('entry', p_entry, 'judge', p_judge));
end $$;

-- Head Judge only: open / close judging for one reader in one round (one open at a time)
create or replace function public.open_entry(p_entry uuid, p_close_current boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare cur uuid;
begin
  if not public.is_head() then raise exception 'Only the Head Judge can open judging.'; end if;
  if public._published() then raise exception 'Results are posted, so judging is closed.'; end if;
  if not exists (select 1 from public.reader_rounds where id = p_entry) then raise exception 'That reader is no longer in this round.'; end if;
  select id into cur from public.reader_rounds where judging_status = 'open' and id <> p_entry;
  if cur is not null then
    if not p_close_current then raise exception 'Judging is still open for %. Close it first.', public._entry_label(cur); end if;
    update public.reader_rounds set judging_status = 'closed', closed_at = now() where id = cur;
  end if;
  update public.reader_rounds set judging_status = 'open', opened_at = now() where id = p_entry;
  perform public._log('open_reader', jsonb_build_object('entry', p_entry, 'closed', cur));
end $$;

create or replace function public.close_entry(p_entry uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_head() then raise exception 'Only the Head Judge can close judging.'; end if;
  update public.reader_rounds set judging_status = 'closed', closed_at = now() where id = p_entry and judging_status = 'open';
  if not found then raise exception 'That reader is not open.'; end if;
  perform public._log('close_reader', jsonb_build_object('entry', p_entry));
end $$;

-- Head Judge or Site Admin: move an entry to place p_to (1 = first) in its round's reading order.
create or replace function public.move_entry(p_entry uuid, p_to int) returns void
language plpgsql security definer set search_path = public as $$
declare v_round int; v_n int; v_from int;
begin
  perform public._setup_guard();
  select round_no into v_round from public.reader_rounds where id = p_entry;
  if v_round is null then raise exception 'That reader is no longer in this round.'; end if;
  select count(*) into v_n from public.reader_rounds where round_no = v_round;
  p_to := greatest(1, least(coalesce(p_to, 1), v_n));
  select rn into v_from from (select id, row_number() over (order by position, created_at, id) rn from public.reader_rounds where round_no = v_round) q where id = p_entry;
  update public.reader_rounds e set position = x.newpos
  from (
    select id, case when rn < p_to then rn else rn + 1 end as newpos
      from (select id, row_number() over (order by position, created_at, id) rn from public.reader_rounds where round_no = v_round and id <> p_entry) q
    union all select p_entry, p_to
  ) x where e.id = x.id and e.position is distinct from x.newpos;
  perform public._log('move_entry', jsonb_build_object('entry', p_entry, 'round', v_round, 'from', v_from, 'to', p_to));
end $$;

-- Head Judge or Site Admin: a reader's District, and which rounds they read in with an
-- optional Item per round. p_rounds: [{"round_no":1,"item_id":null}, {"round_no":2,"item_id":"uuid"}]
-- Removing a round that has saved scores needs p_clear = true (those scores are deleted).
create or replace function public.set_reader_rounds(p_reader uuid, p_district uuid, p_rounds jsonb, p_clear boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o public.readers; x jsonb; v_no int; v_item uuid; v_keep int[] := '{}'; v_cnt int; v_open text; v_lbl text;
  v_added int := 0; v_removed int := 0;
begin
  perform public._setup_guard();
  select * into o from public.readers where id = p_reader;
  if o.id is null then raise exception 'That reader no longer exists.'; end if;
  if p_district is not null and not exists (select 1 from public.districts where id = p_district) then raise exception 'That district no longer exists.'; end if;
  if p_rounds is null or jsonb_typeof(p_rounds) <> 'array' then raise exception 'Bad round data.'; end if;
  for x in select * from jsonb_array_elements(p_rounds) loop
    v_no := (x->>'round_no')::int;
    if not exists (select 1 from public.rounds where number = v_no) then raise exception 'That round does not exist.'; end if;
    v_item := nullif(x->>'item_id', '')::uuid;
    if v_item is not null and not exists (select 1 from public.items where id = v_item) then raise exception 'That item no longer exists.'; end if;
    v_keep := v_keep || v_no;
  end loop;
  if coalesce(array_length(v_keep, 1), 0) = 0 then raise exception 'Tick at least one round for %.', o.student_name; end if;
  -- rounds being taken away
  select string_agg(public._round_label(round_no), ', ' order by round_no) into v_open
    from public.reader_rounds where reader_id = p_reader and not (round_no = any (v_keep)) and judging_status = 'open';
  if v_open is not null then raise exception 'Judging is open for % in %. Close it first.', o.student_name, v_open; end if;
  select count(*), string_agg(distinct public._round_label(e.round_no), ', ') into v_cnt, v_lbl
    from public.scores s join public.reader_rounds e on e.id = s.entry_id
   where e.reader_id = p_reader and not (e.round_no = any (v_keep));
  if v_cnt = 0 then
    select count(*), string_agg(distinct public._round_label(e.round_no), ', ') into v_cnt, v_lbl
      from public.sheets s join public.reader_rounds e on e.id = s.entry_id
     where e.reader_id = p_reader and not (e.round_no = any (v_keep));
  end if;
  if v_cnt > 0 and public._published() then raise exception 'Results are posted. Revert the finalization before taking % out of %.', o.student_name, v_lbl; end if;
  if v_cnt > 0 and not p_clear then raise exception '% already has % saved score(s) in %. Confirm to clear them.', o.student_name, v_cnt, v_lbl; end if;
  delete from public.reader_rounds where reader_id = p_reader and not (round_no = any (v_keep));
  get diagnostics v_removed = row_count;
  -- rounds added (at the end of that round's order) and the Item for each round
  for x in select * from jsonb_array_elements(p_rounds) loop
    v_no := (x->>'round_no')::int; v_item := nullif(x->>'item_id', '')::uuid;
    if not exists (select 1 from public.reader_rounds where reader_id = p_reader and round_no = v_no) then
      insert into public.reader_rounds (reader_id, round_no, item_id, position)
      values (p_reader, v_no, v_item, coalesce((select max(position) from public.reader_rounds where round_no = v_no), 0) + 1);
      v_added := v_added + 1;
    else
      update public.reader_rounds set item_id = v_item where reader_id = p_reader and round_no = v_no and item_id is distinct from v_item;
    end if;
  end loop;
  update public.readers set district_id = p_district where id = p_reader and district_id is distinct from p_district;
  perform public._log('set_reader_rounds', jsonb_build_object('reader', p_reader, 'name', o.student_name, 'rounds', p_rounds,
    'district', p_district, 'added', v_added, 'removed', v_removed, 'cleared_scores', v_cnt));
  return jsonb_build_object('added', v_added, 'removed', v_removed);
end $$;

-- ---------- Site Admin: substitute a reader (keeps every round place, clears scores) ----------
create or replace function public.substitute_reader(p_reader uuid, p_name text, p_school text, p_clear_scores boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Only the Site Admin can substitute a reader.'; end if;
  if public._published() then raise exception 'Results are posted. Revert the finalization before changing readers.'; end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then raise exception 'Type the new reader''s name.'; end if;
  select count(*) into n from public.scores where reader_id = p_reader;
  if n > 0 and not p_clear_scores then raise exception 'This reader already has % scores. Confirm to clear them.', n; end if;
  delete from public.scores where reader_id = p_reader;
  delete from public.sheets where reader_id = p_reader;
  update public.readers set student_name = btrim(p_name), school = coalesce(btrim(p_school), school) where id = p_reader;
  if not found then raise exception 'That reader no longer exists.'; end if;
  update public.reader_rounds set judging_status = 'not_opened', opened_at = null, closed_at = null where reader_id = p_reader;
  perform public._log('substitute_reader', jsonb_build_object('reader', p_reader, 'cleared_scores', n));
end $$;

-- ---------- ranking: every round and every PANEL judge added up; ties share a place ----------
create or replace function public._ranking() returns table(place int, reader_id uuid, name text, school text, total int)
language sql stable security definer set search_path = public as $$
  with t as (
    select r.id, r.student_name, r.school, r.position,
           coalesce((select sum(s.score) from public.scores s
                       join public.reader_rounds e on e.id = s.entry_id
                       join public.panel p on p.judge_id = s.judge_id
                       join public.criteria c on c.id = s.criterion_id
                      where e.reader_id = r.id), 0)::int as total
    from public.readers r
  )
  select (rank() over (order by total desc))::int, id, student_name, school, total
  from t order by total desc, position, student_name
$$;

-- ---------- Head Judge only: finalize -> publish ----------
create or replace function public.finalize_results() returns jsonb
language plpgsql security definer set search_path = public as $$
declare open_n int; missing int; n int; snap jsonb;
begin
  if not public.is_head() then raise exception 'Only the Head Judge can finalize and publish results.'; end if;
  if public._published() then raise exception 'Results are already posted.'; end if;
  select count(*) into n from public.reader_rounds;
  if n = 0 then raise exception 'There are no readers.'; end if;
  select count(*) into open_n from public.reader_rounds where judging_status <> 'closed';
  if open_n > 0 then raise exception 'Close judging for every reader in every round first (% not closed).', open_n; end if;
  -- every panel judge must have turned in a complete sheet for every reader in every round
  select count(*) into missing from public.reader_rounds e cross join public.panel p
   where not exists (select 1 from public.sheets sh where sh.entry_id = e.id and sh.judge_id = p.judge_id and sh.status = 'turned_in')
      or exists (select 1 from public.criteria c where not exists (
                   select 1 from public.scores s where s.entry_id = e.id and s.judge_id = p.judge_id
                      and s.criterion_id = c.id and s.score is not null));
  if missing > 0 then raise exception 'Some score sheets are not turned in or not complete (% missing).', missing; end if;
  select coalesce(jsonb_agg(jsonb_build_object('place', place, 'name', name, 'school', school, 'total', total)), '[]'::jsonb)
    into snap from public._ranking() where reader_id in (select reader_id from public.reader_rounds);
  update public.finalization set status = 'published', published_at = now(), published_by = auth.uid(), results = snap where id = 1;
  perform public._log('finalize_results', jsonb_build_object('results', snap));
  return snap;
end $$;

-- ---------- Setup changes: same as 08_setup.sql, with rounds that hold every reader ----------
create or replace function public.setup_change(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a jsonb := coalesce(p_args, '{}'::jsonb);
  v_id uuid; v_txt text; v_n int; v_max int; v_cnt int; v_def uuid; v_old text;
begin
  perform public._setup_guard();
  if p_action in ('add_item', 'rename_item') then
    v_txt := btrim(coalesce(a->>'title', ''));
    if length(v_txt) not between 1 and 200 then raise exception 'Type the item title (up to 200 characters).'; end if;
    if exists (select 1 from public.items where lower(btrim(title)) = lower(v_txt) and id is distinct from (a->>'id')::uuid) then
      raise exception 'There is already an item called "%".', v_txt;
    end if;
  elsif p_action in ('add_district', 'rename_district') then
    v_txt := btrim(coalesce(a->>'name', ''));
    if length(v_txt) not between 1 and 40 then raise exception 'Type the district name (up to 40 characters).'; end if;
    if exists (select 1 from public.districts where lower(btrim(name)) = lower(v_txt) and id is distinct from (a->>'id')::uuid) then
      raise exception 'There is already a district called "%".', v_txt;
    end if;
  end if;

  if p_action = 'add_item' then
    insert into public.items (title, position) values (v_txt, coalesce((select max(position) from public.items), 0) + 1) returning id into v_id;
    update public.rounds set default_item_id = v_id where default_item_id is null;   -- the first item becomes the default
  elsif p_action = 'rename_item' then
    v_id := (a->>'id')::uuid;
    select title into v_old from public.items where id = v_id;
    if v_old is null then raise exception 'That item no longer exists.'; end if;
    update public.items set title = v_txt where id = v_id;
    a := a || jsonb_build_object('from', v_old);
  elsif p_action = 'remove_item' then
    v_id := (a->>'id')::uuid;
    select title into v_old from public.items where id = v_id;
    if v_old is null then raise exception 'That item no longer exists.'; end if;
    select count(distinct reader_id) into v_cnt from public.reader_rounds where item_id = v_id;
    if v_cnt > 0 then raise exception '"%" is set for % reader(s). Change them to another item first.', v_old, v_cnt; end if;
    select min(number) into v_n from public.rounds where default_item_id = v_id;
    if v_n is not null then raise exception '"%" is the default item for %. Pick another default first.', v_old, public._round_label(v_n); end if;
    update public.readers set item_id = null where item_id = v_id;
    delete from public.items where id = v_id;
    a := a || jsonb_build_object('title', v_old);
  elsif p_action = 'set_round_count' then
    v_n := (a->>'count')::int;
    if v_n is null or v_n not between 1 and 20 then raise exception 'Pick between 1 and 20 rounds.'; end if;
    select coalesce(max(number), 0) into v_max from public.rounds;
    if v_n < v_max then
      select min(e.round_no) into v_cnt from public.reader_rounds e
       where e.round_no > v_n and (exists (select 1 from public.scores s where s.entry_id = e.id)
                                   or exists (select 1 from public.sheets s where s.entry_id = e.id));
      if v_cnt is not null then raise exception '% already has scores, so it can''t be removed.', public._round_label(v_cnt); end if;
      select min(round_no) into v_cnt from public.reader_rounds where round_no > v_n and judging_status = 'open';
      if v_cnt is not null then raise exception 'Judging is open in %. Close it first.', public._round_label(v_cnt); end if;
      delete from public.rounds where number > v_n;    -- their reader entries go with them
    elsif v_n > v_max then
      select default_item_id into v_def from public.rounds order by number desc limit 1;
      insert into public.rounds (number, default_item_id) select g, v_def from generate_series(v_max + 1, v_n) g on conflict (number) do nothing;
      -- every reader takes part in the new round(s), in the readers' list order
      insert into public.reader_rounds (reader_id, round_no, position)
      select r.id, g, row_number() over (partition by g order by r.position, r.created_at, r.id)
        from public.readers r cross join generate_series(v_max + 1, v_n) g
      on conflict (reader_id, round_no) do nothing;
    end if;
  elsif p_action = 'set_round' then
    v_n := (a->>'number')::int;
    if not exists (select 1 from public.rounds where number = v_n) then raise exception 'That round does not exist.'; end if;
    if a ? 'name' then
      v_txt := btrim(coalesce(a->>'name', ''));
      if length(v_txt) > 40 then raise exception 'Keep the round name to 40 characters.'; end if;
      update public.rounds set name = v_txt where number = v_n;
    end if;
    if a ? 'default_item_id' then
      v_def := nullif(a->>'default_item_id', '')::uuid;
      if v_def is not null and not exists (select 1 from public.items where id = v_def) then raise exception 'That item no longer exists.'; end if;
      update public.rounds set default_item_id = v_def where number = v_n;
    end if;
  elsif p_action = 'add_district' then
    insert into public.districts (name, position) values (v_txt, coalesce((select max(position) from public.districts), 0) + 1) returning id into v_id;
  elsif p_action = 'rename_district' then
    v_id := (a->>'id')::uuid;
    select name into v_old from public.districts where id = v_id;
    if v_old is null then raise exception 'That district no longer exists.'; end if;
    update public.districts set name = v_txt where id = v_id;
    a := a || jsonb_build_object('from', v_old);
  elsif p_action = 'remove_district' then
    v_id := (a->>'id')::uuid;
    select name into v_old from public.districts where id = v_id;
    if v_old is null then raise exception 'That district no longer exists.'; end if;
    select count(*) into v_cnt from public.readers where district_id = v_id;
    if v_cnt > 0 then raise exception '% has % reader(s). Move them to another district first.', v_old, v_cnt; end if;
    delete from public.districts where id = v_id;
    a := a || jsonb_build_object('name', v_old);
  else
    raise exception 'Unknown setup change.';
  end if;
  perform public._log('setup_' || p_action, a);
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- ---------- privileges ----------
revoke all on function public._entry_label(uuid), public.entry_reader_id(), public.reader_rounds_for_new_reader(),
  public.save_entry_scores(uuid, jsonb), public.turn_in_entry(uuid), public.reopen_entry_sheet(uuid, uuid),
  public.open_entry(uuid, boolean), public.close_entry(uuid), public.move_entry(uuid, int),
  public.set_reader_rounds(uuid, uuid, jsonb, boolean), public.substitute_reader(uuid, text, text, boolean),
  public._ranking(), public.finalize_results(), public.setup_change(text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.save_entry_scores(uuid, jsonb), public.turn_in_entry(uuid), public.reopen_entry_sheet(uuid, uuid),
  public.open_entry(uuid, boolean), public.close_entry(uuid), public.move_entry(uuid, int),
  public.set_reader_rounds(uuid, uuid, jsonb, boolean), public.substitute_reader(uuid, text, text, boolean),
  public.finalize_results(), public.setup_change(text, jsonb)
  to authenticated;

-- ---------- live updates ----------
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reader_rounds') then
    alter publication supabase_realtime add table public.reader_rounds;
  end if;
end $$;

-- Check: one row per reader per round
select r.position, r.student_name, e.round_no, public._round_label(e.round_no) as round, e.position as place_in_round,
       coalesce(i.title, '') as item, e.judging_status
  from public.reader_rounds e join public.readers r on r.id = e.reader_id
  left join public.rounds g on g.number = e.round_no
  left join public.items i on i.id = coalesce(e.item_id, g.default_item_id)
 order by e.round_no, e.position;
