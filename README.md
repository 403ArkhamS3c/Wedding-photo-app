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

## Arsitektur

```
Browser (React + Vite :5173)
   │
   ├─ query data langsung ──► Supabase (Postgres + Auth + Storage)  [RLS aktif]
   │
   └─ upload foto/selfie ──► Backend Node.js (Express :5000)
                                  │
                                  └─► face-service (FastAPI :8000)
                                        DeepFace / FaceNet — encode & match
```

Supabase dipakai langsung dari frontend untuk membaca/menulis data
(dengan RLS), sedangkan upload file & pemrosesan wajah lewat backend.

**Versi produksi:** frontend dan backend sama-sama di-hosting di Vercel
(<https://wedding-photo-app-kohl.vercel.app> →
<https://wedding-photo-backend.vercel.app/api>), sedangkan face-service
di-hosting terpisah di **Render**. Lihat bagian
[Deploy (Vercel)](#deploy-vercel) dan
[Hosting Face-service di Render](#hosting-face-service-di-render).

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

**Prasyarat:** Node.js 18+, Python 3.10+, akun Supabase.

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
source venv/bin/activate        # atau: python -m venv venv && pip install fastapi uvicorn deepface opencv-python
uvicorn app:app --host 0.0.0.0 --port 8000

# Terminal 2 — backend (:5000)
cd backend && npm install && npm run dev

# Terminal 3 — frontend (:5173)
cd frontend && npm install && npm run dev
```

Buka **http://localhost:5173**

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
| backend | `FACE_SERVICE_URL` | `http://localhost:8000` (lokal) → `https://…onrender.com` setelah di-hosting di Render |
| backend | `MATCH_THRESHOLD` | `0.6` |

Deploy ulang setelah ada perubahan:

```bash
cd frontend && npx vercel --prod    # frontend
cd backend  && npx vercel --prod    # backend
```

**Yang berfungsi penuh lewat backend Vercel** (tanpa server lokal): login,
buat & hapus acara, QR kode, dashboard, registrasi tamu, unggah foto.

**Yang masih butuh face-service:** pencocokan wajah AI. Selama
`FACE_SERVICE_URL` menunjuk `localhost:8000`, unggah foto akan tersimpan tetapi
statusnya tetap “belum diproses”, dan registrasi tamu gagal di tahap encode
wajah. Setelah face-service di-hosting di Render, semuanya hidup — langkahnya
ada di bagian [Hosting Face-service di Render](#hosting-face-service-di-render).

**Batasan Vercel yang perlu diketahui:**

- Ukuran body request maksimal **4,5 MB** → foto dikompresi dulu di browser
  (`frontend/src/utils/compressImage.js`, maks. 1920 px, JPEG 82%).
- Pemrosesan latar belakang setelah respons dibungkus `waitUntil`
  (`@vercel/functions`) supaya tidak dipotong, tetapi tetap dibatasi durasi
  fungsi maksimal **300 detik** (plan Hobby) per permintaan.

## Hosting Face-service di Render

Face-service **tidak bisa** ikut di Vercel (butuh proses Python berat dan bobot
model ±250 MB), jadi ia di-hosting terpisah di **Render** — repo GitHub yang
sama, folder `face-service`.

Berkas yang sudah disiapkan di repo:

| Berkas | Fungsi |
|---|---|
| `render.yaml` | Blueprint Render — otomatis terbaca saat repo disambungkan |
| `face-service/Dockerfile` | image Python 3.14 + dependensi + bobot model |
| `face-service/requirements.txt` | versi paket identik dengan venv lokal yang teruji |
| `face-service/warmup.py` | mengunduh bobot ArcFace + RetinaFace saat **build** (bukan saat request pertama) |

### Langkah 1 — Buat layanan di Render

1. Buka <https://dashboard.render.com> → **Sign in with GitHub**
   (pakai akun GitHub yang punya akses ke repo ini).
2. Klik **New** → **Blueprint**.
3. **Connect a repository** → pilih `403ArkhamS3c/Wedding-photo-app` → **Connect**.
4. Render membaca `render.yaml` dan menampilkan service
   **`wedding-photo-face-service`** (Docker · region Singapore · plan Free ·
   health check `/health`) → klik **Apply Blueprint**.
5. Tunggu build selesai, kira-kira **3–8 menit** (unduh paket Python + bobot
   wajah 250 MB). Pantau lewat tab **Logs**.

> **Cara manual (tanpa Blueprint):** **New** → **Web Service** → sambungkan
> repo → isi: *Name* `wedding-photo-face-service`, *Root Directory*
> `face-service`, *Runtime* **Docker**, *Instance Type* **Free** →
> **Create Web Service**.

### Langkah 2 — Pastikan layanan hidup

Buka `https://wedding-photo-face-service-<kode>.onrender.com/health`
→ harus muncul:

```json
{"status":"ok"}
```

### Langkah 3 — Sambungkan ke backend Vercel

1. Salin URL layanan (**tanpa** `/health`).
2. Vercel → proyek **wedding-photo-backend** → **Settings** → **Environment Variables**.
3. Ubah `FACE_SERVICE_URL` dari `http://localhost:8000` menjadi
   `https://wedding-photo-face-service-<kode>.onrender.com` → **Save**.
4. Deploy ulang backend supaya env baru terpakai:

```bash
cd backend && npx vercel --prod
```

### Langkah 4 — Uji

- Buka situs → login pemilik → buat acara → buka link registrasi tamu →
  kirim selfie → balasan `{"message":"Registrasi berhasil", ...}`.
- Login fotografer → unggah foto → status foto berubah menjadi **selesai
  diproses** dan muncul kecocokannya di galeri.

### Catatan & masalah umum

| Gejala | Penyebab / solusi |
|---|---|
| `/health` timeout atau layanan “failed” | Buka tab **Logs** di Render; build gagal biasanya karena unduhan bobot model terputus |
| Request pertama lambat (±30–60 detik) | Instance **Free sleep** setelah ±15 menit tanpa trafik → hidup lagi otomatis, lalu cepat |
| Layanan mati (OOM / kehabisan memori) | Plan Free hanya **512 MB** — naikkan instance type, atau turunkan beban model |
| Registrasi tamu masih “layanan tidak tersedia” | `FACE_SERVICE_URL` belum diganti, atau backend belum di-deploy ulang |
| Perubahan kode face-service belum terpakai | Push ke `main` → Render deploy otomatis (`autoDeployTrigger: commit`) |
| Mau uji face-service tanpa situs | `curl -F "foto=@foto.jpg" https://<url>/detect-multiple` |

**Biaya:** plan **Free** (0.1 CPU / 512 MB) cukup untuk demo dan tidak
membutuhkan kartu kredit.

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
