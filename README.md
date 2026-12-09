# Wedding Photo App, Pencocokan Foto Tamu Pernikahan

Aplikasi web untuk mencocokkan wajah tamu dengan foto-foto acara pernikahan.
Tamu mengunggah selfie, sistem membandingkannya dengan foto yang diunggah
fotografer, lalu tamu melihat hasilnya di galeri pribadi lewat token — tanpa
perlu akun.

Tampilan minimalis dan bersih — palet netral abu-abu, garis 1px, tipografi
Inter, satu warna aksen, plus mode terang/gelap.

## Fitur

**Pemilik Acara** (`/pemilik`)
- Membuat acara, mendapatkan **kode tamu** & **kode fotografer**
- Melihat statistik: jumlah tamu, jumlah foto, foto yang belum terpencocokan
- Melihat daftar foto hasil unggahan fotografer

**Fotografer** (`/fotografer`)
- Bergabung ke acara memakai kode fotografer
- Mengunggah hingga 50 foto sekaligus (diproses ke face-service)

**Tamu** (tanpa akun)
- Registrasi di `/tamu/:kodeTamu` — isi nama, ambil selfie lewat **kamera langsung (live cam)** atau unggah berkas, setuju pemrosesan wajah (FR-21/22)
- Galeri pribadi di `/gallery?token=...` — hanya foto yang cocok dengan wajahnya
- Bisa **menghapus data wajahnya** sendiri (FR-22)

**Lainnya**
- Login / registrasi akun pemilik & fotografer (`/`), termasuk **masuk/daftar via Google**
- Konfirmasi sebelum **keluar** (logout) di kedua dashboard
- Pemilik dapat **menghapus acara** beserta seluruh datanya (dengan konfirmasi)
- **QR undangan tamu** — menampilkan & mengunduh PNG QR ke halaman registrasi
- **Lupa password lengkap** sesuai Dokumen v1.1: `/lupa-password` (W-07, FR-32–35, 40) dan `/reset-password` (W-08, FR-36–39)

> **Catatan fitur AI:** pencocokan wajah hanya berjalan bila aplikasi dijalankan
> **lokal** (face-service belum di-deploy) — lihat
> [Fitur AI (Pencocokan Wajah) — Harus Berjalan Lokal](#fitur-ai-pencocokan-wajah--harus-berjalan-lokal).

## Arsitektur

```
Browser (React + Vite :5173)
   │
   ├─ query data langsung ──► Supabase (Postgres + Auth + Storage)  [RLS aktif]
   │
   └─ upload foto/selfie ──► Backend Node.js (Express :5000)
                                  │
                                  └─► face-service (FastAPI :8000)
                                        DeepFace (ArcFace + RetinaFace)
                                        encode & deteksi wajah
```

Supabase dipakai langsung dari frontend untuk membaca/menulis data
(dengan RLS), sedangkan upload file & pemrosesan wajah lewat backend.

**Versi produksi:** frontend dan backend sama-sama di-hosting di Vercel
(<https://wedding-photo-app-kohl.vercel.app> →
<https://wedding-photo-backend.vercel.app/api>), sedangkan face-service masih
berjalan lokal — jadi **fitur AI hanya hidup saat dijalankan lokal**. Lihat
bagian [Deploy (Vercel)](#deploy-vercel) dan
[Fitur AI (Pencocokan Wajah) — Harus Berjalan Lokal](#fitur-ai-pencocokan-wajah--harus-berjalan-lokal).

## Tech Stack

| Komponen | Teknologi |
|---|---|
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4, Supabase JS |
| Backend | Node.js, Express 5, Multer, Supabase JS (service role) |
| Face service | Python, FastAPI, DeepFace, OpenCV |
| Database & Auth | Supabase (PostgreSQL + RLS) |
| Storage | Supabase Storage, bucket `event-photos` |

## Struktur Folder

```
wedding-photo-app/
├── frontend/          # React app (src/pages: 8 halaman)
│   ├── public/sakuga-vfx/   # komponen kontrol custom element (sudah di-style minimalis)
│   └── src/lib/supabase.js  # klien Supabase bersama
├── backend/           # Express: upload foto & registrasi tamu
│   ├── server.js
│   └── buat-akun-dummy.sh    # script buat akun uji
├── face-service/      # FastAPI: /encode, /detect-multiple, /health
├── database/
│   └── schema.sql     # ekspor skema Supabase (tabel, RLS, fungsi, bucket)
├── note.txt           # catatan lokal (TIDAK di-push): server, akun dummy
└── README.md
```

## Cara Menjalankan

**Prasyarat:** Node.js 18+, Python 3.11+ (venv saat ini memakai 3.14), akun Supabase.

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
FACE_SERVICE_URL=http://localhost:8000
MATCH_THRESHOLD=0.6
```

> **Soal deploy:** versi online memakai
> `VITE_API_URL=https://wedding-photo-backend.vercel.app/api` (backend ikut
> di-hosting), jadi fitur lewat backend berfungsi untuk semua pengguna.
> Untuk pengembangan lokal, ganti nilai itu menjadi `http://localhost:5000/api`
> dan jalankan backend di komputer sendiri — detailnya di bagian
> [Deploy (Vercel)](#deploy-vercel).

### 2. Jalankan tiga server di tiga terminal

```bash
# Terminal 1 — face-service (:8000)
cd face-service
source venv/bin/activate        # atau: python -m venv venv && pip install fastapi "uvicorn[standard]" deepface opencv-contrib-python-headless python-multipart
uvicorn app:app --host 0.0.0.0 --port 8000

# Terminal 2 — backend (:5000)
cd backend && npm install && npm run dev

# Terminal 3 — frontend (:5173)
cd frontend && npm install && npm run dev
```

Buka **http://localhost:5173**

## Fitur AI (Pencocokan Wajah) — Harus Berjalan Lokal

Pencocokan wajah diproses oleh **face-service** (Python + FastAPI + DeepFace)
yang **tidak ikut di-deploy** — hanya frontend & backend yang ada di Vercel.
Akibatnya fitur AI hanya hidup bila dijalankan **lokal**:

| Dibuka dari | Login, acara, QR, dashboard | Unggah foto | Registrasi tamu (selfie) | Galeri hasil pencocokan |
|---|---|---|---|---|
| **Versi online** (Vercel) | ✅ | ⚠️ tersimpan, status “belum diproses” | ❌ “Layanan pengenalan wajah sedang tidak tersedia” | ❌ kosong |
| **Lokal** (3 server) | ✅ | ✅ diproses AI | ✅ | ✅ |

**Kenapa begitu?** `FACE_SERVICE_URL` diisi `http://localhost:8000`, dan angka
itu berarti *mesin yang sama dengan tempat backend berjalan*. Di Vercel yang
dimaksud adalah mesin Vercel — bukan komputer Anda — sehingga face-service
tidak pernah ditemukan. Karena itu **ketiga server harus berjalan di komputer
yang sama** dengan peramban yang membuka situsnya.

### Cara menjalankan fitur AI

```bash
# Terminal 1 — face-service (:8000), wajib untuk AI
cd face-service && source venv/bin/activate
uvicorn app:app --host 0.0.0.0 --port 8000
```

Lalu jalankan backend & frontend seperti pada
[Cara Menjalankan](#cara-menjalankan) — **ketiganya di komputer yang sama**.

Syarat di file `.env`:

- `frontend/.env` → `VITE_API_URL=http://localhost:5000/api`
- `backend/.env` → `FACE_SERVICE_URL=http://localhost:8000`

### Cara kerja singkat

1. **Registrasi tamu** — selfie dicek kualitasnya (tidak blur, terang, tepat
   satu wajah), lalu diubah menjadi vektor wajah (**ArcFace**, 512 dimensi)
   dan disimpan ke tabel `guest_faces`.
2. **Unggah foto** — foto dikompresi di browser (maks. 1920 px), disimpan ke
   bucket `event-photos`, lalu setiap wajah terdeteksi (**RetinaFace**,
   confidence > 0.8) dicocokkan lewat fungsi PostgreSQL `match_face`
   (pgvector) dengan ambang **0.6** (`MATCH_THRESHOLD`).
3. Hasil di atas ambang masuk `photo_matches` → tampil di galeri tamu lewat
   token, tanpa akun.

### Cek cepat

```bash
curl http://localhost:8000/health                    # {"status":"ok"}
curl -F "foto=@foto.jpg" http://localhost:8000/detect-multiple
curl -F "selfie=@selfie.jpg" http://localhost:8000/encode
```

Bobot model (ArcFace 137 MB + RetinaFace 118 MB) diunduh sekali ke
`~/.deepface/weights` saat pertama kali dijalankan.

> **Gejala bila face-service tidak jalan:** unggah foto tetap tersimpan tetapi
> statusnya “belum diproses”, dan registrasi tamu membalas
> `503 — Layanan pengenalan wajah sedang tidak tersedia`.
>
> Bila suatu saat ingin AI jalan juga di versi online, face-service harus
> di-hosting terpisah (Render / Railway / Fly) lalu `FACE_SERVICE_URL` di
> Vercel diganti ke URL tersebut.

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
| backend | `FACE_SERVICE_URL` | `http://localhost:8000` |
| backend | `MATCH_THRESHOLD` | `0.6` |

Deploy ulang setelah ada perubahan:

```bash
cd frontend && npx vercel --prod    # frontend
cd backend  && npx vercel --prod    # backend
```

**Yang berfungsi penuh lewat backend Vercel** (tanpa server lokal): login,
buat & hapus acara, QR kode, dashboard, registrasi tamu, unggah foto.

**Yang masih butuh face-service:** pencocokan wajah AI. `FACE_SERVICE_URL`
masih `http://localhost:8000`, jadi di versi online unggah foto hanya
tersimpan (status “belum diproses”) dan registrasi tamu gagal di tahap encode
wajah. Fitur AI hanya hidup bila dijalankan **lokal** — detailnya di bagian
[Fitur AI (Pencocokan Wajah) — Harus Berjalan Lokal](#fitur-ai-pencocokan-wajah--harus-berjalan-lokal).

**Batasan Vercel yang perlu diketahui:**

- Ukuran body request maksimal **4,5 MB** → foto dikompresi dulu di browser
  (`frontend/src/utils/compressImage.js`, maks. 1920 px, JPEG 82%).
- Pemrosesan latar belakang setelah respons dibungkus `waitUntil`
  (`@vercel/functions`) supaya tidak dipotong, tetapi tetap dibatasi durasi
  fungsi maksimal **300 detik** (plan Hobby) per permintaan.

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
| `/gallery?token=...` | GaleriTamu | galeri privat tamu |

## Endpoint

**Backend Node.js (`:5000`, produksi: `https://wedding-photo-backend.vercel.app`)**

Endpoint yang ditandai **JWT wajib** menerima `Authorization: Bearer <access_token>`
 Supabase; tanpa token → `401`.

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/health` | cek status |
| POST | `/api/events` | buat acara — **JWT wajib** (pemilik diambil dari token) |
| DELETE | `/api/events/:id` | hapus acara — **JWT wajib** + wajib pemilik; data turunan ikut terhapus |
| POST | `/api/profiles/ensure` | buat baris profil saat login pertama — **JWT wajib** |
| POST | `/api/guests/register` | registrasi tamu (multipart, field `selfie`) — publik, divalidasi `guest_code` |
| POST | `/api/photos/upload` | unggah foto (multipart, maks. 50 file) — **JWT wajib** |

**Face service (`:8000`)**
| Method | Path | Fungsi |
|---|---|---|
| GET | `/health` | cek status |
| POST | `/encode` | ubah 1 gambar → vektor wajah |
| POST | `/detect-multiple` | deteksi semua wajah dalam 1 gambar |

## Tabel Database

`profiles` · `events` · `guests` · `guest_faces` · `photos` · `photo_matches` · `event_photographers`

Skema lengkap (DDL, index, fungsi `match_face`, policy RLS, bucket Storage)
ada di [`database/schema.sql`](database/schema.sql). Ekspor 2 Desember 2026 —
disusun dari dokumentasi skripsi dan diverifikasi langsung terhadap project
Supabase yang berjalan.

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
- Policy RLS `USING (true)` dipakai pada `guests`, `photos`, `photo_matches`
  karena frontend membaca langsung dari browser; ini trade-off keamanan
  (dokumen 4.3.5 menyarankan akses lewat backend) — perlu diperketat sebelum produksi.
- Bucket `event-photos` memakai URL publik; unggahan belum dikompresi/divalidasi
  di backend.

## Status vs Dokumen (Skripsi v1.0 + v1.1)

Sudah: seluruh halaman, alur 3 peran, lupa password lengkap, RLS, akun uji,
QR code asli (FR-08), konfirmasi logout, hapus acara oleh pemilik, live cam
selfie, dan login Google (kode siap — provider perlu diaktifkan, lihat
“Aktivasi Login Google”).

Belum / disimulasikan: halaman Admin (W-06), pencocokan ulang saat tamu baru
daftar (FR-28), endpoint `GET /public/events/:guestCode`,
guard peran (TC-04), kompresi & validasi file di backend.
