-- Avatars and settings.
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Needs 20261211000000_init.sql to have been run first.

-- ---------------------------------------------------------------------------
-- New profile columns
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists avatar_url   text,
  add column if not exists avatar_color text not null default '#ff7a59',
  add column if not exists never_show   text[] not null default '{}';

alter table public.profiles
  drop constraint if exists profiles_avatar_color_hex,
  add constraint profiles_avatar_color_hex check (avatar_color ~ '^#[0-9a-fA-F]{6}$');

-- ---------------------------------------------------------------------------
-- Storage bucket for profile photos.
-- Public, so <img src> works without signed URLs. Max 2 MB, images only.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Each user may only touch files inside avatars/{their user id}/.
-- (Public URLs don't need a select policy; this one lets users read their own
-- files through the API, which overwriting with upsert requires.)
drop policy if exists "Users can read their own avatar files" on storage.objects;
create policy "Users can read their own avatar files"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can upload their own avatar" on storage.objects;
create policy "Users can upload their own avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can replace their own avatar" on storage.objects;
create policy "Users can replace their own avatar"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can delete their own avatar" on storage.objects;
create policy "Users can delete their own avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
