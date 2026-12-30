-- =============================================================================
-- MENJADIKAN SATU AKUN SEBAGAI ADMIN
-- =============================================================================
-- Jalankan manual sekali di Supabase Dashboard -> SQL Editor.
-- Ganti 'email-admin@contoh.com' dengan email akun yang SUDAH terdaftar di
-- Authentication -> Users. Akun admin tidak bisa dibuat dari halaman login.
--
-- Aman dijalankan berulang:
--   - bila baris profiles belum ada (mis. login Google pertama kali) -> dibuat,
--   - bila sudah ada -> perannya diubah menjadi 'admin', nama tetap diisi.
-- Setelah menjalankan ini, logout lalu login ulang di aplikasi agar sesi
-- membaca peran terbaru. Admin bisa menaikkan pengguna lain lewat panel /admin.

insert into public.profiles (id, role, full_name)
select
  u.id,
  'admin',
  coalesce(
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(u.raw_user_meta_data->>'name', ''),
    split_part(u.email, '@', 1)
  )
from auth.users u
where lower(u.email) = lower('email-admin@contoh.com')
on conflict (id) do update
set role = 'admin';

-- Verifikasi: hasil harus 1 baris dengan role = admin dan email yang benar.
-- Bila 0 baris, berarti email belum terdaftar di Authentication -> Users.
select u.email, p.role, p.full_name
from auth.users u
left join public.profiles p on p.id = u.id
where lower(u.email) = lower('email-admin@contoh.com');
