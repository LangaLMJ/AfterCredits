-- Release dates for the watchlist's "Ready to watch" and "Upcoming" sections.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261220000000_notifications.sql first.

alter table public.titles
  -- Movies: TMDB's main release date. Series and anime: when the first episode airs.
  -- (Already added by the notifications migration; listed here so this file is complete.)
  add column if not exists release_date date,
  -- 'year': only the year is known, stored as 31 December so it sorts after that year's exact
  -- dates. 'none': TMDB has no date. null: not looked up yet, so the next refresh fills it in.
  add column if not exists release_date_precision text
    check (release_date_precision in ('day', 'year', 'none')),
  -- Movies: {"ZA": "2027-01-01", ...}. This table is shared by everyone, so each country's date
  -- is kept and the app uses the one for the user's country, or release_date if it has none.
  add column if not exists release_dates jsonb not null default '{}';
