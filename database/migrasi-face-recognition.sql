-- =============================================================================
-- Migrasi "Face Recognition + Vector Similarity" (mode lokal)
-- Desember 2026
-- -----------------------------------------------------------------------------
-- Jalankan SATU KALI di Supabase Dashboard → SQL Editor → Run.
--
-- Setelah database/migrasi-tanpa-ai.sql dijalankan (tabel vektor lama dihapus),
-- migrasi ini MEMULIHKAN jalur pencocokan berbasis vektor untuk mode lokal:
--   1. ekstensi pgvector (untuk kolom embedding & pencarian cosine);
--   2. tabel guest_faces — satu embedding ArcFace 512 dimensi per tamu
--      (diisi oleh face-service lewat POST /encode saat registrasi);
--   3. index HNSW untuk pencarian vektor yang cepat;
--   4. fungsi match_face(embedding, event_id, threshold) — cosine similarity
--      antara wajah tamu dan wajah pada satu foto acara (dipanggil backend
--      via supabase.rpc);
--   5. RLS: hanya backend (service_role) yang bisa membaca/menulis —
--      frontend tidak pernah melihat vektor wajah.
--
-- Catatan: face-service (Python + DeepFace) hanya berjalan di mesin lokal;
-- di Vercel FACE_SERVICE_URL tidak di-set, jadi pencocokan otomatis dilewati
-- dan tamu tetap memilih foto secara manual. Migrasi ini aman dijalankan
-- kapan pun — tanpa face-service pun tidak ada yang berubah di produksi.
-- =============================================================================

-- 1. Ekstensi pgvector (bila belum ada) --------------------------------------
create extension if not exists vector with schema extensions;

-- 2. Tabel embedding wajah tamu (ArcFace 512 dimensi) ------------------------
--    [dipulihkan dari skema asli; kolom embedding memakai tipe vector(512)]
create table if not exists public.guest_faces (
    id             uuid primary key default gen_random_uuid(),
    guest_id       uuid not null references public.guests (id) on delete cascade,
    selfie_path    text not null,
    embedding      vector(512) not null,
    quality_status text default 'approved'
);

-- 3. Index HNSW — pencarian kemiripan vektor (cosine) ------------------------
create index if not exists guest_faces_embedding_idx
    on public.guest_faces using hnsw (embedding vector_cosine_ops);

-- 4. Fungsi pencocokan (dipanggil backend via supabase.rpc) ------------------
--    Mengembalikan tamu se-acara yang wajahnya mirip dengan wajah pada foto,
--    dengan similarity >= threshold (cosine: 1 - jarak cosine).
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

-- 5. RLS: aktif tanpa policy sama sekali -> hanya service_role (backend)
--    yang bisa membaca/menulis; pembacaan embedding hanya lewat match_face
--    yang dijalankan backend. (Sama dengan perilaku skema asli.)
alter table public.guest_faces enable row level security;

-- 6. Hak akses: tabel baru dibuat setelah grant "on all tables" yang lama
--    berjalan, jadi grant-nya dibuat eksplisit untuk service_role.
grant select, insert, update, delete on public.guest_faces to service_role;
grant execute on function public.match_face(vector, uuid, double precision)
    to service_role;
