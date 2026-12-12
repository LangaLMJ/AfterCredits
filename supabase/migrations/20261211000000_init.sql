-- AfterCredits initial schema.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.

-- ---------------------------------------------------------------------------
-- Profiles: one row per user, created automatically on sign-up.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null,
  formats     text[] not null default array['movie', 'series', 'anime'],
  country     text,
  onboarded   boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint profiles_formats_valid check (formats <@ array['movie', 'series', 'anime']::text[]),
  constraint profiles_country_code check (country is null or country ~ '^[A-Z]{2}$')
);

alter table public.profiles enable row level security;

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Create the profile when a user signs up, using the username passed in sign-up metadata.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'username'), ''), split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Watch log: what each user has watched, their rating and opinion.
-- title_id refers to the frontend's title catalogue (mock for now).
-- ---------------------------------------------------------------------------
create table public.watch_log (
  id                bigint generated always as identity primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title_id          text not null,
  status            text not null default 'finished' check (status in ('watching', 'finished', 'dropped')),
  rating            smallint check (rating between 1 and 10),
  opinion           text check (opinion in ('liked', 'disliked')),
  source            text not null default 'manual' check (source in ('onboarding', 'manual')),
  progress_watched  integer check (progress_watched >= 0),
  progress_total    integer check (progress_total > 0),
  created_at        timestamptz not null default now(),
  unique (user_id, title_id)
);

create index watch_log_user_id_idx on public.watch_log (user_id);

alter table public.watch_log enable row level security;

create policy "Users can read their own log"
  on public.watch_log for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add to their own log"
  on public.watch_log for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own log"
  on public.watch_log for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete from their own log"
  on public.watch_log for delete to authenticated
  using ((select auth.uid()) = user_id);
