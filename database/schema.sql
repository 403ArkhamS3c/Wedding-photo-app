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
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Ekstensi
-- -----------------------------------------------------------------------------
create extension if not exists vector with schema extensions;
-- Kolom embedding memakai tipe public.vector(512) (ArcFace 512 dimensi).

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

-- 1.5 Embedding wajah tamu (hasil ekstraksi face-service)
--     dimensi vektor mengikuti model: ArcFace 512, dlib 128
create table public.guest_faces (
    id             uuid primary key default gen_random_uuid(),
    guest_id       uuid not null references public.guests (id) on delete cascade,
    selfie_path    text not null,
    embedding      vector(512) not null,
    quality_status text default 'approved'
);

-- 1.6 Foto acara yang diunggah fotografer
create table public.photos (
    id          uuid primary key default gen_random_uuid(),
    event_id    uuid not null references public.events (id) on delete cascade,
    uploaded_by uuid references public.profiles (id),
    photo_path  text not null,
    processed   boolean default false,
    created_at  timestamptz default now()
);

-- 1.7 Hasil pencocokan wajah tamu <-> foto
create table public.photo_matches (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    guest_id   uuid not null references public.guests (id) on delete cascade,
    similarity double precision not null,        -- doc: float (== double precision)
    unique (photo_id, guest_id)
);
-- [terverifikasi] unique (photo_id, guest_id) -> 409 saat duplikat.

-- -----------------------------------------------------------------------------
-- 2. Index
-- -----------------------------------------------------------------------------
create index if not exists guest_faces_embedding_idx
    on public.guest_faces using hnsw (embedding vector_cosine_ops);
-- (nama index direkonstruksi; DDL asli memakai `create index on ...` tanpa nama)

-- -----------------------------------------------------------------------------
-- 3. Fungsi pencocokan wajah (dipanggil backend via supabase.rpc)
-- -----------------------------------------------------------------------------
-- [REKONSTRUKSI] nama & tipe parameter terverifikasi lewat PostgREST:
--   - query_embedding  -> vector      (bukan vector(512): input 100/513 dimensi
--                                      diterima, error hanya muncul di operator
--                                      <=> saat membandingkan ke kolom 512)
--   - match_event_id   -> uuid        (error 22P02 utk input non-uuid)
--   - match_threshold  -> double precision (error 22P02 utk input non-numerik)
--   - mengembalikan kolom guest_id dan similarity (200 OK dgn isi JSON)
--   Isi badan fungsi diambil dari query pada dokumentasi skripsi (hal. 18).
create or replace function public.match_face (
    query_embedding   vector,
    match_event_id    uuid,
    match_threshold   double precision
)
returns table (guest_id uuid, similarity double precision)
language sql stable
as $$
    select g.id as guest_id,
           1 - (gf.embedding <=> query_embedding) as similarity
    from public.guest_faces gf
    join public.guests g on g.id = gf.guest_id
    where g.event_id = match_event_id
      and 1 - (gf.embedding <=> query_embedding) >= match_threshold
    order by similarity desc;
$$;

-- -----------------------------------------------------------------------------
-- 4. Row Level Security
-- -----------------------------------------------------------------------------
-- LEGENDA (hasil probe terhadap API, 2 Des 2026):
--   anon       = tanpa login (kunci anon, tanpa JWT)
--   pemilik    = dummy.pemilik@example.com   (pemilik_acara)
--   fotografer = dummy.fotografer@example.com
--   admin      = user role admin (dibuat sementara saat probe)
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
--   guest_faces         | tidak ada (hanya service)    | tidak ada | tidak ada | tidak ada
--
--   Fakta tambahan yang terukur:
--     * Tidak ada SATU PUN policy UPDATE di seluruh tabel (semua UPDATE mengenai
--       0 baris untuk semua peran). Backend memakai service_role untuk update
--       (mis. photos.processed = true).
--     * Tidak ada policy INSERT untuk events/guests/photos/photo_matches —
--       pembuatan data lewat backend Node (service_role).
--     * admin TIDAK punya hak baca khusus atas events (0 baris), berbeda dari
--       uraian dokumen ("admin hanya baca").
--     * DELETE pada guests berlaku untuk anon — dipakai fitur "Hapus Data
--       Wajah" di halaman galeri tamu. [trade-off keamanan]

alter table public.profiles           enable row level security;
alter table public.events             enable row level security;
alter table public.event_photographers enable row level security;
alter table public.guests             enable row level security;
alter table public.guest_faces        enable row level security;
alter table public.photos             enable row level security;
alter table public.photo_matches      enable row level security;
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
-- (tanpa policy insert/update/delete; pencocokan via rpc match_face + backend)

-- --- guest_faces ------------------------------------------------------------
-- RLS aktif tetapi TIDAK ada policy sama sekali -> hanya service_role yang
-- bisa membaca/menulis (terukur: anon/pemilik/fotografer/admin = 0 baris).
-- (pembacaan embedding hanya lewat fungsi match_face yang dijalankan backend)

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
     public.guests, public.photos, public.photo_matches
     to anon, authenticated;
grant insert, update, delete on public.profiles to authenticated;
grant insert, delete on public.guests to authenticated;
grant insert on public.event_photographers to authenticated;
grant all on all tables in schema public to service_role;
grant execute on function public.match_face(vector, uuid, double precision)
     to anon, authenticated, service_role;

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
