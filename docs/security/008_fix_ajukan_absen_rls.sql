-- 008: Fix Ajukan Absen RLS + boleh tanggal hari ini (2026-12-18)
-- Dijalankan Carla via Supabase MCP. Policy lama correction_self_insert
-- masih khusus lupa_pulang, menolak dinas/operasional pegawai biasa.
begin;
alter table public.correction_requests alter column attendance_id drop not null;
alter table public.correction_requests alter column actual_clock_out drop not null;
drop policy if exists correction_self_insert on public.correction_requests;
create policy correction_self_insert on public.correction_requests
  for insert to authenticated
  with check (
    employee_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and jenis_koreksi in ('lupa_pulang','lupa_masuk','salah_jam','lupa_istirahat','dinas','operasional')
    and work_date <= (now() at time zone 'Asia/Jakarta')::date
    and work_date >= (now() at time zone 'Asia/Jakarta')::date - 7
  );
create or replace function public.guard_correction_insert()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare v_today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if new.work_date > v_today then
    raise exception 'Koreksi tidak boleh untuk tanggal mendatang';
  end if;
  if new.work_date < v_today - 7 then
    raise exception 'Koreksi maksimal 7 hari ke belakang';
  end if;
  if new.jenis_koreksi not in ('lupa_pulang','lupa_masuk','salah_jam','lupa_istirahat','dinas','operasional') then
    raise exception 'Jenis koreksi tidak dikenal';
  end if;
  return new;
end $function$;
commit;
