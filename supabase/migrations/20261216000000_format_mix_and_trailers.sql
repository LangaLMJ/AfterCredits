-- Format balance and trailers.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261215000000_recommendations_v1.sql first.

begin;

-- ---------------------------------------------------------------------------
-- impressions: remember each pick's format (for the per-format minimums), and
-- record "trailer" when a trailer is opened from a recommendation.
-- ---------------------------------------------------------------------------
alter table public.impressions
  add column if not exists title_kind text check (title_kind in ('movie', 'series', 'anime'));

alter table public.impressions drop constraint if exists impressions_outcome_check;
alter table public.impressions
  add constraint impressions_outcome_check check (outcome in (
    'clicked', 'logged', 'watchlisted', 'trailer', 'loved', 'liked', 'neutral', 'disliked', 'dismissed'
  ));

create index if not exists impressions_user_kind_shown_idx
  on public.impressions (user_id, title_kind, shown_at desc);

-- ---------------------------------------------------------------------------
-- trailer_views: trailers watched for 10+ seconds. A weak taste signal (+0.2 to the
-- title's features); never a log entry.
-- ---------------------------------------------------------------------------
create table if not exists public.trailer_views (
  id               bigint generated always as identity primary key,
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title_id         text not null,
  watched_seconds  integer not null check (watched_seconds >= 0),
  created_at       timestamptz not null default now()
);

create index if not exists trailer_views_user_idx on public.trailer_views (user_id, created_at desc);

alter table public.trailer_views enable row level security;

drop policy if exists "Users can read their own trailer views" on public.trailer_views;
create policy "Users can read their own trailer views"
  on public.trailer_views for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own trailer views" on public.trailer_views;
create policy "Users can add their own trailer views"
  on public.trailer_views for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- The watch time is updated while the trailer keeps playing.
drop policy if exists "Users can update their own trailer views" on public.trailer_views;
create policy "Users can update their own trailer views"
  on public.trailer_views for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own trailer views" on public.trailer_views;
create policy "Users can delete their own trailer views"
  on public.trailer_views for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
