-- =====================================================================
-- Michelle Coy Reading Competition: 11_reading_pieces.sql   (reading pieces for the judges)
--   * reading_pieces: the text of the piece the readers read, one per Item (Narrative,
--     News Item ...). The text is NEVER in the website files or the GitHub repo; it lives
--     only here and is uploaded by the Site Admin from the Setup tab (the browser turns the
--     .docx into plain text; the file itself is not kept).
--   * Nobody can read the table directly: RLS is on with NO policies and anon /
--     authenticated have no table privileges. The only way to read it is
--     get_reading_pieces(), which returns the text ONLY
--       - to an active Judge, Head Judge or Site Admin, and
--       - for an UNLOCKED piece.
--     Before that it returns just the Item name, word count and "locked" (the piece's own
--     title only to the Site Admin, who uploaded it).
--   * Unlock rule (Daniel, 29 Nov 2026): a piece unlocks as soon as the Head Judge opens
--     judging for any reader in a round that reads it (status open or closed), i.e.
--       - the round's default Item, once any reader in that round has been opened, or
--       - a reader's own Item for that round, once that reader has been opened in it.
--     It stays unlocked for the rest of the competition (entries never go back to
--     "not opened" during judging). Resetting the demo data (all entries back to
--     not opened) locks the pieces again. The rule is the same for the Site Admin.
--   * set_reading_piece() / remove_reading_piece(): Site Admin only. The audit log keeps
--     only the Item and word count, never the text.
--   * Not added to Realtime (the text must never be broadcast); the site re-reads it with
--     the rest of the data when judging opens.
-- Run after 01-10. Safe to run again.
-- =====================================================================

create table if not exists public.reading_pieces (
  item_id     uuid primary key references public.items(id) on delete cascade,
  title       text not null default '' check (length(title) <= 200),
  body        text not null check (length(btrim(body)) between 1 and 100000),
  word_count  int  not null default 0,
  file_name   text not null default '' check (length(file_name) <= 200),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);
alter table public.reading_pieces enable row level security;
do $$ declare p record;
begin -- no policies at all: the table is unreadable except through the functions below
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'reading_pieces' loop
    execute format('drop policy %I on public.reading_pieces', p.policyname);
  end loop;
end $$;
revoke all on public.reading_pieces from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reading_pieces') then
    alter publication supabase_realtime drop table public.reading_pieces;
  end if;
end $$;

-- Is the piece for this Item unlocked? (see the rule above)
create or replace function public._piece_unlocked(p_item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.reader_rounds e left join public.rounds g on g.number = e.round_no
     where e.judging_status in ('open', 'closed')
       and (coalesce(e.item_id, g.default_item_id) = p_item or g.default_item_id = p_item))
$$;

-- Judges, Head Judge, Site Admin: every Item with its piece status; text only when unlocked.
-- Returns a JSON array, one object per Item:
--   {item_id, item_title, title, word_count, has_piece, unlocked, rounds, body, updated_at}
-- rounds = the round numbers that read this Item (as default or as someone's own Item);
-- title = the piece's own title (only once unlocked, or to the Site Admin); body = null while locked.
drop function if exists public.get_reading_pieces();
create function public.get_reading_pieces() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.my_role();
begin
  if v_role is null or v_role not in ('judge', 'head_judge', 'site_admin') then
    raise exception 'Only judges can see the reading pieces.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'item_id', i.id, 'item_title', i.title,
      'title', case when v_role = 'site_admin' or u.unlocked then coalesce(p.title, '') else '' end,
      'word_count', coalesce(p.word_count, 0), 'has_piece', p.item_id is not null, 'unlocked', u.unlocked,
      'rounds', to_jsonb(coalesce((select array_agg(distinct x.n order by x.n) from (
          select g.number n from public.rounds g where g.default_item_id = i.id
          union select e.round_no from public.reader_rounds e where e.item_id = i.id) x), '{}'::int[])),
      'body', case when p.item_id is not null and u.unlocked then p.body end,
      'updated_at', p.updated_at) order by i.position, i.title)
    from public.items i
    left join public.reading_pieces p on p.item_id = i.id
    cross join lateral (select public._piece_unlocked(i.id) as unlocked) u), '[]'::jsonb);
end $$;

-- Site Admin only: add or replace the piece for an Item.
create or replace function public.set_reading_piece(p_item uuid, p_title text, p_body text, p_file_name text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_body text := btrim(replace(coalesce(p_body, ''), E'\r\n', E'\n')); v_words int;
begin
  if not public.is_admin() then raise exception 'Only the Site Admin can upload reading pieces.'; end if;
  if not exists (select 1 from public.items where id = p_item) then raise exception 'That item no longer exists.'; end if;
  if length(v_body) = 0 then raise exception 'The file has no text in it.'; end if;
  if length(v_body) > 100000 then raise exception 'The piece is too long (more than 100,000 characters).'; end if;
  v_words := coalesce(array_length(regexp_split_to_array(v_body, '\s+'), 1), 0);
  insert into public.reading_pieces (item_id, title, body, word_count, file_name, updated_at, updated_by)
  values (p_item, left(btrim(coalesce(p_title, '')), 200), v_body, v_words, left(coalesce(p_file_name, ''), 200), now(), auth.uid())
  on conflict (item_id) do update set title = excluded.title, body = excluded.body, word_count = excluded.word_count,
    file_name = excluded.file_name, updated_at = now(), updated_by = auth.uid();
  perform public._log('set_reading_piece', jsonb_build_object('item', p_item, 'words', v_words));
  return jsonb_build_object('ok', true, 'word_count', v_words);
end $$;

-- Site Admin only: remove the piece for an Item.
create or replace function public.remove_reading_piece(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the Site Admin can remove reading pieces.'; end if;
  delete from public.reading_pieces where item_id = p_item;
  if not found then raise exception 'There is no reading piece for that item.'; end if;
  perform public._log('remove_reading_piece', jsonb_build_object('item', p_item));
end $$;

revoke all on function public._piece_unlocked(uuid), public.get_reading_pieces(),
  public.set_reading_piece(uuid, text, text, text), public.remove_reading_piece(uuid) from public, anon, authenticated;
grant execute on function public.get_reading_pieces(), public.set_reading_piece(uuid, text, text, text),
  public.remove_reading_piece(uuid) to authenticated;

-- Check (no text): which Items have a piece and whether it is unlocked yet
select i.title as item, p.title as piece_title, p.word_count, p.item_id is not null as uploaded, public._piece_unlocked(i.id) as unlocked
  from public.items i left join public.reading_pieces p on p.item_id = i.id order by i.position;
