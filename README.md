# Wedding Photo App, Galeri Foto Tamu Pernikahan

Aplikasi web untuk mengumpulkan foto-foto tamu pernikahan di satu galeri
pribadi. Fotografer mengunggah foto acara, lalu setiap tamu **memilih foto
yang memuat wajahnya sendiri** lewat tautan bertoken — tanpa perlu akun dan
**tanpa AI / deep learning**.

Tampilan minimalis dan bersih — palet netral abu-abu, garis 1px, tipografi
Inter, satu warna aksen, plus mode terang/gelap.

> **Metode pencocokan (Desember 2026):** sistem **tidak** memakai AI.
> Deteksi wajah memakai metode klasik **Viola–Jones / Haar cascade**
> (OpenCV.js, dijalankan di browser fotografer), dan penentuan “foto siapa”
> sepenuhnya **dipilih oleh tamu sendiri** di galerinya. Tidak ada vektor
> biometrik yang disimpan. Lihat [Cara Kerja Pencocokan (Tanpa AI)](#cara-kerja-pencocokan-tanpa-ai).

## Fitur

**Pemilik Acara** (`/pemilik`)
- Membuat acara, mendapatkan **kode tamu** & **kode fotografer**
- Melihat statistik: jumlah tamu, jumlah foto, foto yang sudah diproses
- Melihat daftar foto hasil unggahan fotografer

**Fotografer** (`/fotografer`)
- Bergabung ke acara memakai kode fotografer
- Mengunggah hingga 50 foto sekaligus — deteksi wajah jalan di browser
  lewat **Web Worker** (antarmuka tetap responsif saat unggah),
  backend membuat thumbnail crop-nya

**Tamu** (tanpa akun)
- Registrasi di `/tamu/:kodeTamu` — isi nama, ambil selfie lewat **kamera
  langsung (live cam)** atau unggah berkas, setuju penyimpanan foto selfie
- Galeri pribadi di `/gallery?token=...` — grid crop wajah dari seluruh foto
  acara; **klik wajah Anda** untuk menambahkan foto ke galeri (bisa juga
  membatalkan pilihan)
- Bisa **menghapus data dirinya** sendiri (baris tamu + semua pilihannya)

**Lainnya**
- Login / registrasi akun pemilik & fotografer (`/`), termasuk **masuk/daftar via Google**
- Konfirmasi sebelum **keluar** (logout) di kedua dashboard
- Pemilik dapat **menghapus acara** beserta seluruh datanya (dengan konfirmasi)
- **QR undangan tamu** — menampilkan & mengunduh PNG QR ke halaman registrasi
- **Lupa password lengkap** sesuai Dokumen v1.1: `/lupa-password` (W-07, FR-32–35, 40) dan `/reset-password` (W-08, FR-36–39)

## Arsitektur

```
Browser fotografer (React + Vite :5173)
   │  1. kompresi foto (maks. 1920 px)
   │  2. deteksi wajah: OpenCV.js Haar cascade (klasik, bukan AI)
   │     — dijalankan di Web Worker agar halaman tidak pernah membeku
   │  3. upload foto + koordinat wajah (JSON)
   ▼
Backend Node.js (Express :5000 / Vercel)
   │  simpan foto → buat thumbnail crop (sharp) → catat ke database
   ▼
Supabase (Postgres + Auth + Storage)  [RLS aktif]

Browser tamu
   ├─ query data langsung ──► Supabase (baca foto & crop wajah)
   └─ pilih/keluarkan foto ──► Backend (POST/DELETE /api/gallery/claim)
```

Supabase dipakai langsung dari frontend untuk membaca data (dengan RLS),
sedangkan upload file, pembuatan thumbnail, dan penulisan pilihan tamu lewat
backend.

**Versi produksi:** frontend dan backend sama-sama di-hosting di Vercel
(<https://wedding-photo-app-kohl.vercel.app> →
<https://wedding-photo-backend.vercel.app/api>). **Semua fitur berfungsi di
versi online** — tidak ada komponen yang harus dijalankan lokal. Lihat bagian
[Deploy (Vercel)](#deploy-vercel).

## Tech Stack

| Komponen | Teknologi |
|---|---|
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4, Supabase JS |
| Deteksi wajah | OpenCV.js (Haar cascade / Viola–Jones) — dijalankan di browser, bukan AI |
| Backend | Node.js, Express 5, Multer, Sharp (thumbnail), Supabase JS (service role) |
| Database & Auth | Supabase (PostgreSQL + RLS) |
| Storage | Supabase Storage, bucket `event-photos` (publik) & `guest-selfies` (privat) |

## Struktur Folder

```
wedding-photo-app/
├── frontend/          # React app (src/pages: 8 halaman)
│   ├── public/cascades/       # file Haar cascade (deteksi wajah klasik)
│   ├── public/sakuga-vfx/     # komponen kontrol custom element
│   ├── src/utils/faceDetect.js # klien deteksi wajah (worker + cadangan)
│   └── src/utils/faceDetect.worker.js # Web Worker deteksi Haar cascade
├── backend/           # Express: upload foto, registrasi tamu, pilihan foto
│   ├── server.js
│   └── buat-akun-dummy.sh    # script buat akun uji
├── database/
│   ├── schema.sql             # ekspor skema Supabase (tabel, RLS, bucket)
│   └── migrasi-tanpa-ai.sql   # migrasi sekali jalan (WAJIB — lihat bawah)
├── note.txt           # catatan lokal (TIDAK di-push): server, akun dummy
└── README.md
```

## Cara Menjalankan

**Prasyarat:** Node.js 18+, akun Supabase.

### 0. Jalankan migrasi database (sekali jalan)

Buka **Supabase Dashboard → project → SQL Editor**, tempel seluruh isi
[`database/migrasi-tanpa-ai.sql`](database/migrasi-tanpa-ai.sql) lalu **Run**.
Isinya: menghapus tabel vektor wajah lama (`guest_faces`) dan membuat tabel
thumbnail `photo_faces`.

> Tanpa migrasi ini aplikasi tetap jalan, tetapi galeri tamu memakai cadangan
> berupa foto utuh (lebih berat dimuat) dan foto unggahan tidak mendapat
> thumbnail crop wajah.

### 1. Konfigurasi environment

Salin nilai ke file `.env` masing-masing folder (file ini di-ignore git):

`frontend/.env`
```
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
VITE_API_URL=http://localhost:5000/api
```

`backend/.env`
```
PORT=5000
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...   # rahasia — jangan pernah di-push
```

> **Soal deploy:** versi online memakai
> `VITE_API_URL=https://wedding-photo-backend.vercel.app/api` (backend ikut
> di-hosting), jadi fitur lewat backend berfungsi untuk semua pengguna.
> Untuk pengembangan lokal, ganti nilai itu menjadi `http://localhost:5000/api`
> dan jalankan backend di komputer sendiri — detailnya di bagian
> [Deploy (Vercel)](#deploy-vercel).

### 2. Jalankan dua server di dua terminal

```bash
# Terminal 1 — backend (:5000)
cd backend && npm install && npm run dev

# Terminal 2 — frontend (:5173)
cd frontend && npm install && npm run dev
```

Buka **http://localhost:5173**

## Cara Kerja Pencocokan (Tanpa AI)

Tidak ada model machine learning, tidak ada face-service, tidak ada server
Python, dan **tidak ada data biometrik/vektor wajah** yang disimpan.

| Tahap | Siapa | Cara kerja |
|---|---|---|
| 1. Unggah foto | Fotografer (browser) | Foto dikompresi (maks. 1920 px, JPEG 82%), lalu **deteksi wajah klasik Haar cascade** (OpenCV.js) menghasilkan koordinat kotak wajah — dijalankan di **Web Worker** (thread terpisah) sehingga halaman tidak membeku; semuanya di browser, tidak dikirim ke mana pun |
| 2. Simpan & thumbnail | Backend (Vercel) | Foto masuk bucket `event-photos`; **sharp** memotong tiap wajah menjadi thumbnail 320 px (foto tanpa wajah → thumbnail foto utuh 480 px) dan mencatatnya ke tabel `photo_faces` |
| 3. Pilih foto | Tamu (browser) | Galeri menampilkan grid crop wajah dari seluruh foto acara; tamu **mengklik wajah miliknya** → backend menulis `photo_matches` (via `POST /api/gallery/claim` dengan token galeri) |
| 4. Lihat hasil | Tamu | Foto terpilih tampil di bagian atas galeri, bisa diunduh, bisa dikeluarkan lagi |

**Kenapa deteksi wajahnya Haar cascade?** Metode Viola–Jones (2001) adalah
algoritma deteksi konvensional berbasis fitur Haar — bukan jaringan saraf dan
bukan AI. Dipilih karena ringan (berjalan di browser) dan sesuai keputusan
untuk tidak memakai AI.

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

Deploy ulang setelah ada perubahan:

```bash
cd frontend && npx vercel --prod    # frontend
cd backend  && npx vercel --prod    # backend
```

**Seluruh fitur berfungsi lewat Vercel** (tanpa server lokal): login, buat &
hapus acara, QR kode, dashboard, registrasi tamu, unggah foto + deteksi wajah
(di browser fotografer), pilihan foto tamu, dan galeri.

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
| `/` | Login | tab pemilik / fotografer, link lupa password |
| `/lupa-password` | LupaPassword | kirim tautan reset (pesan generik) |
| `/reset-password` | ResetPassword | form sandi baru, 8+ karakter & harus sama |
| `/pemilik` | PemilikDashboard | dashboard pemilik acara |
| `/fotografer` | FotograferDashboard | gabung acara + unggah foto |
| `/tamu/:guestCode` | RegistrasiTamu | registrasi tamu + selfie |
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
| DELETE | `/api/events/:id` | hapus acara — **JWT wajib** + wajib pemilik; data turunan ikut terhapus |
| POST | `/api/profiles/ensure` | buat baris profil saat login pertama — **JWT wajib** |
| POST | `/api/guests/register` | registrasi tamu (multipart, field `selfie`) — publik, divalidasi `guest_code` |
| POST | `/api/photos/upload` | unggah foto (multipart: `photos` maks. 50 file + `faces` JSON koordinat wajah) — **JWT wajib** |
| POST | `/api/gallery/claim` | tamu memilih foto masuk galerinya — **token galeri** |
| DELETE | `/api/gallery/claim` | tamu mengeluarkan foto dari galerinya — **token galeri** |

## Tabel Database

`profiles` · `events` · `guests` · `photos` · `photo_matches` · `photo_faces` · `event_photographers`

Skema lengkap (DDL, index, policy RLS, bucket Storage) ada di
[`database/schema.sql`](database/schema.sql). Migrasi penggantian metode
(tanpa AI) ada di [`database/migrasi-tanpa-ai.sql`](database/migrasi-tanpa-ai.sql)
— jalankan sekali di SQL Editor, lihat langkah 0 di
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
  dibaca frontend; tidak ada vektor/biometrik yang disimpan sama sekali.

## Status vs Dokumen (Skripsi v1.0 + v1.1)

**Perubahan metode Desember 2026 (permintaan client):** pencocokan tidak lagi
memakai AI/deep learning (DeepFace/ArcFace/pgvector dihapus), digantikan
deteksi wajah klasik Haar cascade + pemilihan manual oleh tamu. Konsekuensi
dokumen yang perlu disesuaikan: judul, tujuan, bagian metode, kata kunci, dan
rancangan pengujian (metrik berubah menjadi akurasi pemilihan & waktu
pemilihan tamu, bukan precision/recall embedding).

Sudah: seluruh halaman, alur 3 peran, lupa password lengkap, RLS, akun uji,
QR code asli (FR-08), konfirmasi logout, hapus acara oleh pemilik, live cam
selfie, pilihan foto oleh tamu (pengganti FR-28 — tamu bebas memilih kapan
saja sehingga “pencocokan ulang saat daftar belakangan” tidak relevan lagi),
dan login Google (kode siap — provider perlu diaktifkan, lihat “Aktivasi
Login Google”).

Belum / disimulasikan: halaman Admin (W-06), endpoint
`GET /public/events/:guestCode`, guard peran (TC-04), validasi tipe/ukuran
file di backend.
