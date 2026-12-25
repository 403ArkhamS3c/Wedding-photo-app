# Panduan Menjalankan nikahKu di Windows (Docker Desktop)

Panduan ini untuk menjalankan aplikasi di **satu PC Windows** dan membukanya
lewat browser di PC itu sendiri: **http://localhost:5173**.

Ketiga layanan berjalan di dalam container Linux lewat Docker Desktop:

| Layanan | Fungsi | Port di PC |
|---|---|---|
| `frontend` | nginx menyajikan hasil build React | `5173` (hanya localhost) |
| `backend` | Node.js API (unggah foto, registrasi tamu, dll.) | `5000` (hanya localhost) |
| `face-service` | pengenalan wajah (DeepFace) | tidak dibuka ke PC, hanya internal |

Data (akun, acara, foto) tersimpan di **Supabase**, jadi PC tidak perlu
database lokal. PC tetap butuh koneksi internet untuk mengakses Supabase.

> Skrip `JALANKAN-NIKAHKU.bat` sudah menangani pemeriksaan Docker, validasi
> `.env`, build, menunggu layanan siap, dan membuka browser.

---

## 1. Kebutuhan PC Windows

- Windows 10 atau 11 **64-bit (Intel/AMD x64)**. Windows ARM64 belum dijamin
  karena ketersediaan paket Python untuk layanan wajah.
- RAM **8 GB** disarankan (minimum 4 GB).
- Ruang disk kosong **± 15 GB** (image + cache build).
- Virtualisasi aktif di BIOS/UEFI (AMD-V / Intel VT-x).
- **Internet** saat build pertama: mengunduh dependensi dan model wajah
  (± 243 MB). Build pertama bisa 10–30 menit tergantung kecepatan internet
  dan prosesor; build berikutnya cepat karena cache dipakai.
- **Docker Desktop for Windows** (memakai backend WSL2).

> **Penting:** taruh folder proyek di lokasi lokal seperti `C:\nikahku`.
> Jangan di folder yang disinkronkan OneDrive/Dropbox atau drive jaringan —
> build dan izin file bisa bermasalah.

---

## 2. Install Docker Desktop

1. Buka PowerShell (atau Command Prompt) lalu jalankan:

   ```powershell
   winget install -e --id Docker.DockerDesktop
   ```

   Alternatif: unduh installer dari
   <https://www.docker.com/products/docker-desktop/> lalu jalankan.

2. Restart Windows bila diminta.
3. Buka **Docker Desktop**, tunggu sampai muncul status **Engine running**
   (ikon Docker di taskbar tidak berkedip / tidak merah).
4. Periksa dari PowerShell:

   ```powershell
   docker --version
   docker compose version
   docker info
   ```

   Ketiganya harus berhasil. Docker Desktop memakai **Linux containers**
   (pengaturan bawaan) — jangan ganti ke Windows containers.

Jika Docker Desktop menolak jalan karena WSL2/virtualisasi, lihat bagian
[Troubleshooting](#troubleshooting).

---

## 3. Ambil aplikasi

Cara yang disarankan (agar akhir baris file tetap benar di Windows):

```powershell
cd C:\
git clone https://github.com/403ArkhamS3c/Wedding-photo-app.git nikahku
cd C:\nikahku
```

Belum ada Git? Install **Git for Windows** (<https://git-scm.com/download/win>)
atau pakai GitHub Desktop. Menjalankan lewat GitHub Desktop/`git clone`
disarankan daripada mengekstrak ZIP.

---

## 4. Siapkan file `.env`

Dua file ini **tidak ada di GitHub** (berisi kunci Supabase) dan harus
diletakkan manual di folder proyek. Minta ke pemilik proyek lewat jalur
pribadi, lalu salin ke:

```text
C:\nikahku\backend\.env
C:\nikahku\frontend\.env
```

Isi wajib:

- `backend/.env` — `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
  (rahasia — jangan dibagikan ke siapa pun).
- `frontend/.env` — `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

`FACE_SERVICE_URL` di `backend/.env` otomatis diarahkan ke container
`face-service` oleh Docker Compose, jadi tidak perlu diubah.

Bila ingin membuat sendiri dari contoh:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
notepad backend\.env
notepad frontend\.env
```

Skrip akan memeriksa file `.env` sebelum build — nilai kosong atau masih
berisi contoh (`PROJEK.supabase.co`, `isi-dengan-anon-key-proyek`, dst.)
akan ditolak dengan pesan yang jelas.

---

## 5. Jalankan aplikasi

**Klik dua kali `JALANKAN-NIKAHKU.bat`** di folder `C:\nikahku`.

Yang terjadi:

1. Skrip memeriksa Docker. Bila Docker Desktop belum menyala, skrip mencoba
   membukanya dan menunggu sampai siap (1–2 menit).
2. Skrip memeriksa `backend/.env` dan `frontend/.env`. Bila belum lengkap,
   Notepad dibuka untuk kedua file; isi kuncinya, simpan (Ctrl+S), lalu
   tekan Enter di jendela skrip.
3. Skrip menjalankan:
   `docker compose -f docker-compose.prod.yml up -d --build`
   (pertama kali: build image + unduh model wajah; butuh internet).
4. Skrip menunggu layanan sehat, lalu membuka
   **http://localhost:5173** di browser bawaan.

> Jika Windows menampilkan peringatan **"Windows protected your PC"** untuk
> file `.bat` (karena file diunduh dari internet), klik **More info** →
> **Run anyway**. Ini normal untuk skrip yang belum ditandatangani.

Saat pertama kali membuka kamera selfie, browser akan meminta izin kamera —
pilih **Allow** (izinkan).

### Menjalankan lewat terminal (opsional)

```powershell
cd C:\nikahku
docker compose -f docker-compose.prod.yml up -d --build
```

Atau untuk menu interaktif:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\nikahku.ps1
```

---

## 6. Memastikan aplikasi berjalan

- Browser menampilkan landing **nikahKu** di <http://localhost:5173>.
- Cek kesehatan backend di <http://localhost:5000/api/health> — harus muncul
  JSON `{"status":"Backend is running","supabase":true}`.
- Cek status container:

  ```powershell
  docker compose -f docker-compose.prod.yml ps
  ```

  Ketiga layanan (`face-service`, `backend`, `frontend`) berstatus
  **healthy/running**.

- Coba login dengan akun yang terdaftar atau buat acara baru, lalu buka
  halaman registrasi tamu untuk menguji kamera selfie.

---

## 7. Menghentikan & menjalankan lagi

- **Hentikan:** klik dua kali **`HENTIKAN-NIKAHKU.bat`**
  (setara `docker compose -f docker-compose.prod.yml down`).
  Container dihapus, tetapi image dan data Supabase tetap aman.
- **Jalankan lagi:** klik dua kali `JALANKAN-NIKAHKU.bat`. Tanpa perubahan
  kode, build memakai cache sehingga cepat.
- Selama aplikasi dipakai, **PC harus menyala** dan Docker Desktop harus
  berjalan. Container memakai kebijakan `restart: unless-stopped`, jadi
  otomatis hidup kembali saat Docker Desktop dinyalakan.

---

## 8. Memperbarui aplikasi

```powershell
cd C:\nikahku
```

1. Klik dua kali `HENTIKAN-NIKAHKU.bat`.
2. `git pull` untuk mengambil perubahan terbaru (file `.env` tidak tersentuh).
3. Klik dua kali `JALANKAN-NIKAHKU.bat` — image frontend/backend dibangun
   ulang otomatis (`--build`).

---

## 9. Port bentrok (mis. 5173 atau 5000 sudah dipakai aplikasi lain)

Default: frontend `5173`, backend `5000` (keduanya hanya di `127.0.0.1`).

Cek pemakai port di PowerShell:

```powershell
netstat -ano | findstr :5173
netstat -ano | findstr :5000
```

Tutup aplikasi yang memakai port tersebut, atau pakai port lain lewat
PowerShell (berlaku hanya di jendela itu):

```powershell
cd C:\nikahku
$env:NIKAHKU_FRONTEND_PORT = "15173"
$env:NIKAHKU_BACKEND_PORT = "15000"
.\JALANKAN-NIKAHKU.bat
```

Alamat aplikasi menjadi <http://localhost:15173>. Frontend dibangun ulang
dengan alamat backend yang baru karena skrip selalu memakai `--build`.
Untuk mengembalikan ke default, tutup jendela PowerShell tersebut.

---

## Troubleshooting

### Docker Desktop tidak mau jalan / `docker info` gagal

- Buka Docker Desktop secara manual, tunggu sampai **Engine running**,
  lalu jalankan lagi skrip.
- Pastikan WSL2 aktif. Di PowerShell **sebagai Administrator**:

  ```powershell
  wsl --install
  wsl --update
  wsl --status
  ```

  Restart Windows setelah `wsl --install`.
- Pastikan virtualisasi aktif di BIOS/UEFI (AMD-V / Intel VT-x) dan fitur
  Windows **Virtual Machine Platform** serta **Windows Subsystem for Linux**
  tercentang di *Turn Windows features on or off*.
- Jika Docker Desktop menampilkan pesan error WSL, buka
  *Settings → Resources → WSL Integration* dan aktifkan distro yang dipakai.

### Build pertama gagal / lambat / koneksi terputus

- Build pertama butuh internet stabil untuk mengunduh dependensi dan model
  wajah (± 243 MB). Ulangi `JALANKAN-NIKAHKU.bat` — lapisan yang sudah
  berhasil di-cache tidak perlu diunduh lagi.
- Pastikan ruang disk cukup (± 15 GB bebas).
- Bila memakai VPN/proxy kantor yang memblokir, coba jaringan lain.

### Muncul pesan `.env belum lengkap`

- Isi `backend/.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) dan
  `frontend/.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), lalu
  simpan dan jalankan lagi. Jangan biarkan nilai contoh dari `.env.example`.

### Aplikasi terbuka tetapi login/data gagal

- Pastikan PC terhubung internet (Supabase adalah layanan cloud).
- Periksa kembali kunci di `.env` — `SUPABASE_SERVICE_ROLE_KEY` di backend
  dan `VITE_SUPABASE_ANON_KEY` di frontend harus dari proyek Supabase yang
  sama.
- Cek <http://localhost:5000/api/health>; bila `supabase` bernilai `false`,
  kunci backend tidak terbaca.

### Kamera selfie tidak muncul

- Gunakan alamat **http://localhost:5173** (bukan IP LAN) dan browser
  modern (Chrome, Edge, atau Firefox). Browser hanya mengizinkan kamera
  pada `localhost` atau HTTPS.
- Klik ikon kamera/gembok di kolom alamat browser → izinkan kamera, lalu
  muat ulang halaman.
- Pastikan kamera tidak sedang dipakai aplikasi lain dan izin kamera aktif
  di *Windows Settings → Privacy & security → Camera*.

### Melihat log untuk diagnosis

```powershell
cd C:\nikahku
docker compose -f docker-compose.prod.yml logs --tail 100 -f
```

Tekan `Ctrl+C` untuk berhenti mengikuti log. Log per layanan:
`docker compose -f docker-compose.prod.yml logs -f backend` (atau
`frontend` / `face-service`).

### Reset total (build ulang dari awal)

```powershell
cd C:\nikahku
docker compose -f docker-compose.prod.yml down --rmi all
```

Lalu jalankan `JALANKAN-NIKAHKU.bat` lagi (butuh internet untuk build ulang).
Data di Supabase tidak terhapus oleh perintah ini.

---

## Keamanan

- Port aplikasi hanya diikat ke `127.0.0.1` (localhost) — tidak terbuka ke
  Wi-Fi/LAN lain.
- `backend/.env` berisi `SUPABASE_SERVICE_ROLE_KEY` (rahasia penuh). Jangan
  di-commit, jangan dikirim lewat grup publik, dan jangan dibagikan ke tamu.
- `frontend/.env` hanya berisi kunci publik (`VITE_SUPABASE_ANON_KEY`),
  tetapi tetap jangan di-commit.

---

## Checklist singkat untuk klien

- [ ] Docker Desktop terpasang dan berstatus **Engine running**.
- [ ] Folder proyek ada di `C:\nikahku` (bukan OneDrive/drive jaringan).
- [ ] `backend\.env` dan `frontend\.env` sudah disalin dan terisi.
- [ ] Klik dua kali `JALANKAN-NIKAHKU.bat`, tunggu build pertama selesai.
- [ ] Browser terbuka di <http://localhost:5173> dan landing nikahKu tampil.
- [ ] Login berhasil; halaman registrasi tamu bisa mengakses kamera.
- [ ] Bila selesai, klik dua kali `HENTIKAN-NIKAHKU.bat`.
