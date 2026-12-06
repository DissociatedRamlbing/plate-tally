-- Plate Tally database. Applied to the Supabase project on 2026-12-06; kept here for reference.
create schema if not exists private;
grant usage on schema private to authenticated;

-- Who may use the app. No policies: only the project owner can read or change it.
create table public.allowed_emails (
  email text primary key check (email = lower(email))
);
alter table public.allowed_emails enable row level security;

create or replace function private.is_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.allowed_emails a
    where a.email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  );
$$;
revoke all on function private.is_allowed() from public, anon;
grant execute on function private.is_allowed() to authenticated;

-- One row per logged food. The app's record is kept whole in data.
create table public.entries (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  day text not null check (day ~ '^\d{4}-\d{2}-\d{2}$'),
  at bigint not null default 0,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index entries_user_day on public.entries (user_id, day);
create index entries_user_at on public.entries (user_id, at desc);
alter table public.entries enable row level security;
create policy entries_own on public.entries for all to authenticated
  using ((select auth.uid()) = user_id and (select private.is_allowed()))
  with check ((select auth.uid()) = user_id and (select private.is_allowed()));

-- Targets profile, remembered picker answers, recent places.
create table public.prefs (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.prefs enable row level security;
create policy prefs_own on public.prefs for all to authenticated
  using ((select auth.uid()) = user_id and (select private.is_allowed()))
  with check ((select auth.uid()) = user_id and (select private.is_allowed()));

-- Daily count of readings, for the spending cap.
create table public.usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  n integer not null default 0,
  primary key (user_id, day)
);
alter table public.usage enable row level security;
create policy usage_read_own on public.usage for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.bump_usage() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v integer;
  uid uuid := auth.uid();
begin
  if uid is null or not private.is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.usage (user_id, day, n)
  values (uid, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update set n = public.usage.n + 1
  returning n into v;
  return v;
end;
$$;
revoke all on function public.bump_usage() from public, anon;
grant execute on function public.bump_usage() to authenticated;

-- Refuse sign-ups from emails that are not on the list.
create or replace function private.block_unlisted_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.allowed_emails a where a.email = lower(coalesce(new.email, ''))
  ) then
    raise exception 'This email is not on the Plate Tally allow-list.';
  end if;
  return new;
end;
$$;
revoke all on function private.block_unlisted_signup() from public, anon, authenticated;
create trigger plate_tally_allowlist before insert on auth.users
  for each row execute function private.block_unlisted_signup();
