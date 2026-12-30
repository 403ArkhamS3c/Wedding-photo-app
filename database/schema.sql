-- =============================================================================
-- Skema database aplikasi "Pencocokan Foto Tamu Pernikahan"
-- Project Supabase: ookrqptgvhfzrralddsm
-- Diekspor: 2 Desember 2026
-- -----------------------------------------------------------------------------
-- CATATAN PENTING:
--   File ini disusun ulang (rekonstruksi) karena kredensial database langsung
--   (password / access token) tidak tersedia, sehingga pg_dump tidak bisa
--   dijalankan. Sumbernya:
--     1. DDL asli  -> Dokumentasi Skripsi "Aplikasi Pencocokan Foto Tamu
--                     Pernikahan (Face Recognition)", bagian 2.5 (hal. 17-18).
--     2. Verifikasi -> OpenAPI PostgREST (jenis kolom, default, PK/FK) +
--                      probe langsung ke API (constraint, fungsi, RLS).
--   Bagian yang BERBEDA dari kondisi nyata ditandai [REKONSTRUKSI].
--   Bagian RLS tidak bisa dibaca dari pg_policies (tidak diekspos PostgREST),
--   jadi ditulis berdasarkan perilaku yang terukur — lihat legenda di bawah.
--   UPDATE Desember 2026 (aplikasi tanpa AI):
--     * tabel guest_faces + fungsi match_face DIHAPUS oleh
--       database/migrasi-tanpa-ai.sql — tidak ada lagi penyimpanan vektor/
--       biometrik; pencocokan digantikan pilihan manual tamu di galeri.
--     * tabel BARU photo_faces menyimpan thumbnail crop wajah (lihat 1.8).
--   UPDATE Desember 2026 (embedding foto, mode lokal):
--     * database/migrasi-embedding-foto.sql MEMULIHKAN guest_faces +
--       match_face() dan menambah photo_face_embeddings + match_photo_faces()
--       (lihat 1.9 dan bagian 3). Tabel embedding hanya untuk service_role.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Ekstensi
-- -----------------------------------------------------------------------------
-- create extension vector; -- dulu dipakai kolom embedding wajah (guest_faces);
--   sudah tidak dipakai sejak migrasi tanpa AI (ekstensi boleh dibiarkan
--   terpasang atau dihapus dari dashboard).

-- -----------------------------------------------------------------------------
-- 1. Tabel
-- -----------------------------------------------------------------------------

-- 1.1 Profil pengguna (satu baris per akun auth.users)
--     DDL: id = FK langsung ke auth.users(id) [terverifikasi: insert id acak
--     ditolak dengan 23503 "not present in table users"].
create table public.profiles (
    id         uuid primary key references auth.users (id) on delete cascade,
    role       text not null check (role in ('admin', 'fotografer', 'pemilik_acara')),
    full_name  text
);
-- [terverifikasi] check constraint role aktif: insert 'bogus_role' -> 23514.
-- [terverifikasi] full_name boleh null.

-- 1.2 Acara / pernikahan
create table public.events (
    id                uuid primary key default gen_random_uuid(),
    owner_id          uuid not null references public.profiles (id),
    name              text not null,
    event_date        date,
    guest_code        text unique not null,
    photographer_code text unique not null,
    created_at        timestamptz default now()
);
-- [terverifikasi] events_guest_code_key      -> unique
-- [terverifikasi] events_photographer_code_key -> unique
-- [terverifikasi] tanpa trigger: insert tanpa kode langsung 23502 (not null).

-- 1.3 Relasi many-to-many fotografer <-> acara
create table public.event_photographers (
    id              uuid primary key default gen_random_uuid(),
    event_id        uuid not null references public.events (id) on delete cascade,
    photographer_id uuid not null references public.profiles (id),
    unique (event_id, photographer_id)
);
-- [terverifikasi] unique (event_id, photographer_id) -> 409 saat duplikat.

-- 1.4 Tamu yang mendaftar di sebuah acara
create table public.guests (
    id           uuid primary key default gen_random_uuid(),
    event_id     uuid not null references public.events (id) on delete cascade,
    name         text,
    access_token text unique not null,          -- dipakai sebagai token galeri
    consent_at   timestamptz not null,
    created_at   timestamptz default now()
);
-- [terverifikasi] guests_access_token_key -> unique.
-- [terverifikasi] tanpa trigger: access_token wajib diisi aplikasi.

-- 1.5 (DIPULIHKAN) Embedding wajah tamu — guest_faces + index HNSW +
--     fungsi match_face() dipulihkan oleh database/migrasi-embedding-foto.sql
--     untuk pencocokan otomatis mode lokal (lihat file migrasi untuk DDL).

-- 1.6 Foto acara yang diunggah fotografer
--     processed = true setelah thumbnail (crop wajah/foto utuh) dibuat
create table public.photos (
    id          uuid primary key default gen_random_uuid(),
    event_id    uuid not null references public.events (id) on delete cascade,
    uploaded_by uuid references public.profiles (id),
    photo_path  text not null,
    processed   boolean default false,
    created_at  timestamptz default now()
);

-- 1.7 Pilihan foto oleh tamu (diisi lewat POST /api/gallery/claim — tanpa AI)
create table public.photo_matches (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    guest_id   uuid not null references public.guests (id) on delete cascade,
    similarity double precision not null,        -- pilihan manual: selalu 1
    unique (photo_id, guest_id)
);
-- [terverifikasi] unique (photo_id, guest_id) -> 409 saat duplikat.

-- 1.8 Thumbnail hasil deteksi wajah klasik (Haar cascade) saat unggah foto
--     kind 'face' = crop wajah, 'photo' = foto utuh (tanpa wajah terdeteksi)
create table public.photo_faces (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    image_path text not null,                    -- path di bucket event-photos
    kind       text not null default 'face' check (kind in ('face', 'photo'))
);

-- 1.9 Embedding wajah pada foto acara (mode lokal, dibuat oleh
--     database/migrasi-embedding-foto.sql) — TERPISAH dari photo_faces
--     karena tabel itu dapat dibaca publik. Hanya service_role yang boleh
--     membaca/menulis. Satu baris per wajah per foto.
create table public.photo_face_embeddings (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    face_index integer not null default 0,
    box        jsonb,
    embedding  vector(512) not null,
    model      text not null default 'ArcFace',
    created_at timestamptz not null default now(),
    unique (photo_id, face_index)
);
-- index: photo_face_embeddings_photo_id_idx, HNSW
--        photo_face_embeddings_embedding_idx (vector_cosine_ops)

-- -----------------------------------------------------------------------------
-- 2. Index
-- -----------------------------------------------------------------------------
create index if not exists photo_faces_photo_id_idx
    on public.photo_faces (photo_id);

-- -----------------------------------------------------------------------------
-- 3. Fungsi pencocokan
-- -----------------------------------------------------------------------------
-- (dipulihkan/dibuat oleh database/migrasi-embedding-foto.sql)
--   match_face(query_embedding, match_event_id, match_threshold)
--     → guest_id, similarity (embedding foto vs seluruh tamu se-acara)
--   match_photo_faces(query_embedding, match_event_id, match_threshold)
--     → photo_id, face_id, similarity (embedding tamu vs wajah foto se-acara)
-- Keduanya cosine similarity pgvector (1 - jarak cosine), hanya service_role.

-- -----------------------------------------------------------------------------
-- 4. Row Level Security
-- -----------------------------------------------------------------------------
-- LEGENDA (hasil probe terhadap API, 2 Des 2026):
--   anon       = tanpa login (kunci anon, tanpa JWT)
--   pemilik    = dummy.pemilik@example.com   (pemilik_acara)
--   fotografer = dummy.fotografer@example.com
--   admin      = user dengan profiles.role = 'admin' (panel /admin memakai
--                backend service_role yang memverifikasi peran ini)
--   service    = service_role (melewati RLS)
--
--   Tabel               | SELECT                        | INSERT | UPDATE | DELETE
--   --------------------|-------------------------------|--------|--------|--------
--   profiles            | baris sendiri (auth.uid())    | id sendiri | tidak ada | tidak ada
--   events              | pemilik: miliknya;            | tidak ada (semua peran ditolak)
--                       | fotografer: yg sudah dijoin;  |        |        |
--                       | anon/admin: 0 baris           |        |        |
--   event_photographers | photographer_id = auth.uid() | photographer_id = auth.uid() | tidak ada | tidak ada
--   guests              | semua (anon 1 baris)         | tidak ada | tidak ada | semua (anon bisa)
--   photos              | semua (anon 33 baris)        | tidak ada | tidak ada | tidak ada
--   photo_matches       | semua (anon 15 baris)        | tidak ada | tidak ada | tidak ada
--   photo_faces         | semua (anon)                 | tidak ada | tidak ada | tidak ada
--
--   Fakta tambahan yang terukur:
--     * Tidak ada SATU PUN policy UPDATE di seluruh tabel (semua UPDATE mengenai
--       0 baris untuk semua peran). Backend memakai service_role untuk update
--       (mis. photos.processed = true).
--     * Tidak ada policy INSERT untuk events/guests/photos/photo_matches/
--       photo_faces — pembuatan data lewat backend Node (service_role),
--       termasuk pilihan foto tamu (POST /api/gallery/claim).
--     * Admin tidak punya policy RLS khusus: akses langsung klien dengan JWT
--       admin tetap melihat 0 baris events. Panel admin membaca/menghapus data
--       lewat backend service_role yang memverifikasi profiles.role = 'admin'
--       (requireAdmin), jadi tidak perlu policy/grant admin baru di database.
--     * DELETE pada guests berlaku untuk anon — dipakai fitur "Hapus Data Saya"
--       di halaman galeri tamu. [trade-off keamanan]

alter table public.profiles           enable row level security;
alter table public.events             enable row level security;
alter table public.event_photographers enable row level security;
alter table public.guests             enable row level security;
alter table public.photos             enable row level security;
alter table public.photo_matches      enable row level security;
alter table public.photo_faces        enable row level security;
-- photo_face_embeddings: RLS aktif tanpa policy publik (hanya service_role) —
-- dibuat oleh database/migrasi-embedding-foto.sql.
-- service_role tetap melewati RLS (tidak memakai FORCE).

-- --- profiles ---------------------------------------------------------------
create policy "profiles_select_own"
    on public.profiles for select
    using (id = auth.uid());

create policy "profiles_insert_own"
    on public.profiles for insert
    with check (id = auth.uid());
-- (tanpa policy update/delete -> profil tidak bisa diubah lewat API klien;
--  Login.jsx hanya INSERT saat registrasi)

-- --- events -----------------------------------------------------------------
create policy "events_select_owner_or_photographer"
    on public.events for select
    using (
        owner_id = auth.uid()
        or exists (
            select 1 from public.event_photographers ep
            where ep.event_id = events.id
              and ep.photographer_id = auth.uid()
        )
    );
-- (tanpa policy insert/update/delete; pembuatan acara via POST /api/events)

-- --- event_photographers ----------------------------------------------------
create policy "event_photographers_select_own"
    on public.event_photographers for select
    using (photographer_id = auth.uid());

create policy "event_photographers_insert_own"
    on public.event_photographers for insert
    with check (photographer_id = auth.uid());
-- (tanpa policy update/delete)

-- --- guests -----------------------------------------------------------------
create policy "guests_select_all"
    on public.guests for select
    using (true);

create policy "guests_delete_all"
    on public.guests for delete
    using (true);
-- (tanpa policy insert/update; registrasi tamu lewat POST /api/guests/register)

-- --- photos -----------------------------------------------------------------
create policy "photos_select_all"
    on public.photos for select
    using (true);
-- (tanpa policy insert/update/delete; unggah foto via POST /api/photos/upload)

-- --- photo_matches ----------------------------------------------------------
create policy "photo_matches_select_all"
    on public.photo_matches for select
    using (true);
-- (tanpa policy insert/update/delete; pemilihan foto tamu lewat backend
--  POST /api/gallery/claim — service_role)

-- --- photo_faces ------------------------------------------------------------
create policy "photo_faces_select_all"
    on public.photo_faces for select
    using (true);
-- (tanpa policy insert/update/delete; thumbnail dibuat backend saat unggah
--  foto — service_role. RLS aktif jadi hanya service yang bisa menulis.)

-- -----------------------------------------------------------------------------
-- 5. Hak akses peran (default Supabase; hasil probe 2 Des 2026)
-- -----------------------------------------------------------------------------
-- [terukur] Supabase memberi anon & authenticated HAK penuh (select/insert/
--   update/delete) pada tabel-tabel di schema public; pembatasan sebenarnya
--   terjadi di RLS, bukan di GRANT. contoh: INSERT ke profiles sebagai anon
--   ditolak dengan pesan RLS ("new row violates row-level security policy"),
--   bukan "permission denied".
-- [terukur] Pesan "Permission denied for table profiles" berarti GRANT insert
--   ke peran pemanggil MEMANG TIDAK ADA (biasanya project Supabase baru yang
--   dibuat di luar jalur default, atau klien INSERT tanpa sesi/ JWT aneh).
--   Aplikasi tidak lagi bergantung pada hal itu:
--     * Login.jsx tidak lagi INSERT saat signUp tanpa sesi; peran & nama
--       disimpan di user_metadata, lalu baris profil dibuat pada login pertama.
--     * Jika INSERT dari klien ditolak, frontend jatuh ke
--       POST /api/profiles/ensure pada backend Node (service_role),
--       yang melewati RLS maupun GRANT.
grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.events, public.event_photographers,
     public.guests, public.photos, public.photo_matches, public.photo_faces
     to anon, authenticated;
grant insert, update, delete on public.profiles to authenticated;
grant insert, delete on public.guests to authenticated;
grant insert on public.event_photographers to authenticated;
grant all on all tables in schema public to service_role;

-- -----------------------------------------------------------------------------
-- 6. Bucket Storage
-- -----------------------------------------------------------------------------
-- event-photos : PUBLIC  (frontend memakai getPublicUrl() untuk menampilkan
--                         foto di dashboard pemilik & galeri tamu)
-- guest-selfies: PRIVATE (hanya ditulis backend, tidak pernah dibaca frontend)
-- [terverifikasi] sebelum 2 Des 2026 keduanya private -> semua foto gagal
--                 dimuat (getPublicUrl menghasilkan 404 "Bucket not found").
insert into storage.buckets (id, name, public)
values ('event-photos', 'event-photos', true),
       ('guest-selfies', 'guest-selfies', false)
on conflict (id) do update set public = excluded.public;

-- Catatan: file fisik disimpan pada prefix `tes/...` di bucket event-photos.
