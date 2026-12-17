require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const multer = require('multer');
const sharp = require('sharp');
// waitUntil: memberi tahu Vercel agar fungsi tetap berjalan setelah respons
// dikirim. Tanpa ini, penyimpanan foto & thumbnail di latar belakang bisa
// dibekukan di tengah jalan. Di luar Vercel paket ini tetap aman
// (hanya meneruskan promise-nya).
const { waitUntil } = require('@vercel/functions');

const app = express();
const PORT = process.env.PORT || 5000;

// ==========================================
// MIDDLEWARE & INISIALISASI
// ==========================================
app.use(cors());
app.use(express.json());

// Wajib JWT pengguna yang valid. Dipakai endpoint yang dulu hanya bisa
// diakses via localhost — setelah backend di-deploy publik ke Vercel,
// siapa pun boleh menghantamnya, jadi autentikasi tidak lagi opsional.
async function requireAuth(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
        return res.status(401).json({ error: 'Sesi tidak valid, silakan masuk lagi.' });
    }
    req.user = data.user;
    next();
}

// Konfigurasi multer untuk menyimpan file sementara di memori (RAM)
const upload = multer({ storage: multer.memoryStorage() });

// Inisialisasi Supabase Client (Service Role Key untuk akses penuh bypass RLS)
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ==========================================
// ENDPOINT: HEALTH CHECK
// ==========================================
app.get('/api/health', (req, res) => {
    res.json({ status: 'Backend is running', supabase: !!supabase });
});

// ==========================================
// ENDPOINT: MEMBUAT ACARA (PEMILIK ACARA)
// ==========================================
// Membuat acara dan sistem menghasilkan kode unik secara otomatis[cite: 6, 43]
app.post('/api/events', requireAuth, async (req, res) => {
    // Pemilik diambil dari JWT — bukan dari body (mencegah membuat acara
    // atas nama orang lain)
    const owner_id = req.user.id;
    const { name, event_date } = req.body;

    // Sistem membuat otomatis kode tamu dan kode referral fotografer yang unik[cite: 6]
    const guest_code = Math.random().toString(36).substring(2, 8).toUpperCase();
    const photographer_code = Math.random().toString(36).substring(2, 8).toUpperCase();

    const { data, error } = await supabase
        .from('events')
        .insert([{ owner_id, name, event_date, guest_code, photographer_code }])
        .select()
        .single();

    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Acara berhasil dibuat', data });
});

// ==========================================
// ENDPOINT: MENGHAPUS ACARA (PEMILIK ACARA)
// ==========================================
// Tidak ada policy DELETE di tabel events (RLS), jadi penghapusan lewat
// backend dengan service_role. Wajib JWT pemilik: baris events harus
// dimiliki oleh pengguna yang JWT-nya valid.
app.delete('/api/events/:id', async (req, res) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Token wajib dikirim' });

    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) {
        return res.status(401).json({ error: 'Sesi tidak valid, silakan masuk lagi.' });
    }
    const uid = userData.user.id;

    const { data: event, error: eventError } = await supabase
        .from('events')
        .select('id, owner_id, name')
        .eq('id', req.params.id)
        .single();
    if (eventError || !event) return res.status(404).json({ error: 'Acara tidak ditemukan.' });
    if (event.owner_id !== uid) {
        return res.status(403).json({ error: 'Hanya pemilik acara yang bisa menghapus acara ini.' });
    }

    // Bersihkan file di storage (best effort): prefix folder = id acara
    for (const bucket of ['event-photos', 'guest-selfies']) {
        try {
            const { data: files } = await supabase.storage.from(bucket).list(event.id);
            if (files && files.length > 0) {
                await supabase.storage.from(bucket).remove(files.map((f) => `${event.id}/${f.name}`));
            }
        } catch (err) {
            console.error(`Gagal membersihkan bucket ${bucket}:`, err.message);
        }
    }

    // Tamu, foto, relasi fotografer, dan hasil match ikut terhapus
    // (foreign key on delete cascade) — lihat database/schema.sql
    const { error: deleteError } = await supabase.from('events').delete().eq('id', event.id);
    if (deleteError) return res.status(500).json({ error: deleteError.message });

    res.json({ message: `Acara "${event.name}" beserta seluruh datanya dihapus.` });
});

// ==========================================
// ENDPOINT: REGISTRASI TAMU
// ==========================================
// Tamu mendaftar dengan nama + selfie. Selfie disimpan sebagai foto
// identitas di bucket privat — TIDAK diubah menjadi vektor/biometrik dan
// tidak dipakai untuk pencocokan otomatis. Tamu menerima tautan galeri
// pribadi lewat access_token.
app.post('/api/guests/register', upload.single('selfie'), async (req, res) => {
    const { guest_code, name } = req.body;
    const file = req.file;

    if (!file) return res.status(400).json({ error: 'Selfie wajib diunggah' });

    try {
        // 1. Validasi kode tamu yang dimasukkan
        const { data: event, error: eventError } = await supabase
            .from('events')
            .select('id')
            .eq('guest_code', guest_code)
            .single();

        if (eventError || !event) {
            return res.status(404).json({ error: 'Kode tamu tidak valid' });
        }

        // 2. Simpan selfie ke Supabase Storage (bucket privat 'guest-selfies')
        const filePath = `${event.id}/${Date.now()}_${file.originalname}`;
        const { error: uploadError } = await supabase.storage
            .from('guest-selfies')
            .upload(filePath, file.buffer, { contentType: file.mimetype });

        if (uploadError) throw uploadError;

        // 3. Buat token akses pribadi untuk tamu membuka galerinya nanti[cite: 11]
        const access_token = Math.random().toString(36).substring(2) + Date.now().toString(36);

        // 4. Simpan data tamu ke tabel guests dan catat waktu persetujuan (consent_at)[cite: 18]
        const { data: guest, error: guestError } = await supabase
            .from('guests')
            .insert([{
                event_id: event.id,
                name,
                access_token,
                consent_at: new Date().toISOString()
            }])
            .select().single();

        if (guestError) throw guestError;

        // Berhasil dan tautan pribadi diberikan[cite: 15]
        res.json({
            message: 'Registrasi berhasil',
            access_token,
            gallery_url: `/gallery?token=${access_token}`
        });

    } catch (error) {
        console.error('Registrasi tamu gagal:', error.message);
        res.status(500).json({ error: 'Registrasi gagal. Silakan coba lagi.' });
    }
});

// ==========================================
// ENDPOINT: FOTOGRAFER MENGUNGGAH FOTO ACARA
// ==========================================
// Koordinat wajah (opsional) datang dari browser fotografer — hasil deteksi
// Haar cascade klasik di frontend/src/utils/faceDetect.js. Backend hanya
// membuat thumbnail crop dengan sharp, tanpa AI dan tanpa face-service.
// multer memakai upload.fields karena ada dua field: 'photos' dan 'faces'.
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

// Satu wajah (kotak deteksi) -> thumbnail square 320 px untuk galeri tamu.
async function cropFaceThumb(buffer, box) {
    const meta = await sharp(buffer).metadata();
    const iw = meta.width || 0;
    const ih = meta.height || 0;
    if (!iw || !ih) throw new Error('Gambar tidak valid');

    const w = clampInt(box.w, 1, iw);
    const h = clampInt(box.h, 1, ih);
    const x = clampInt(box.x, 0, iw - w);
    const y = clampInt(box.y, 0, ih - h);

    // Kotak persegi sedikit lebih besar supaya wajah tidak terpotong,
    // lalu di-crop agar pas dengan tile persegi di galeri.
    const side = clampInt(Math.max(w, h) * 1.3, 1, Math.min(iw, ih));
    const left = clampInt(x + w / 2 - side / 2, 0, iw - side);
    const top = clampInt(y + h / 2 - side / 2, 0, ih - side);

    return sharp(buffer)
        .extract({ left, top, width: side, height: side })
        .resize(320, 320, { fit: 'cover' })
        .jpeg({ quality: 78 })
        .toBuffer();
}

// Foto utuh (tanpa wajah terdeteksi) -> thumbnail 480 px.
async function wholePhotoThumb(buffer) {
    return sharp(buffer)
        .resize(480, 480, { fit: 'cover', position: 'attention' })
        .jpeg({ quality: 75 })
        .toBuffer();
}

// requireAuth dipasang SEBELUM multer supaya unggahan tanpa JWT langsung ditolak
app.post('/api/photos/upload', requireAuth, upload.fields([
    { name: 'photos', maxCount: 50 },
    { name: 'faces', maxCount: 1 },
]), async (req, res) => {
    const files = (req.files && req.files.photos) || [];
    const { event_id } = req.body;
    const uploader_id = req.user.id; // dari JWT, bukan dari body

    if (!files || files.length === 0) {
        return res.status(400).json({ error: 'Tidak ada foto yang diunggah' });
    }
    if (!event_id) {
        return res.status(400).json({ error: 'Acara belum dipilih' });
    }

    // JSON berisi koordinat wajah per foto: [{ i, boxes: [{x,y,w,h}] }]
    let facesMeta = [];
    try {
        facesMeta = JSON.parse(req.body.faces || '[]');
    } catch {
        facesMeta = [];
    }

    // Respon segera dikembalikan agar fotografer tidak menunggu lama;
    // penyimpanan & pembuatan thumbnail berjalan di latar belakang.
    res.json({ message: 'Foto diterima, sedang disimpan', total: files.length });

    // Dibungkus waitUntil: Vercel boleh memotong eksekusi begitu respons
    // terkirim, kecuali pekerjaan ini dijanjikan.
    waitUntil((async () => {
        try {
            // 1. Simpan semua foto ke Storage (paralel per kumpulan kecil)
            const saved = new Array(files.length);
            const CHUNK = 8;
            for (let start = 0; start < files.length; start += CHUNK) {
                await Promise.all(files.slice(start, start + CHUNK).map(async (file, k) => {
                    const i = start + k;
                    const filePath = `${event_id}/${Date.now()}_${i}_${file.originalname}`;
                    const { error } = await supabase.storage
                        .from('event-photos')
                        .upload(filePath, file.buffer, { contentType: file.mimetype });
                    if (!error) saved[i] = { i, filePath, file };
                }));
            }
            const uploaded = saved.filter(Boolean);
            if (uploaded.length === 0) {
                console.error('Semua unggahan foto ke Storage gagal.');
                return;
            }

            // 2. Catat semua foto sekaligus di tabel photos (belum selesai)
            const { data: photoRows, error: insertError } = await supabase
                .from('photos')
                .insert(uploaded.map((s) => ({
                    event_id,
                    uploaded_by: uploader_id,
                    photo_path: s.filePath,
                    processed: false,
                })))
                .select('id, photo_path');

            if (insertError) {
                console.error('Gagal mencatat foto:', insertError.message);
                return;
            }
            const idByPath = {};
            photoRows.forEach((r) => { idByPath[r.photo_path] = r.id; });

            // 3. Buat thumbnail: crop wajah bila ada, foto utuh bila tidak
            const faceRows = [];
            const doneIds = [];
            for (const s of uploaded) {
                const photoId = idByPath[s.filePath];
                if (!photoId) continue;
                doneIds.push(photoId);

                const meta = facesMeta.find((m) => m && m.i === s.i);
                const boxes = meta && Array.isArray(meta.boxes) ? meta.boxes : [];
                try {
                    if (boxes.length > 0) {
                        for (let k = 0; k < boxes.length; k++) {
                            const thumbPath = `${event_id}/${photoId}_f${k}.jpg`;
                            const thumb = await cropFaceThumb(s.file.buffer, boxes[k]);
                            const { error } = await supabase.storage.from('event-photos')
                                .upload(thumbPath, thumb, { contentType: 'image/jpeg' });
                            if (!error) faceRows.push({ photo_id: photoId, image_path: thumbPath, kind: 'face' });
                        }
                    } else {
                        const thumbPath = `${event_id}/${photoId}_f0.jpg`;
                        const thumb = await wholePhotoThumb(s.file.buffer);
                        const { error } = await supabase.storage.from('event-photos')
                            .upload(thumbPath, thumb, { contentType: 'image/jpeg' });
                        if (!error) faceRows.push({ photo_id: photoId, image_path: thumbPath, kind: 'photo' });
                    }
                } catch (err) {
                    console.error(`Gagal membuat thumbnail ${s.file.originalname}:`, err.message);
                }
            }

            // 4. Simpan daftar thumbnail di tabel photo_faces.
            //    Bila tabel belum ada, jalankan database/migrasi-tanpa-ai.sql
            //    di SQL Editor Supabase (foto tetap tersimpan; galeri tamu
            //    otomatis memakai foto utuh sebagai cadangan).
            if (faceRows.length > 0) {
                const { error: faceError } = await supabase.from('photo_faces').insert(faceRows);
                if (faceError) {
                    console.error('photo_faces gagal disimpan — jalankan database/migrasi-tanpa-ai.sql di SQL Editor Supabase:', faceError.message);
                }
            }

            // 5. Tandai foto selesai diproses
            if (doneIds.length > 0) {
                await supabase.from('photos').update({ processed: true }).in('id', doneIds);
            }
            console.log(`Batch selesai: ${uploaded.length}/${files.length} foto, ${faceRows.length} thumbnail.`);
        } catch (error) {
            console.error('Gagal memproses batch unggahan:', error.message);
        }
    })());
});

// ==========================================
// ENDPOINT: TAMU MEMILIH / MENGGELUARKAN FOTO
// ==========================================
// Pencocokan sepenuhnya dipilih oleh tamu sendiri (tanpa AI): tamu mengklik
// crop wajahnya di galeri, lalu baris masuk ke photo_matches. Autentikasi
// memakai access_token galeri (bukan JWT) karena tamu tidak punya akun.
async function guestFromToken(token) {
    if (!token) return null;
    const { data } = await supabase
        .from('guests')
        .select('id, event_id')
        .eq('access_token', token)
        .maybeSingle();
    return data || null;
}

async function photoInGuestEvent(photoId, guest) {
    if (!photoId) return null;
    const { data } = await supabase
        .from('photos')
        .select('id, event_id')
        .eq('id', photoId)
        .maybeSingle();
    if (!data || data.event_id !== guest.event_id) return null;
    return data;
}

// Pilih foto → tampil di galeri tamu
app.post('/api/gallery/claim', async (req, res) => {
    const { token, photo_id } = req.body || {};
    const guest = await guestFromToken(token);
    if (!guest) return res.status(401).json({ error: 'Tautan galeri tidak valid.' });

    const photo = await photoInGuestEvent(photo_id, guest);
    if (!photo) return res.status(404).json({ error: 'Foto tidak ditemukan.' });

    const { error } = await supabase
        .from('photo_matches')
        .insert([{ photo_id: photo.id, guest_id: guest.id, similarity: 1 }]);
    // 23505 = sudah dipilih sebelumnya (unique photo_id + guest_id) → bukan galat
    if (error && error.code !== '23505') {
        return res.status(500).json({ error: 'Gagal menyimpan pilihan foto.' });
    }
    res.json({ message: 'Foto ditambahkan ke galeri Anda.' });
});

// Keluarkan foto dari galeri tamu (pilihan bisa dibatalkan)
app.delete('/api/gallery/claim', async (req, res) => {
    const { token, photo_id } = req.body || {};
    const guest = await guestFromToken(token);
    if (!guest) return res.status(401).json({ error: 'Tautan galeri tidak valid.' });

    const photo = await photoInGuestEvent(photo_id, guest);
    if (!photo) return res.status(404).json({ error: 'Foto tidak ditemukan.' });

    const { data, error } = await supabase
        .from('photo_matches')
        .delete()
        .eq('photo_id', photo.id)
        .eq('guest_id', guest.id)
        .select('id');
    if (error) return res.status(500).json({ error: 'Gagal mengeluarkan foto.' });
    if (!data || data.length === 0) {
        return res.status(404).json({ error: 'Foto belum ada di galeri Anda.' });
    }
    res.json({ message: 'Foto dikeluarkan dari galeri Anda.' });
});

// ==========================================
// ENDPOINT: PASTIKAN PROFIL USER ADA (FALLBACK REGISTRASI)
// ==========================================
// Registrasi awalnya INSERT ke tabel profiles langsung dari klien. Jika email
// konfirmasi aktif, signUp tidak mengembalikan sesi -> INSERT berjalan sebagai
// role anon yang sering tidak punya hak INSERT -> "Permission denied for table
// profiles". Endpoint ini memakai service_role (melewati RLS & GRANT) dan hanya
// boleh dipanggil oleh user yang JWT-nya valid.
app.post('/api/profiles/ensure', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Token wajib dikirim' });

    // Validasi JWT user ke Supabase Auth (bukan sekadar decode)
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) {
        return res.status(401).json({ error: 'Sesi tidak valid, silakan masuk lagi.' });
    }
    const uid = userData.user.id;

    const allowedRoles = ['admin', 'fotografer', 'pemilik_acara'];
    const role = allowedRoles.includes(req.body?.role) ? req.body.role : 'pemilik_acara';
    const fullName = typeof req.body?.full_name === 'string' && req.body.full_name.trim()
        ? req.body.full_name.trim()
        : null;

    // Jangan menimpa profil yang sudah ada (registrasi ganda / race)
    const { data: existing } = await supabase
        .from('profiles')
        .select('id, role, full_name')
        .eq('id', uid)
        .maybeSingle();
    if (existing) return res.json({ message: 'Profil sudah ada', data: existing });

    const { data, error } = await supabase
        .from('profiles')
        .insert([{ id: uid, role, full_name: fullName }])
        .select('id, role, full_name')
        .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ message: 'Profil dibuat', data });
});

// ==========================================
// JALANKAN SERVER
// ==========================================
app.listen(PORT, () => {
    console.log(`Backend berjalan di http://localhost:${PORT}`);
});
