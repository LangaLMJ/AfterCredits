-- Where to watch: the user's streaming services, the shared availability cache, and
-- "now on your service" notifications.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261220000000_notifications.sql first.

begin;

-- ---------------------------------------------------------------------------
-- profiles: the streaming services the user has (TMDB watch provider ids).
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists services integer[] not null default '{}';

-- ---------------------------------------------------------------------------
-- title_availability: TMDB's where-to-watch data (from JustWatch), one row per title and
-- country, refreshed by the backend at most once a day.
--   flatrate/free/ads/rent/buy  provider ids, in TMDB's display order
--   offer_since                 provider id → the day we first saw it streaming there
--                               (null = it already was when we first looked)
-- ---------------------------------------------------------------------------
create table if not exists public.title_availability (
  title_id         text not null check (title_id ~ '^(movie|tv)-[0-9]+$'),
  region           text not null check (region ~ '^[A-Z]{2}$'),
  flatrate         integer[] not null default '{}',
  free             integer[] not null default '{}',
  ads              integer[] not null default '{}',
  rent             integer[] not null default '{}',
  buy              integer[] not null default '{}',
  tmdb_watch_link  text,
  offer_since      jsonb not null default '{}',
  checked_at       timestamptz not null default now(),
  primary key (title_id, region)
);

alter table public.title_availability enable row level security;

drop policy if exists "Signed-in users can read availability" on public.title_availability;
create policy "Signed-in users can read availability"
  on public.title_availability for select to authenticated
  using (true);

-- Written by the backend with the user's own token, like the titles cache.
-- TODO: move these writes to the backend (service role) so users can't edit the shared cache.
drop policy if exists "Signed-in users can add availability" on public.title_availability;
create policy "Signed-in users can add availability"
  on public.title_availability for insert to authenticated
  with check (true);

drop policy if exists "Signed-in users can refresh availability" on public.title_availability;
create policy "Signed-in users can refresh availability"
  on public.title_availability for update to authenticated
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------
-- notifications: now_on_service, once per title and service.
-- ---------------------------------------------------------------------------
alter table public.notifications add column if not exists provider_id integer;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check
    check (type in ('new_episode', 'new_season', 'watchlist_release', 'now_on_service'));

alter table public.notifications drop constraint if exists notifications_event_key;
alter table public.notifications
  add constraint notifications_event_key
    unique nulls not distinct (user_id, type, title_id, season_number, episode_number, provider_id);

alter table public.profiles
  alter column notification_prefs
    set default '{"new_episode": true, "new_season": true, "watchlist_release": true, "now_on_service": true}';

commit;
