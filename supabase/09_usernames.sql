-- =====================================================================
-- Michelle Coy Reading Competition: 09_usernames.sql
-- Sign in with a USERNAME or an email (Daniel's design change, Nov 26, 2026).
-- Run after 01-08. Safe to run again. Changes no existing login: the 6 accounts keep
-- signing in with their emails, and their username stays empty until the Site Admin sets one.
--
--  * profiles.username: lowercase letters, digits, dot, dash, underscore; 3-30 characters;
--    unique (case-insensitive). NULL = no username yet.
--  * Only the admin-users Edge Function (service role) writes it. Signed-in users have no
--    column grant on it, so nobody can set or change their own username.
--  * An account made with a username and no email gets a hidden login email
--    <username>@mcrc.local in Supabase Auth. The website never shows it.
--  * login_email(p_login): the login page turns a username into the email Supabase Auth
--    needs. Callable before sign-in (anon). Returns ONLY the email of the one active account
--    whose username matches exactly, otherwise NULL. No wildcards, no lists, no other columns.
-- =====================================================================
alter table public.profiles add column if not exists username text;

alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format
  check (username is null or username ~ '^[a-z0-9._-]{3,30}$');

create unique index if not exists profiles_username_key on public.profiles (lower(username));

create or replace function public.login_email(p_login text) returns text
language sql stable security definer set search_path = public as $$
  select p.email
  from public.profiles p
  where p.username is not null
    and lower(p.username) = lower(btrim(coalesce(p_login, '')))
    and p.active and p.role is not null
  limit 1
$$;
revoke all on function public.login_email(text) from public, anon, authenticated;
grant execute on function public.login_email(text) to anon, authenticated;

-- Check (read-only): every account with its username (NULL until the Site Admin sets one).
select full_name, role, username, email from public.profiles order by role nulls last, full_name;
