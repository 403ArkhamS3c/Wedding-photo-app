-- =============================================================================
-- Migrasi "Embedding Wajah Foto" (mode lokal)
-- -----------------------------------------------------------------------------
-- Jalankan SATU KALI di Supabase Dashboard → SQL Editor → Run.
--
-- Isi migrasi:
--   1. MEMULIHKAN guest_faces + fungsi match_face() (bila tabel/fungsi itu
--      terhapus oleh migrasi-tanpa-ai.sql). Diperlukan agar foto yang
--      diunggah SETELAH seorang tamu mendaftar tetap bisa cocok otomatis.
--   2. Tabel photo_face_embeddings — embedding ArcFace 512 dimensi setiap
--      wajah pada foto acara. Disimpan TERPISAH dari photo_faces karena
--      photo_faces dapat dibaca publik (anon/authenticated) untuk thumbnail;
--      vektor biometrik hanya boleh diakses service_role (backend).
--   3. Index HNSW cosine + fungsi match_photo_faces(query_embedding, event_id,
--      threshold): mencocokkan satu embedding tamu ke seluruh wajah foto
--      pada event yang sama (dipakai saat tamu mendaftar).
--
-- Alur pencocokan menjadi dua arah:
--   - tamu mendaftar   → match_photo_faces() → photo_matches
--   - fotografer unggah → match_face()       → photo_matches
-- Keduanya idempoten (unique photo_id + guest_id).
--
-- Catatan: aman dijalankan kapan pun; tanpa face-service (Vercel) tabel
-- dibiarkan kosong dan alur pilih manual tamu tetap berjalan seperti biasa.
-- =============================================================================

-- 1. Ekstensi pgvector --------------------------------------------------------
create extension if not exists vector with schema extensions;

-- 2. Pulihkan guest_faces + match_face (idempoten) ---------------------------
create table if not exists public.guest_faces (
    id             uuid primary key default gen_random_uuid(),
    guest_id       uuid not null references public.guests (id) on delete cascade,
    selfie_path    text not null,
    embedding      vector(512) not null,
    quality_status text default 'approved'
);

create index if not exists guest_faces_embedding_idx
    on public.guest_faces using hnsw (embedding vector_cosine_ops);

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

alter table public.guest_faces enable row level security;
grant select, insert, update, delete on public.guest_faces to service_role;
grant execute on function public.match_face(vector, uuid, double precision)
    to service_role;

-- 3. Embedding wajah pada foto acara -----------------------------------------
--    face_index = urutan wajah pada foto (0, 1, ...) untuk satu photo_id.
--    box        = koordinat kotak wajah pada gambar asli (x, y, w, h).
--    model      = nama model pembuat embedding (ArcFace, 512 dimensi).
create table if not exists public.photo_face_embeddings (
    id         uuid primary key default gen_random_uuid(),
    photo_id   uuid not null references public.photos (id) on delete cascade,
    face_index integer not null default 0,
    box        jsonb,
    embedding  vector(512) not null,
    model      text not null default 'ArcFace',
    created_at timestamptz not null default now(),
    unique (photo_id, face_index)
);

create index if not exists photo_face_embeddings_photo_id_idx
    on public.photo_face_embeddings (photo_id);

create index if not exists photo_face_embeddings_embedding_idx
    on public.photo_face_embeddings using hnsw (embedding vector_cosine_ops);

-- 4. Fungsi pencocokan tamu → wajah foto se-acara ----------------------------
create or replace function public.match_photo_faces (
    query_embedding   vector,
    match_event_id    uuid,
    match_threshold   double precision
)
returns table (photo_id uuid, face_id uuid, similarity double precision)
language sql stable
as $$
    select pfe.photo_id,
           pfe.id as face_id,
           1 - (pfe.embedding <=> query_embedding) as similarity
    from public.photo_face_embeddings pfe
    join public.photos p on p.id = pfe.photo_id
    where p.event_id = match_event_id
      and 1 - (pfe.embedding <=> query_embedding) >= match_threshold
    order by similarity desc;
$$;

-- 5. RLS: embedding hanya untuk backend (service_role) ----------------------
alter table public.photo_face_embeddings enable row level security;
-- Sengaja tanpa policy publik; anon/authenticated tidak mendapat grant.
grant select, insert, update, delete on public.photo_face_embeddings
    to service_role;
grant execute on function public.match_photo_faces(vector, uuid, double precision)
    to service_role;

-- Muat ulang cache skema PostgREST agar tabel/fungsi baru langsung dikenali.
notify pgrst, 'reload schema';
