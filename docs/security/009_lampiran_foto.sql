alter table public.leave_requests add column if not exists photo_path text;
alter table public.correction_requests add column if not exists photo_path text;

drop policy if exists "notifications_hr_insert" on public.notifications;
create policy "notifications_hr_insert" on public.notifications
  for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('admin','kepegawaian')
    )
  );

drop policy if exists "selfie_hr_read" on storage.objects;
create policy "selfie_hr_read" on storage.objects for select
  using (
    bucket_id = 'selfie' and exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('admin','kepegawaian')
    )
  );
