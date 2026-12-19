-- Count of Google Places lookups per day, for all users together (Pacific day, when Google's quota resets).
create table if not exists public.pt_places_usage (day date primary key, n integer not null default 0);
alter table public.pt_places_usage enable row level security;
-- pt_bump_places(p_name): counts one lookup for a listed name, returns today's total. service_role only.
-- pt_places_today(p_name): today's total, for a listed name. See the database for the function bodies.
