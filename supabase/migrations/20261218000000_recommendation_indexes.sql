-- Indexes for the reads GET /recommendations makes on every request.
-- Several already exist from earlier migrations; they're noted here and left alone:
--   watch_log (user_id)                          watch_log_user_id_idx
--   watch_log (user_id, title_id, created_at)    watch_log_user_title_created_idx
--   impressions (user_id, shown_at desc)         impressions_user_shown_idx
--   impressions (user_id, title_kind, shown_at)  impressions_user_kind_shown_idx
--   watchlist (user_id, title_id)                unique constraint
--   trailer_views (user_id, created_at desc)     trailer_views_user_idx
--   titles (title_id)                            primary key (TMDB id and type are encoded in it)

-- The whole log for a user, newest first (recommendations, dashboard, refresh-followed).
create index if not exists watch_log_user_created_idx
  on public.watch_log (user_id, created_at desc, id desc);
