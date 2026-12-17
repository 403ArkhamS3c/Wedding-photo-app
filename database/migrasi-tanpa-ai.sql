-- =============================================================================
-- Migrasi "Tanpa AI" — Aplikasi Pencocokan Foto Tamu Pernikahan
-- Desember 2026
-- -----------------------------------------------------------------------------
-- Jalankan SATU KALI di Supabase Dashboard → SQL Editor → Run.
--
-- Latar belakang: pencocokan tidak lagi memakai AI/DeepFace (face-service
-- sudah dihapus dari repo). Tamu kini MEMILIH foto sendiri di galerinya, dan
-- fotografer mengunggah foto dengan deteksi wajah klasik (Haar cascade di
-- browser). Migrasi ini:
--   1. menghapus data & tabel vektor wajah (guest_faces + fungsi match_face)
--      — juga menghapus template biometrik yang tersimpan;
--   2. membuat tabel photo_faces (thumbnail crop wajah / foto utuh);
--   3. menandai semua foto lama sebagai sudah diproses.
-- =============================================================================

-- 1. Hapus fungsi & tabel embedding wajah (tidak dipakai lagi) ---------------
drop function if exists public.match_face (vector, uuid, double precision);
drop table if exists public.guest_faces;

-- 2. Tabel thumbnail per foto ------------------------------------------------
--     kind = 'face' : thumbnail crop wajah (hasil deteksi Haar di browser)
--     kind = 'photo': thumbnail foto utuh (foto tanpa wajah terdeteksi)
--     image_path    : path file di bucket event-photos (URL publik)
create table if not exists public.photo_faces (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    image_path text not null,
    kind       text not null default 'face' check (kind in ('face', 'photo'))
);

create index if not exists photo_faces_photo_id_idx
    on public.photo_faces (photo_id);

-- 3. RLS: frontend (anon) hanya membaca; penulisan lewat backend (service_role)
alter table public.photo_faces enable row level security;

create policy "photo_faces_select_all"
    on public.photo_faces for select
    using (true);

grant usage on schema public to anon, authenticated, service_role;
grant select on public.photo_faces to anon, authenticated;
grant all on all tables in schema public to service_role;

-- 4. Foto lama ditandai selesai (sebelumnya bisa tertunda 'belum diproses'
--    karena face-service tidak berjalan)
update public.photos set processed = true where processed = false;
