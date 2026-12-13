-- Log panel, series progress, watchlist and a series cache.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs the earlier migrations (init, avatars_and_settings, opinions_replace_ratings) first.
--
-- Note: the log table in this project is watch_log (it's what other docs call "log_entries").

begin;

-- ---------------------------------------------------------------------------
-- watch_log: keep history. Each save adds a row; the latest row per title is "current".
-- ---------------------------------------------------------------------------
alter table public.watch_log drop constraint if exists watch_log_user_id_title_id_key;

create index if not exists watch_log_user_title_created_idx
  on public.watch_log (user_id, title_id, created_at desc);

alter table public.watch_log
  add column if not exists season_number   integer,
  add column if not exists episode_number  integer,
  add column if not exists progress_bucket text,
  add column if not exists watched_when    text,
  add column if not exists is_rewatch      boolean not null default false,
  add column if not exists drop_point      text,
  add column if not exists reasons         text[] not null default '{}',
  add column if not exists note            text;

alter table public.watch_log
  drop constraint if exists watch_log_season_number_check,
  drop constraint if exists watch_log_episode_number_check,
  drop constraint if exists watch_log_progress_bucket_check,
  drop constraint if exists watch_log_watched_when_check,
  drop constraint if exists watch_log_drop_point_check,
  drop constraint if exists watch_log_note_check,
  drop constraint if exists watch_log_status_check,
  drop constraint if exists watch_log_opinion_check,
  drop constraint if exists watch_log_source_check;

alter table public.watch_log
  add constraint watch_log_season_number_check check (season_number >= 0),
  add constraint watch_log_episode_number_check check (episode_number >= 1),
  add constraint watch_log_progress_bucket_check
    check (progress_bucket in ('just_started', 'partway', 'nearly_done', 'caught_up')),
  add constraint watch_log_watched_when_check check (watched_when in ('recent', 'this_year', 'years_ago')),
  add constraint watch_log_drop_point_check check (drop_point in ('early', 'partway', 'late')),
  add constraint watch_log_note_check check (char_length(note) <= 280),
  -- status may also be null (onboarding picks)
  add constraint watch_log_status_check check (status in ('watching', 'finished', 'dropped')),
  add constraint watch_log_opinion_check check (opinion in ('loved', 'liked', 'neutral', 'disliked')),
  add constraint watch_log_source_check check (source in ('onboarding', 'manual', 'log'));

-- ---------------------------------------------------------------------------
-- Watchlist ("Want to watch")
-- ---------------------------------------------------------------------------
create table if not exists public.watchlist (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title_id    text not null,
  created_at  timestamptz not null default now(),
  unique (user_id, title_id)
);

alter table public.watchlist enable row level security;

drop policy if exists "Users can read their own watchlist" on public.watchlist;
create policy "Users can read their own watchlist"
  on public.watchlist for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add to their own watchlist" on public.watchlist;
create policy "Users can add to their own watchlist"
  on public.watchlist for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can remove from their own watchlist" on public.watchlist;
create policy "Users can remove from their own watchlist"
  on public.watchlist for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- titles: shared cache of TMDB series info (series and anime shows), refreshed by the app
-- whenever a series is logged or opened. Public TMDB data only, nothing per-user.
-- ---------------------------------------------------------------------------
create table if not exists public.titles (
  title_id               text primary key check (title_id ~ '^tv-[0-9]+$'),
  is_airing              boolean,
  number_of_seasons      integer,
  number_of_episodes     integer,
  next_episode_air_date  date,
  last_aired_season      integer,
  last_aired_episode     integer,
  -- [{"season_number": 1, "episode_count": 10}, ...] (specials excluded)
  seasons                jsonb not null default '[]',
  refreshed_at           timestamptz not null default now()
);

alter table public.titles enable row level security;

drop policy if exists "Signed-in users can read titles" on public.titles;
create policy "Signed-in users can read titles"
  on public.titles for select to authenticated
  using (true);

-- TODO: move these writes to the backend (service role) so users can't edit the shared cache.
drop policy if exists "Signed-in users can add titles" on public.titles;
create policy "Signed-in users can add titles"
  on public.titles for insert to authenticated
  with check (true);

drop policy if exists "Signed-in users can refresh titles" on public.titles;
create policy "Signed-in users can refresh titles"
  on public.titles for update to authenticated
  using (true)
  with check (true);

commit;
