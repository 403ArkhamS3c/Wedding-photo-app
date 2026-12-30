# Penerapan Metode Face Recognition dan Vector Similarity Search untuk Pencocokan Otomatis Foto Tamu Undangan Pernikahan Berbasis Web

Aplikasi web untuk mengumpulkan foto-foto tamu pernikahan di satu galeri
pribadi. Fotografer mengunggah foto acara, lalu setiap tamu **memilih foto
yang memuat wajahnya sendiri** lewat tautan bertoken — tanpa perlu akun.

Pencocokan wajah memakai **DeepFace (ArcFace)** dan **cosine similarity
di pgvector**, dijalankan oleh **face-service** (folder `face-service`,
Python + FastAPI) di mesin lokal. Versi daring di Vercel berjalan tanpa
face-service, sehingga tamu memilih foto secara manual — keduanya selalu
tersedia sebagai jalur utama dan cadangan. Lihat
[Cara Kerja Pencocokan](#cara-kerja-pencocokan).

## Fitur

**Landing Page** (`/`)
- Halaman pengenalan nikahKu: hero split, tiga fitur, tiga langkah, CTA, footer
- Tombol "Masuk sebagai Fotografer" → `/login?role=fotografer`; "Temukan Foto Saya"
  → memasukkan kode tamu langsung menuju halaman registrasi; tautan pemilik acara
  di footer → `/login`
- Responsive (hamburger di layar kecil), animasi fade-in ringan, font Plus
  Jakarta Sans; logo & palet warna khas nikahKu
- Foto hero memakai `/hero-nikahku.jpg` (potret 4:5, di-crop `object-cover`
  ke panel lanskap; bila file hilang otomatis kembali ke panel hijau + ikon)

**Palet warna & branding**
- Semua halaman aplikasi (login, dashboard, registrasi tamu, galeri, lupa/reset
  password) memakai token warna yang sama dengan landing page di
  `frontend/src/index.css`: `#263C34` (teks/tombol utama), `#526D5C` (hover/sukses),
  `#F8F9F8` (latar), `#E9EEEA` (garis/latar lembut), `#C6A77B` (aksen emas),
  `#69766E` (teks sekunder), `#A14A4A` (error/aksi destruktif)
- Header semua halaman memakai komponen `Brand` dengan logo
  `/logo-nikahku.jpeg` dan nama `nikahKu` sebagai default; di kartu
  login/daftar (`/login`), judul `nikahKu` tampil tanpa logo kecil dan logo
  nikahKu ukuran besar menggantikan ikon profil di atas heading

**Pemilik Acara** (`/pemilik`)
- Membuat acara, mendapatkan **kode tamu** & **kode fotografer**
- Melihat statistik: jumlah tamu, jumlah foto, foto yang sudah diproses
- Melihat daftar foto hasil unggahan fotografer
- **Menghapus satu foto** (ikon tempat sampah + konfirmasi) — file di Storage
  (foto utuh + thumbnail), baris `photos`, maupun data pencocokan/embedding
  fotonya ikut terhapus permanen; hanya pemilik acara yang boleh

**Fotografer** (`/fotografer`)
- Bergabung ke acara memakai kode fotografer
- Mengunggah hingga 50 foto sekaligus — deteksi kotak wajah jalan di browser
  lewat **Web Worker** (antarmuka tetap responsif saat unggah),
  backend membuat thumbnail crop-nya

**Admin** (`/admin`)
- Ringkasan statistik: acara, pengguna per peran, tamu, foto, foto diproses,
  hasil cocok, embedding foto
- Kelola **acara**: cari, lihat kode & jumlah isi, hapus acara siapa pun
  (Storage + data turunan ikut terhapus)
- Kelola **pengguna**: cari, ubah peran (`pemilik_acara` / `fotografer` /
  `admin`); admin tidak bisa menurunkan perannya sendiri; tidak ada hapus pengguna
- Membuka `/admin` tanpa sesi diarahkan ke `/login?next=/admin` yang tampil
  sebagai **Masuk Admin** (tanpa pilihan peran Pemilik/Fotografer dan tanpa
  login Google). Akun non-admin ditolak dan sesinya dibersihkan; admin masuk
  ke `/admin`. Admin yang sudah login dan membuka `/pemilik`/`/fotografer`
  dialihkan kembali ke `/admin`.
- Akun admin tidak bisa didaftarkan dari halaman login. Admin pertama dijadikan
  manual sekali lewat SQL Editor Supabase memakai
  [`database/admin-setup.sql`](database/admin-setup.sql) — ganti email contoh
  dengan email akun yang sudah terdaftar, lalu jalankan:
  ```sql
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
  ```
  Query verifikasinya ada di file tersebut. Setelah itu logout lalu login ulang;
  admin bisa menaikkan pengguna lain lewat panel `/admin`.

**Tamu** (tanpa akun)
- Registrasi di `/tamu/:kodeTamu` — halaman hanya menampilkan **nama acara**
  (endpoint `GET /api/guests/event-preview`); **tidak ada foto acara yang
  ditampilkan sebelum wajah tamu lolos pencocokan**:
  - fotografer **sudah** mengunggah foto → **selfie wajib** (identitas &
    pencocokan tetap tersedia);
  - fotografer **belum** mengunggah foto → **selfie jadi opsional** dan tamu
    **wajib mengunggah minimal satu foto** — selfie pun dihitung dan
    dijadikan foto acara pertama
  - setelah daftar dan wajah cocok → foto yang cocok tampil sebagai opsi
    yang bisa dipilih/dibatalkan (tersimpan ke galeri lewat
    `/api/gallery/claim`) di layar "Pendaftaran Berhasil"; bila tidak
    cocok/belum terkonfirmasi, opsi tidak muncul sama sekali
- **Foto tamu masuk galeri acara tanpa pernah menimpa foto yang sudah ada**:
  nama berkas selalu unik (`guest_<waktu>_<acak>_…`), backend tidak pernah
  memanggil hapus/overwrite, dan `uploaded_by = NULL` menandai foto milik
  tamu — foto fotografer & foto tamu hidup berdampingan
- Isi nama, ambil selfie lewat **kamera langsung (live cam)** atau unggah
  berkas, setuju penyimpanan foto, lalu foto pilihan tampil di galeri
- Galeri pribadi di `/gallery?token=...` — grid crop wajah dari seluruh foto
  acara; **klik wajah Anda** untuk menambahkan foto ke galeri (bisa juga
  membatalkan pilihan)
- Pada mode lokal, foto yang wajahnya cocok **masuk otomatis** ke galeri
  (hasil cosine similarity) — pilihan manual tetap tersedia kapan saja
- Bisa **menghapus data dirinya** sendiri (baris tamu + semua pilihannya)

**Lainnya**
- Login / registrasi akun pemilik & fotografer (`/`), termasuk **masuk/daftar via Google**
- **Sesi & peran dijaga di rute**: belum login → halaman masuk; pindah peran
  (Fotografer ↔ Pemilik) langsung diarahkan ke dashboard yang sesuai **disertai
  pesan penjelasan** (satu browser hanya menyimpan satu sesi Supabase), identitas
  diambil dari sesi Supabase yang hidup (bukan cache lokal)
- **Penyegaran data otomatis**: galeri tamu & dashboard pemilik memperbarui
  diri saat tab aktif kembali dan tiap 30 detik, sehingga foto unggahan
  fotografer langsung tampil tanpa memuat ulang halaman
- **Slot branding** logo + nama aplikasi di header semua halaman — default
  `/logo-nikahku.jpeg` + `nikahKu`, bisa ditimpa lewat `VITE_APP_NAME` /
  `VITE_APP_LOGO` (lihat `frontend/.env.example`); bila file logo tidak
  ditemukan, nama aplikasi tetap tampil
- **Kontrol UI murni HTML + CSS** (tombol, input, checkbox, toast) tanpa skrip
  pihak ketiga maupun animasi dekoratif — tidak ada beban jalan di latar
  belakang saat diklik atau diketik
- Konfirmasi sebelum **keluar** (logout) di kedua dashboard
- Pemilik dapat **menghapus acara** beserta seluruh datanya (dengan konfirmasi)
- **QR undangan tamu** — menampilkan & mengunduh PNG QR ke halaman registrasi
- **Lupa password lengkap** sesuai Dokumen v1.1: `/lupa-password` (W-07, FR-32–35, 40) dan `/reset-password` (W-08, FR-36–39)

## Arsitektur

```
Browser fotografer (React + Vite :5173)
   │  1. kompresi foto (maks. 1920 px)
   │  2. deteksi kotak wajah: OpenCV.js Haar cascade
   │     — dijalankan di Web Worker agar halaman tidak pernah membeku
   │  3. upload foto + koordinat wajah (JSON)
   ▼
Backend Node.js (Express :5000 / Vercel)
   │  simpan foto → buat thumbnail crop (sharp) → catat ke database
   │
   │  (mode lokal, bila FACE_SERVICE_URL di-set)
   ├─► Face-service Python (FastAPI + DeepFace, localhost:8000)
   │      POST /encode         → embedding ArcFace selfie tamu
   │      POST /detect-multiple→ embedding tiap wajah pada foto
   │      └─ match_face() di pgvector (cosine similarity) → photo_matches
   ▼
Supabase (Postgres + pgvector + Auth + Storage)  [RLS aktif]

Browser tamu
   ├─ query data langsung ──► Supabase (baca foto & crop wajah)
   └─ pilih/keluarkan foto ──► Backend (POST/DELETE /api/gallery/claim)
```

Supabase dipakai langsung dari frontend untuk membaca data (dengan RLS),
sedangkan upload file, pembuatan thumbnail, dan penulisan pilihan tamu lewat
backend.

**Versi produksi:** frontend dan backend sama-sama di-hosting di Vercel
(<https://wedding-photo-app-kohl.vercel.app> →
<https://wedding-photo-backend.vercel.app/api>). Seluruh fitur dasar
berfungsi di versi online; **face-service hanya dijalankan di mesin lokal**
(karena membutuhkan Python + memori yang tidak tersedia di serverless), jadi
pencocokan otomatis berlaku di mode lokal, sedangkan versi daring memakai
pemilihan manual oleh tamu. Lihat bagian [Deploy (Vercel)](#deploy-vercel).

## Tech Stack

| Komponen | Teknologi |
|---|---|
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4, Supabase JS |
| Face recognition | **DeepFace (model ArcFace, detektor RetinaFace)** lewat service **FastAPI** — dijalankan di mesin lokal (folder `face-service`) |
| Deteksi kotak wajah | OpenCV.js (Haar cascade / Viola–Jones) — dijalankan di browser, untuk thumbnail crop |
| Backend | Node.js, Express 5, Multer, Sharp (thumbnail), Supabase JS (service role) |
| Database & Auth | Supabase (PostgreSQL + **pgvector** + RLS) |
| Pencocokan | Cosine similarity via fungsi `match_face()` (pgvector `<=>`), ambang `MATCH_THRESHOLD` |
| Storage | Supabase Storage, bucket `event-photos` (publik) & `guest-selfies` (privat) |
| Docker | Docker & Docker Compose (opsional) — menjalankan ketiga layanan dalam satu perintah |

## Struktur Folder

```
wedding-photo-app/
├── frontend/          # React app (src/pages: 9 halaman)
│   ├── Dockerfile & nginx.conf # image frontend (build + nginx) untuk compose
│   ├── public/cascades/       # file Haar cascade (deteksi kotak wajah)
│   ├── public/logo-nikahku.jpeg # logo brand nikahKu (landing + header aplikasi)
│   ├── public/hero-nikahku.jpg  # foto hero landing page
│   ├── src/components/        # Brand (slot logo+nama), Field, Toast, RequireRole (guard rute), Reveal (fade-in landing)
│   ├── src/lib/auth.js        # sumber kebenaran sesi/peran (login konsisten)
│   ├── src/utils/faceDetect.js # klien deteksi wajah (worker + cadangan)
│   └── src/utils/faceDetect.worker.js # Web Worker deteksi Haar cascade
├── backend/           # Express: upload foto, registrasi tamu, pilihan foto
│   ├── server.js
│   ├── Dockerfile & .dockerignore # image backend untuk compose
│   ├── .env.example          # salin jadi .env (kunci Supabase)
│   └── buat-akun-dummy.sh    # script buat akun uji
├── face-service/      # FastAPI + DeepFace (MODE LOKAL saja)
│   ├── app.py                # POST /encode & POST /detect-multiple
│   ├── Dockerfile            # image face-service (model diunduh saat build)
│   ├── requirements.txt      # deepface, fastapi, onnxruntime, ...
│   └── .venv/                # virtualenv (di-ignore git)
├── docker-compose.yml        # mode dev: ketiga layanan + hot-reload
├── docker-compose.prod.yml   # mode siap-jalan: nginx + node + face-service (healthcheck, localhost)
├── start-docker.bat          # Windows: klik dua kali untuk build & menjalankan
├── stop-docker.bat           # Windows: klik dua kali untuk menghentikan
├── windows/nikahku.ps1       # skrip PowerShell: cek Docker/.env, start/stop/status/logs
├── WINDOWS.md                # panduan klien Windows (Docker Desktop)
├── .gitattributes            # normalisasi akhir baris (LF/CRLF) untuk Windows
├── database/
│   ├── schema.sql                   # ekspor skema Supabase (tabel, RLS, bucket)
│   ├── migrasi-tanpa-ai.sql         # migrasi 1: tabel thumbnail photo_faces
│   └── migrasi-face-recognition.sql # migrasi 2: guest_faces + match_face (WAJIB utk mode lokal)
├── note.txt           # catatan lokal (TIDAK di-push): server, akun dummy
└── README.md
```

## Cara Menjalankan

**Prasyarat:** Node.js 18+, Python 3.10+ (untuk mode lokal), akun Supabase.

### 0. Jalankan migrasi database (sekali jalan)

Buka **Supabase Dashboard → project → SQL Editor** dan **Run** file-file ini
(urutan bebas, semuanya idempoten):

1. [`database/migrasi-tanpa-ai.sql`](database/migrasi-tanpa-ai.sql) —
   membuat tabel thumbnail `photo_faces` (galeri menampilkan crop wajah).
2. [`database/migrasi-embedding-foto.sql`](database/migrasi-embedding-foto.sql) —
   memulihkan ekstensi **pgvector**, tabel `guest_faces`, index HNSW, fungsi
   `match_face()`, serta membuat tabel `photo_face_embeddings` dan fungsi
   `match_photo_faces()` untuk pencocokan otomatis dua arah (tamu ↔ foto).
   File ini juga mencakup isi `migrasi-face-recognition.sql` bila tabel
   `guest_faces` sudah terhapus lebih dulu.

> Tanpa migrasi (1) galeri memakai cadangan foto utuh; tanpa migrasi (2)
> mode lokal tetap jalan tetapi pencocokan otomatis dilewati (pilihan manual
> tetap berfungsi) — keduanya tidak pernah menggagalkan unggahan.

### 1. Konfigurasi environment

Salin nilai ke file `.env` masing-masing folder (file ini di-ignore git):

`frontend/.env` (contoh lengkap ada di `frontend/.env.example`)
```
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
VITE_API_URL=http://localhost:5000/api
# Opsional — slot branding di header (default: "nikahKu" & /logo-nikahku.jpeg)
VITE_APP_NAME=nikahKu
# VITE_APP_LOGO=/logo-nikahku.jpeg
```

`backend/.env`
```
PORT=5000
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...   # rahasia — jangan pernah di-push
FACE_SERVICE_URL=http://localhost:8000   # mode lokal; HAPUS di Vercel
MATCH_THRESHOLD=0.68                      # ambang cosine similarity
```

> **Soal deploy:** versi online memakai
> `VITE_API_URL=https://wedding-photo-backend.vercel.app/api` (backend ikut
> di-hosting), jadi fitur lewat backend berfungsi untuk semua pengguna.
> Untuk pengembangan lokal, ganti nilai itu menjadi `http://localhost:5000/api`
> dan jalankan backend di komputer sendiri — detailnya di bagian
> [Deploy (Vercel)](#deploy-vercel).

### 2. Jalankan server di tiga terminal

```bash
# Terminal 1 — face-service (DeepFace, mode lokal; opsional tapi
# diperlukan untuk pencocokan otomatis)
cd face-service
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app:app --port 8000
# cek: buka http://localhost:8000/health → {"status":"ok"}
# (model ArcFace & RetinaFace terunduh otomatis saat pertama dipakai)

# Terminal 2 — backend (:5000)
cd backend && npm install && npm run dev

# Terminal 3 — frontend (:5173)
cd frontend && npm install && npm run dev
```

Buka **http://localhost:5173**

> Tanpa Terminal 1 pun aplikasi tetap jalan penuh — hanya pencocokan
> otomatisnya yang dilewati (registrasi & unggah tidak pernah gagal karena
> face-service). `npm run face` di folder `backend` juga bisa dipakai untuk
> menjalankan face-service tanpa mengaktifkan venv manual.

### 3. Alternatif — semua layanan lewat Docker (satu perintah)

Tidak ingin membuka tiga terminal? Dengan **Docker** terpasang (Linux,
macOS, atau Windows + WSL2/Docker Desktop). Untuk klien Windows, ikuti
panduan langkah demi langkah di **[WINDOWS.md](WINDOWS.md)** — cukup klik dua
kali `start-docker.bat` (start) dan `stop-docker.bat` (stop).

```bash
# Sekali jalan — salin lalu isi file env:
cp backend/.env.example backend/.env      # kunci Supabase
cp frontend/.env.example frontend/.env    # kunci Supabase + branding

# Mode pengembangan (hot-reload, port sama: 5173 / 5000 / 8000)
docker compose up

# Atau mode siap-jalan tanpa hot-reload (frontend sudah di-build + nginx)
docker compose -f docker-compose.prod.yml up --build
```

Buka **http://localhost:5173**. Catatan:

- Port sama persis dengan cara manual, jadi seluruh langkah uji di README
  tetap berlaku; `FACE_SERVICE_URL` diatur otomatis ke `http://face-service:8000`
  di dalam jaringan container.
- Compose produksi (`docker-compose.prod.yml`) memakai nama proyek `nikahku`,
  mengikat port `5173`/`5000` hanya ke `127.0.0.1` (tidak terbuka ke LAN),
  tidak membuka port face-service ke host, serta memasang `restart:
  unless-stopped` dan healthcheck untuk ketiga layanan. Port host bisa
  diubah lewat variabel `NIKAHKU_FRONTEND_PORT` / `NIKAHKU_BACKEND_PORT`.
- Build pertama face-service **butuh internet** (model wajah diunduh saat
  build) dan memakan waktu — hasilnya sudah tertanam di image.
- Setelah `package.json` salah satu layanan berubah, jalankan ulang
  `docker compose build` (dependensi dipasang saat build, bukan saat start).
- Cara manual (tiga terminal) tetap didukung penuh untuk yang tidak memakai
  Docker.
- `.gitattributes` menjaga Dockerfile/nginx.conf/compose tetap LF saat
  di-clone di Windows; skrip `.bat`/`.ps1` memakai CRLF.

## Cara Kerja Pencocokan

Ada dua mode yang memakai tabel alur sama; penentunya ada atau tidaknya
`FACE_SERVICE_URL` di backend.

### Mode lokal — DeepFace + vector similarity (otomatis)

| Tahap | Siapa | Cara kerja |
|---|---|---|
| 1. Unggah foto | Fotografer (browser) | Foto dikompresi (maks. 1920 px, JPEG 82%) dan **dikirim satu per satu** — tiap foto yang selesai tersimpan langsung muncul di dashboard pemilik tanpa menunggu foto lain. Deteksi kotak wajah Haar cascade di Web Worker menjadi cadangan thumbnail. |
| 2. Simpan per foto | Backend | Tiap file masuk bucket `event-photos` lalu barisnya langsung dicatat di tabel `photos`; balasan sukses hanya untuk foto yang sudah tercatat. Thumbnail, embedding, dan pencocokan berjalan di latar belakang. |
| 3. Deteksi + embedding foto | Backend → face-service | `POST /detect-multiple` mengembalikan **kotak wajah + embedding 512 dimensi** tiap wajah. Thumbnail crop dibuat dari kotak itu; embedding disimpan ke `photo_face_embeddings` (hanya bisa diakses backend). |
| 4. Pencocokan arah foto → tamu | Backend → Supabase | Fungsi `match_face()` membandingkan embedding wajah foto dengan `guest_faces` se-acara memakai **cosine similarity** (`1 - jarak cosine`); nilai ≥ `MATCH_THRESHOLD` (default **0,68**) ditulis ke `photo_matches`. |
| 5. Registrasi tamu | Tamu → backend → face-service | Selfie dikirim ke `POST /encode`; DeepFace (**ArcFace**) mengekstrak embedding 512 dimensi dengan validasi kualitas (tidak buram, tidak terlalu gelap, tepat satu wajah) → vektor disimpan ke `guest_faces`, lalu `match_photo_faces()` mencocokkannya ke seluruh `photo_face_embeddings` acara dalam satu query cepat dan menulis hasilnya ke `photo_matches`. Foto lama langsung cocok tanpa diproses ulang. |
| 6. Pilih/keluarkan | Tamu (browser) | Tamu tetap bebas menambah atau mengeluarkan foto sendiri kapan saja |

Untuk melengkapi embedding foto lama (sebelum fitur ini aktif), jalankan
sekali dari folder `backend` saat face-service hidup:

```bash
node backfill-embeddings.js
# atau satu acara saja: node backfill-embeddings.js --event <event_id>
```

### Mode daring — Vercel (tanpa face-service, pemilihan manual)

`FACE_SERVICE_URL` tidak di-set di Vercel (face-service butuh Python + memori
yang tidak tersedia di serverless), jadi langkah 1, 3, dan 4 dilewati:

| Tahap | Siapa | Cara kerja |
|---|---|---|
| 1. Unggah foto | Fotografer (browser) | Sama seperti di atas — kompresi + deteksi kotak wajah Haar cascade di Web Worker |
| 2. Simpan & thumbnail | Backend (Vercel) | Foto masuk bucket `event-photos`; **sharp** memotong tiap wajah menjadi thumbnail 320 px (foto tanpa wajah → thumbnail foto utuh 480 px) dan mencatatnya ke tabel `photo_faces` |
| 3. Pilih foto | Tamu (browser) | Galeri menampilkan grid crop wajah; tamu **mengklik wajah miliknya** → backend menulis `photo_matches` (via `POST /api/gallery/claim` dengan token galeri) |
| 4. Lihat hasil | Tamu | Foto terpilih tampil di bagian atas galeri, bisa diunduh, bisa dikeluarkan lagi |

**Kenapa deteksi kotak wajahnya Haar cascade?** Metode Viola–Jones (2001)
adalah algoritma deteksi konvensional berbasis fitur Haar — ringan dan
berjalan langsung di browser, dipakai untuk menentukan lokasi wajah agar
thumbnail crop-nya tepat, sementara pengenalan wajahnya tetap diserahkan ke
DeepFace.

**Kenapa pengenalan wajahnya DeepFace (ArcFace)?** Model embedding wajah
yang sudah teruji publik — satu selfie menjadi vektor 512 dimensi, lalu
pencocokan dilakukan sebagai perhitungan **cosine similarity** murni di
pgvector (bukan model baru yang dilatih ulang; tidak ada data yang dikirim
ke layanan pihak ketiga — face-service berjalan di mesin sendiri).

**Cadangan bila detektor gagal dimuat** (mis. CDN OpenCV.js terblokir):
unggahan tetap berhasil, foto tampil sebagai foto utuh yang tetap bisa
dipilih tamu — tidak ada fitur yang hilang, hanya thumbnail crop-nya.

**Ukuran unduhan pertama:** OpenCV.js (±10 MB) diunduh sekali saat fotografer
mengunggah foto pertama (sudah di-cache peramban); file cascade Haar (±0,9 MB)
diambil dari folder `public/` situs sendiri. Seluruh pemuatan dan deteksi
berjalan di **Web Worker** (`src/utils/faceDetect.worker.js`) — thread UI tidak
pernah memuat OpenCV maupun menjalankan deteksi, jadi halaman tetap bisa
digulir sambil deteksi berlangsung. Bila worker gagal (peramban sangat lama),
deteksi pada batch itu **dilewati**: foto tetap terunggah dan tampil sebagai
foto utuh — halaman tidak pernah membeku karena deteksi.

Di sisi face-service, model ArcFace & RetinaFace (puluhan MB) terunduh otomatis
sekali saat permintaan pertama, lalu di-cache. Kebutuhan face-service:
±1,5–2 GB memori karena model dimuat sekali di RAM.

## Deploy (Vercel)

Ada **dua proyek Vercel** dari repo ini — frontend dan backend:

| Proyek | Folder | URL produksi |
|---|---|---|
| `wedding-photo-app` | `frontend/` | <https://wedding-photo-app-kohl.vercel.app> |
| `wedding-photo-backend` | `backend/` | <https://wedding-photo-backend.vercel.app> |

Environment variable yang di-set di dashboard Vercel
(*Settings → Environment Variables*):

| Proyek | Nama | Nilai |
|---|---|---|
| frontend | `VITE_SUPABASE_URL` | url project Supabase |
| frontend | `VITE_SUPABASE_ANON_KEY` | anon key project Supabase |
| frontend | `VITE_API_URL` | `https://wedding-photo-backend.vercel.app/api` |
| backend | `SUPABASE_URL` | url project Supabase |
| backend | `SUPABASE_SERVICE_ROLE_KEY` | service role key — **rahasia** |

> **Sengaja TIDAK di-set di Vercel:** `FACE_SERVICE_URL` dan
> `MATCH_THRESHOLD` — keduanya hanya untuk mode lokal. Dengan begitu versi
> daring otomatis memakai jalur pemilihan manual, tanpa perubahan kode.

Deploy ulang setelah ada perubahan:

```bash
cd frontend && npx vercel --prod    # frontend
cd backend  && npx vercel --prod    # backend
```

**Seluruh fitur dasar berfungsi lewat Vercel** (tanpa server lokal): login,
buat & hapus acara, QR kode, dashboard, registrasi tamu, unggah foto +
deteksi kotak wajah (di browser fotografer), pilihan foto tamu, dan galeri.

**Batasan Vercel yang perlu diketahui:**

- Ukuran body request maksimal **4,5 MB** → foto dikompresi dulu di browser
  (`frontend/src/utils/compressImage.js`, maks. 1920 px, JPEG 82%). Kirim
  foto bertahap bila jumlahnya banyak.
- Penyimpanan foto & thumbnail setelah respons dibungkus `waitUntil`
  (`@vercel/functions`) supaya tidak dipotong, tetap dibatasi durasi fungsi
  maksimal **300 detik** (plan Hobby) per permintaan.

## Aktivasi Login Google (opsional)

Tombol “Lanjutkan dengan Google” sudah ada di halaman login, tetapi provider
Google harus diaktifkan sekali di dashboard Supabase:

1. **Google Cloud Console** (<https://console.cloud.google.com>)
   - Buat proyek → *APIs & Services* → *OAuth consent screen* → isi app name & email.
   - *Credentials* → *Create Credentials* → *OAuth client ID* → **Web application**.
   - **Authorized JavaScript origins**:
     `http://localhost:5173` (+ domain produksi, mis. `https://<nama>.vercel.app`)
   - **Authorized redirect URIs**:
     `http://localhost:5173/` (+ domain produksi) dan
     `https://<REF>.supabase.co/auth/v1/callback` (REF = project Supabase, mis. `ookrqptgvhfzrralddsm`)
   - Catat **Client ID** & **Client Secret**.
2. **Supabase Dashboard** → project → *Authentication* → *Providers* → **Google**
   → *Enable* → tempel Client ID & Client Secret → *Save*.
3. *Authentication* → *URL Configuration*:
   - **Site URL**: `http://localhost:5173` (ganti ke domain produksi saat deploy)
   - **Redirect URLs**: tambahkan `http://localhost:5173` dan domain produksi.
4. Uji: buka `http://localhost:5173` → “Lanjutkan dengan Google”.

Catatan:
- Peran (pemilik acara / fotografer) yang dipilih di form dipakai saat pertama
  kali login via Google; baris `profiles` dibuat otomatis.
- Belum mengaktifkan? Tombol menampilkan pesan jelas, login email tetap jalan.

## Rute Halaman

| Rute | Halaman | Keterangan |
|---|---|---|
| `/` | Landing | halaman pengenalan nikahKu (hero, fitur, tiga langkah, CTA) |
| `/login` | Login | tab pemilik / fotografer, link lupa password; bisa diakses dengan `?role=fotografer`; `?next=/admin` menampilkan pintu masuk khusus admin |
| `/lupa-password` | LupaPassword | kirim tautan reset (pesan generik) |
| `/reset-password` | ResetPassword | form sandi baru, 8+ karakter & harus sama |
| `/pemilik` | PemilikDashboard | dashboard pemilik acara — dijaga sesi + peran (`pemilik_acara`) |
| `/fotografer` | FotograferDashboard | gabung acara + unggah foto — dijaga sesi + peran (`fotografer`) |
| `/admin` | AdminDashboard | statistik, kelola acara & pengguna — dijaga sesi + peran (`admin`); tanpa sesi diarahkan ke pintu masuk admin |
| `/tamu/:guestCode` | RegistrasiTamu | registrasi tamu — selfie/foto fleksibel + opsi foto cocok setelah pencocokan |
| `/gallery?token=...` | GaleriTamu | galeri privat tamu (pilih & lihat foto) |

## Endpoint

**Backend Node.js (`:5000`, produksi: `https://wedding-photo-backend.vercel.app`)**

Endpoint yang ditandai **JWT wajib** menerima `Authorization: Bearer <access_token>`
Supabase; tanpa token → `401`. Endpoint bertanda **token galeri** menerima
`access_token` tamu di badan request (tamu tidak punya akun).

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/health` | cek status |
| POST | `/api/events` | buat acara — **JWT wajib** (pemilik diambil dari token) |
| POST | `/api/events/join` | fotografer bergabung ke acara via kode referral — **JWT wajib**; pencarian kode dilakukan di backend (service_role) karena RLS menyembunyikan acara dari fotografer yang belum join |
| DELETE | `/api/events/:id` | hapus acara — **JWT wajib** + wajib pemilik; data turunan ikut terhapus |
| POST | `/api/profiles/ensure` | buat baris profil saat login pertama — **JWT wajib** |
| GET | `/api/guests/event-preview` | info acara untuk halaman registrasi (query `code`) — publik: nama acara + `has_photos` (tanpa URL foto; foto baru tampil setelah pencocokan wajah) |
| POST | `/api/guests/register` | registrasi tamu (multipart: `selfie` opsional + `photo` maks 5) — publik, divalidasi `guest_code`; minimal satu berkas wajib; pada mode lokal selfie diekstrak menjadi embedding lalu dicocokkan ke embedding wajah foto acara; respons menyertakan `matched_photos` (foto yang cocok untuk ditampilkan langsung di halaman pendaftaran); foto tamu masuk galeri dengan `uploaded_by = NULL` (tidak pernah menimpa foto lama) |
| POST | `/api/photos/upload` | unggah foto (multipart: `photos` maks. 50 file + `faces` JSON koordinat cadangan) — **JWT wajib**; tiap foto disimpan & dicatat satu per satu sebelum balasan sukses; pada mode lokal thumbnail, embedding, dan pencocokan otomatis berjalan di latar belakang |
| DELETE | `/api/photos/:id` | hapus satu foto (Storage + baris + thumbnail/embedding/match ikut terhapus) — **JWT wajib** + wajib pemilik acara (admin ditolak) |
| POST | `/api/gallery/claim` | tamu memilih foto masuk galerinya — **token galeri** |
| DELETE | `/api/gallery/claim` | tamu mengeluarkan foto dari galerinya — **token galeri** |
| GET | `/api/admin/overview` | ringkasan statistik situs — **JWT admin** |
| GET | `/api/admin/events` | daftar semua acara + pemilik & jumlah isi (`?search=`) — **JWT admin** |
| DELETE | `/api/admin/events/:id` | hapus acara siapa pun (Storage + cascade) — **JWT admin** |
| GET | `/api/admin/users` | daftar pengguna + peran (`?search=`) — **JWT admin** |
| PATCH | `/api/admin/users/:id/role` | ubah peran pengguna — **JWT admin** (admin tidak bisa menurunkan diri sendiri) |

**Face-service (`localhost:8000`, mode lokal)**

| Method | Path | Fungsi |
|---|---|---|
| GET | `/health` | cek status service |
| POST | `/encode` | selfie → embedding ArcFace (validasi kualitas: ketajaman ≥ 40, kecerahan 60–200, tepat satu wajah — pesan galat menjelaskan sebabnya) |
| POST | `/detect-multiple` | foto acara → daftar wajah `{ embedding, box }` tiap wajah (confidence ≥ 0,8); `embeddings` tetap disertakan untuk kompatibilitas |

## Tabel Database

`profiles` · `events` · `guests` · `photos` · `photo_matches` · `photo_faces` · `photo_face_embeddings` · `guest_faces` · `event_photographers`

Skema lengkap (DDL, index, policy RLS, bucket Storage) ada di
[`database/schema.sql`](database/schema.sql). Migrasi sekali jalan:

- [`database/migrasi-tanpa-ai.sql`](database/migrasi-tanpa-ai.sql) — tabel thumbnail `photo_faces`;
- [`database/migrasi-embedding-foto.sql`](database/migrasi-embedding-foto.sql) —
  pgvector + `guest_faces` + `match_face()` + `photo_face_embeddings` +
  `match_photo_faces()` (wajib untuk mode lokal; sekaligus memulihkan
  `guest_faces` bila sudah terhapus).

Keduanya dijalankan di SQL Editor Supabase, lihat langkah 0 di
[Cara Menjalankan](#cara-menjalankan).

## Data Uji & Akun Dummy

Untuk pengujian manual tersedia akun dummy + event siap isi
(kode tamu, kode fotografer, token galeri, dll.)

Membuat akun dummy baru:

```bash
./backend/buat-akun-dummy.sh "email@uji.com" "Sandi1234!" "fotografer"
# peran: pemilik_acara | fotografer | admin
```

## Catatan Keamanan

- `backend/.env` (service role key) **tidak boleh** di-push — sudah masuk `.gitignore`.
- Policy RLS `USING (true)` dipakai pada `guests`, `photos`, `photo_matches`,
  `photo_faces` karena frontend membaca langsung dari browser; ini trade-off
  keamanan (dokumen 4.3.5 menyarankan akses lewat backend) — perlu diperketat
  sebelum produksi.
- Bucket `event-photos` memakai URL publik; nama file memakai UUID foto sehingga
  tidak bisa ditebak. Unggahan belum divalidasi tipe/ukuran di backend.
- Selfie tamu disimpan di bucket **privat** `guest-selfies` dan tidak pernah
  dibaca frontend. Vektor wajah di `guest_faces` **tidak punya policy RLS
  sama sekali** — hanya backend (service_role) yang bisa membaca/menulis;
  frontend tidak pernah menerima atau mengirim vektor. Face-service berjalan
  di mesin lokal, jadi embedding tidak pernah melewati layanan pihak ketiga.
Belum / disimulasikan: endpoint `GET /public/events/:guestCode`, validasi
tipe/ukuran file di backend, kalibrasi ambang `MATCH_THRESHOLD` dengan foto uji.
Endpoint admin memakai service_role dengan verifikasi peran dari `profiles`
(tanpa policy RLS admin khusus); akses langsung klien ke tabel tetap dibatasi RLS.
