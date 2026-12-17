-- "Show me different picks": remember which recommendations were refreshed away untouched.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261215000000_recommendations_v1.sql first.
--
-- A title skipped like this twice is left out of the user's recommendations for 7 days.
-- Without this migration the app still works; skips just aren't remembered.

begin;

alter table public.impressions
  add column if not exists skipped_at timestamptz;

create index if not exists impressions_user_skipped_idx
  on public.impressions (user_id, skipped_at desc)
  where skipped_at is not null;

commit;
