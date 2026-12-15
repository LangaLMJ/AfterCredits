-- "Reset learned taste" in Settings.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261218000000_recommendation_indexes.sql first.

-- Recommendations only learn from log entries, feedback, trailer views and impressions
-- created at or after this time. null = never reset. Nothing is deleted.
alter table public.profiles
  add column if not exists taste_reset_at timestamptz;
