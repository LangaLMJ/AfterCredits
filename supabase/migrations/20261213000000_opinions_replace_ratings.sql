-- Replace 1–10 ratings with four opinions, and stop marking onboarding picks as "finished".
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs the earlier migrations to have been run first.

begin;

-- 1. Opinions: disliked / neutral / liked / loved (was liked / disliked).
alter table public.watch_log drop constraint if exists watch_log_opinion_check;

-- 2. Convert existing ratings into opinions (a rating wins over an older onboarding opinion).
update public.watch_log
set opinion = case
  when rating >= 9 then 'loved'
  when rating >= 7 then 'liked'
  when rating >= 5 then 'neutral'
  else 'disliked'
end
where rating is not null;

alter table public.watch_log
  add constraint watch_log_opinion_check check (opinion in ('disliked', 'neutral', 'liked', 'loved'));

-- 3. Ratings are gone.
alter table public.watch_log drop column if exists rating;

-- 4. Status is optional: onboarding picks say what you thought, not whether you finished it.
alter table public.watch_log alter column status drop not null;
alter table public.watch_log alter column status drop default;

update public.watch_log
set status = null
where source = 'onboarding';

commit;
