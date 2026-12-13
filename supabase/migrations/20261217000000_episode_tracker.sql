-- Episode tracker: richer series data, caught-up positions and one-time prompts.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261216000000_format_mix_and_trailers.sql first.

begin;

-- ---------------------------------------------------------------------------
-- titles: episode data for series/anime, filled from TMDB tv details by the backend
-- (POST /titles/refresh-followed), refreshed when older than 12 hours.
-- ---------------------------------------------------------------------------
alter table public.titles
  add column if not exists last_aired_date      date,
  add column if not exists next_episode_season  integer,
  add column if not exists next_episode_number  integer,
  add column if not exists next_episode_date    date,
  add column if not exists series_status        text
    check (series_status in ('returning', 'ended', 'canceled', 'in_production')),
  add column if not exists tmdb_refreshed_at    timestamptz;
-- (last_aired_season / last_aired_episode already exist.)

-- ---------------------------------------------------------------------------
-- watch_log: where "caught up" was when the entry was saved. Set when someone marks
-- Caught up without an exact episode, or logs an exact episode that is the newest
-- aired one. A newer episode airing later is how "New episode" is detected.
-- ---------------------------------------------------------------------------
alter table public.watch_log
  add column if not exists caught_up_season  integer check (caught_up_season >= 0),
  add column if not exists caught_up_episode integer check (caught_up_episode >= 1);

-- ---------------------------------------------------------------------------
-- dismissed_prompts: one-time dashboard prompts the user has answered, such as
-- "That's the last episode of X. Mark as finished?". Once per show, for good.
-- ---------------------------------------------------------------------------
create table if not exists public.dismissed_prompts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title_id    text not null,
  prompt      text not null check (prompt in ('finish')),
  created_at  timestamptz not null default now(),
  unique (user_id, title_id, prompt)
);

alter table public.dismissed_prompts enable row level security;

drop policy if exists "Users can read their own dismissed prompts" on public.dismissed_prompts;
create policy "Users can read their own dismissed prompts"
  on public.dismissed_prompts for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can dismiss their own prompts" on public.dismissed_prompts;
create policy "Users can dismiss their own prompts"
  on public.dismissed_prompts for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own dismissed prompts" on public.dismissed_prompts;
create policy "Users can delete their own dismissed prompts"
  on public.dismissed_prompts for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
