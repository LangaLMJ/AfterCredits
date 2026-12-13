-- Recommendation engine v1: title features, feedback in the log, and impressions.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261214000000_log_panel_and_progress.sql first.

begin;

-- ---------------------------------------------------------------------------
-- titles: now caches movies too, plus the features the engine scores on.
-- Filled in by the backend (with the signed-in user's token, so RLS still applies).
-- ---------------------------------------------------------------------------
alter table public.titles drop constraint if exists titles_title_id_check;
alter table public.titles
  add constraint titles_title_id_check check (title_id ~ '^(movie|tv)-[0-9]+$');

alter table public.titles
  add column if not exists name                  text,
  add column if not exists media_type            text check (media_type in ('movie', 'tv')),
  add column if not exists kind                  text check (kind in ('movie', 'series', 'anime')),
  add column if not exists year                  integer,
  add column if not exists poster_url            text,
  add column if not exists genres                text[] not null default '{}',
  add column if not exists original_language     text,
  add column if not exists origin_country        text[] not null default '{}',
  add column if not exists keywords              text[] not null default '{}',
  -- top 5 billed cast
  add column if not exists cast_names            text[] not null default '{}',
  -- directors for movies, creators for series
  add column if not exists directors             text[] not null default '{}',
  add column if not exists creators              text[] not null default '{}',
  add column if not exists companies             text[] not null default '{}',
  add column if not exists features_refreshed_at timestamptz;

-- ---------------------------------------------------------------------------
-- watch_log: "More like this", "Less like this" and "Not interested" are saved here
-- with source 'feedback'. They never change a title's status or opinion
-- (the app ignores feedback rows when working out the latest entry).
-- ---------------------------------------------------------------------------
alter table public.watch_log add column if not exists feedback text;

alter table public.watch_log
  drop constraint if exists watch_log_feedback_check,
  drop constraint if exists watch_log_feedback_source_check,
  drop constraint if exists watch_log_source_check;

alter table public.watch_log
  add constraint watch_log_feedback_check
    check (feedback in ('more_like_this', 'less_like_this', 'not_interested')),
  add constraint watch_log_source_check
    check (source in ('onboarding', 'manual', 'log', 'feedback')),
  add constraint watch_log_feedback_source_check
    check ((source = 'feedback') = (feedback is not null));

-- ---------------------------------------------------------------------------
-- impressions: every recommendation shown, and what happened next.
-- ---------------------------------------------------------------------------
create table if not exists public.impressions (
  id              bigint generated always as identity primary key,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title_id        text not null,
  position        integer not null check (position >= 0),
  reason_text     text,
  is_exploration  boolean not null default false,
  engine_version  text not null default 'v1',
  shown_at        timestamptz not null default now(),
  outcome         text check (outcome in (
                    'clicked', 'logged', 'watchlisted', 'loved', 'liked', 'neutral', 'disliked', 'dismissed'
                  )),
  outcome_at      timestamptz
);

create index if not exists impressions_user_shown_idx on public.impressions (user_id, shown_at desc);

alter table public.impressions enable row level security;

drop policy if exists "Users can read their own impressions" on public.impressions;
create policy "Users can read their own impressions"
  on public.impressions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own impressions" on public.impressions;
create policy "Users can add their own impressions"
  on public.impressions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own impressions" on public.impressions;
create policy "Users can update their own impressions"
  on public.impressions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own impressions" on public.impressions;
create policy "Users can delete their own impressions"
  on public.impressions for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
