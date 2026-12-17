-- In-app notifications: new episodes, new seasons and watchlist releases.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261219000000_taste_reset.sql first, and Postgres 15 or newer (nulls not distinct).

begin;

-- ---------------------------------------------------------------------------
-- notifications: created by the backend with the user's own token (RLS applies).
--   new_episode        season/episode = the newest episode; episode_count = how many are new
--   new_season         episode_number null = "starts {event_date}"; 1 = "is out" (it has premiered)
--   watchlist_release  no season or episode
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id              bigint generated always as identity primary key,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type            text not null check (type in ('new_episode', 'new_season', 'watchlist_release')),
  title_id        text not null,
  season_number   integer check (season_number >= 0),
  episode_number  integer check (episode_number >= 1),
  episode_count   integer not null default 1 check (episode_count >= 1),
  event_date      date,
  created_at      timestamptz not null default now(),
  read_at         timestamptz,
  -- The same event is never notified twice. "nulls not distinct" matters: by default Postgres
  -- treats every null season/episode as different, which would let duplicates in.
  constraint notifications_event_key
    unique nulls not distinct (user_id, type, title_id, season_number, episode_number)
);

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx
  on public.notifications (user_id) where read_at is null;

alter table public.notifications enable row level security;

drop policy if exists "Users can read their own notifications" on public.notifications;
create policy "Users can read their own notifications"
  on public.notifications for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own notifications" on public.notifications;
create policy "Users can add their own notifications"
  on public.notifications for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own notifications" on public.notifications;
create policy "Users can update their own notifications"
  on public.notifications for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own notifications" on public.notifications;
create policy "Users can delete their own notifications"
  on public.notifications for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- profiles: which notifications to create.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists notification_prefs jsonb not null
    default '{"new_episode": true, "new_season": true, "watchlist_release": true}';

-- ---------------------------------------------------------------------------
-- titles: when a movie is released, or a series first airs (for watchlist releases).
-- ---------------------------------------------------------------------------
alter table public.titles add column if not exists release_date date;

commit;
