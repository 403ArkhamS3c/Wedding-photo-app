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

// Konfigurasi multer untuk menyimpan file sementara di memori (RAM).
// fileSize4 MB per berkas meniru kenyataan di Vercel (badan request
// maksimum 4,5 MB) supaya pesan galat jelas, bukan 413 halaman bawaan.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024 },
});

// Inisialisasi Supabase Client (Service Role Key untuk akses penuh bypass RLS)
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Wajib admin — dipasang SETELAH requireAuth; peran dibaca dari tabel
// profiles (bukan metadata yang bisa diubah pengguna).
async function requireAdmin(req, res, next) {
    const { data: profile, error } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', req.user.id)
        .maybeSingle();
    if (error || profile?.role !== 'admin') {
        return res.status(403).json({ error: 'Akses khusus admin.' });
    }
    next();
}

// ==========================================
// FACE-SERVICE (DeepFace) — MODE LOKAL
// ==========================================
// Pencocokan wajah memakai DeepFace (ArcFace + RetinaFace) lewat service
// Python di folder face-service — service ini HANYA dijalankan di mesin
// lokal (tidak di-deploy). Env FACE_SERVICE_URL tidak di-set di Vercel,
// jadi produksi otomatis memakai jalur pemilihan manual seperti biasa.
//
// Kunci keselamatan: face-service TIDAK PERNAH menggagalkan unggahan/
// registrasi. Bila tidak terjangkau (belum dijalankan, timeout, error),
// pekerjaan dilewati dan fitur manual tetap berfungsi.
const FACE_SERVICE_URL = (process.env.FACE_SERVICE_URL || '').replace(/\/+$/, '');
const MATCH_THRESHOLD = parseFloat(process.env.MATCH_THRESHOLD || '0.68');

// Kirim satu berkas ke endpoint face-service. Mengembalikan:
//   { ok: true,  data }                 — respons JSON sukses
//   { ok: false, http, detail }         — service hidup tapi menolak (4xx/5xx)
//   { ok: false, network: true, detail }— service tidak terjangkau/timeout
async function callFaceService(path, fieldName, buffer, filename, timeoutMs = 30000) {
    if (!FACE_SERVICE_URL) return { ok: false, network: true, detail: 'FACE_SERVICE_URL tidak diset' };
    const form = new FormData();
    form.append(fieldName, new Blob([buffer]), filename);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const resp = await fetch(`${FACE_SERVICE_URL}${path}`, {
            method: 'POST',
            body: form,
            signal: ctrl.signal,
        });
        const text = await resp.text();
        let data = null;
        try { data = JSON.parse(text); } catch { /* bukan JSON — abaikan */ }
        if (!resp.ok) {
            return { ok: false, http: resp.status, detail: (data && data.detail) || `HTTP ${resp.status}` };
        }
        return { ok: true, data };
    } catch (err) {
        const detail = err && err.name === 'AbortError' ? `timeout ${timeoutMs} ms` : (err.message || String(err));
        return { ok: false, network: true, detail };
    } finally {
        clearTimeout(timer);
    }
}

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
// ENDPOINT: FOTOGRAFER GABUNG ACARA (KODE REFERRAL)
// ==========================================
// RLS events hanya mengizinkan SELECT baris acara kepada pemilik atau
// fotografer yang SUDAH join — jadi fotografer baru tidak bisa mencari
// acara lewat kode dari browser (selalu "tidak ditemukan" walau kodenya
// benar). Pencarian & pendaftaran dipindah ke backend (service_role).
app.post('/api/events/join', requireAuth, async (req, res) => {
    const photographer_id = req.user.id;
    const code = String(req.body?.code || '').trim().toUpperCase();

    if (!code) return res.status(400).json({ error: 'Kode referral masih kosong.' });

    // Cari acara berdasarkan kode referral fotografer
    const { data: event, error: eventError } = await supabase
        .from('events')
        .select('id, name')
        .eq('photographer_code', code)
        .single();

    if (eventError || !event) {
        return res.status(404).json({ error: 'Kode referral tidak valid atau tidak ditemukan.' });
    }

    // Catat keanggotaan (unique constraint -> 23505 bila sudah pernah join)
    const { error: joinError } = await supabase
        .from('event_photographers')
        .insert([{ event_id: event.id, photographer_id }]);

    if (joinError) {
        if (joinError.code === '23505') {
            return res.status(409).json({ error: 'Anda sudah bergabung dalam acara ini.' });
        }
        return res.status(400).json({ error: joinError.message });
    }

    res.json({ message: `Berhasil bergabung ke acara "${event.name}".`, data: event });
});

// ==========================================
// ENDPOINT: MENGHAPUS ACARA (PEMILIK ACARA)
// ==========================================
// Tidak ada policy DELETE di tabel events (RLS), jadi penghapusan lewat
// backend dengan service_role. Wajib JWT pemilik: baris events harus
// dimiliki oleh pengguna yang JWT-nya valid.
// Bersihkan seluruh file milik acara di Storage (best effort).
// Prefix folder di kedua bucket = id acara.
async function removeEventStorage(eventId) {
    for (const bucket of ['event-photos', 'guest-selfies']) {
        try {
            const { data: files } = await supabase.storage.from(bucket).list(eventId);
            if (files && files.length > 0) {
                await supabase.storage.from(bucket).remove(files.map((f) => `${eventId}/${f.name}`));
            }
        } catch (err) {
            console.error(`Gagal membersihkan bucket ${bucket}:`, err.message);
        }
    }
}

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

    await removeEventStorage(event.id);

    // Tamu, foto, relasi fotografer, dan hasil match ikut terhapus
    // (foreign key on delete cascade) — lihat database/schema.sql
    const { error: deleteError } = await supabase.from('events').delete().eq('id', event.id);
    if (deleteError) return res.status(500).json({ error: deleteError.message });

    res.json({ message: `Acara "${event.name}" beserta seluruh datanya dihapus.` });
});

// ==========================================
// ENDPOINT: PRATINJAU ACARA (HALAMAN REGISTRASI TAMU)
// ==========================================
// Halaman /tamu/:kode perlu tahu nama acara dan apakah fotografer sudah
// mengunggah foto, agar bisa menampilkan grid foto acara (bila ada) atau
// mendorong tamu mengunggah foto pertama (bila belum). Publik seperti
// registrasi — cukup kode tamu yang dibagikan. Endpoint ini HANYA membaca;
// tidak pernah menulis maupun menghapus apa pun.

// Info acara untuk halaman registrasi tamu: nama + ada/tidaknya foto.
// SENGAJA tanpa URL foto — foto acara baru boleh tampil setelah wajah
// tamu melewati pencocokan (matched_photos / galeri bertoken).
app.get('/api/guests/event-preview', async (req, res) => {
    const code = String(req.query.code || '').trim();
    if (!code) return res.status(400).json({ error: 'Kode tamu wajib diisi' });

    const { data: event, error: eventError } = await supabase
        .from('events')
        .select('id, name')
        .eq('guest_code', code)
        .single();
    if (eventError || !event) return res.status(404).json({ error: 'Kode tamu tidak valid' });

    const { count } = await supabase
        .from('photos')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', event.id);

    res.json({ name: event.name, has_photos: (count || 0) > 0 });
});

// ==========================================
// ENDPOINT: REGISTRASI TAMU
// ==========================================
// Tamu mendaftar dengan nama + minimal satu berkas gambar: selfie ATAU
// foto acara (boleh keduanya). Selfie disimpan sebagai foto identitas di
// bucket privat; pada mode lokal (FACE_SERVICE_URL di-set) selfie juga
// diekstrak menjadi vektor embedding oleh face-service dan disimpan di
// guest_faces untuk pencocokan otomatis. Foto acara tamu masuk bucket
// event-photos + tabel photos dengan uploaded_by = NULL sehingga langsung
// tampil di galeri acara — dengan jaminan tidak pernah menimpa foto yang
// sudah ada (nama berkas unik, tanpa panggilan hapus/overwrite).
// Tamu menerima tautan galeri pribadi lewat access_token.
app.post('/api/guests/register', upload.fields([
    { name: 'selfie', maxCount: 1 },
    { name: 'photo', maxCount: 5 },
]), async (req, res) => {
    const { guest_code, name } = req.body;
    const selfie = (req.files && req.files.selfie && req.files.selfie[0]) || null;
    const guestPhotos = (req.files && req.files.photo) || [];

    if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Nama lengkap wajib diisi' });
    }
    if (!selfie && guestPhotos.length === 0) {
        return res.status(400).json({ error: 'Selfie atau foto wajib diunggah' });
    }
    if (guestPhotos.length > 5) {
        return res.status(400).json({ error: 'Maksimal 5 foto per pendaftaran' });
    }

    try {
        // 1. Validasi kode tamu yang dimasukkan
        const { data: event, error: eventError } = await supabase
            .from('events')
            .select('id, name')
            .eq('guest_code', guest_code)
            .single();

        if (eventError || !event) {
            return res.status(404).json({ error: 'Kode tamu tidak valid' });
        }

        // 1b. Jumlah foto acara yang sudah ada — menentukan apakah selfie
        //     tamu (tanpa foto lain) ikut dijadikan foto acara pertama.
        const { count: photoCount } = await supabase
            .from('photos')
            .select('id', { count: 'exact', head: true })
            .eq('event_id', event.id);

        // 2. (Mode lokal) Ekstraksi embedding wajah lewat face-service
        //    (POST /encode → DeepFace ArcFace). Dijalankan SEBELUM menulis
        //    data apa pun supaya selfie buram/tanpa wajah bisa ditolak di
        //    sini tanpa meninggalkan baris tamu setengah jadi.
        //    Bila service tidak terjangkau → lanjut TANPA embedding
        //    (pencocokan manual tetap tersedia); unggahan tidak gagal.
        let embedding = null;
        if (selfie && FACE_SERVICE_URL) {
            const enc = await callFaceService('/encode', 'selfie', selfie.buffer, selfie.originalname, 60000);
            if (enc.ok && enc.data && Array.isArray(enc.data.embedding)) {
                embedding = enc.data.embedding;
            } else if (enc.http >= 400 && enc.http < 500) {
                // Service hidup dan menolak kualitas selfie (blurry /
                // too_dark / no_face) — minta tamu mengambil ulang.
                return res.status(enc.http).json({ error: enc.detail });
            } else {
                console.warn('Registrasi lanjut tanpa embedding (face-service tidak terjangkau):', enc.detail);
            }
        }

        // 3. Simpan selfie ke Supabase Storage (bucket privat 'guest-selfies')
        let filePath = null;
        if (selfie) {
            filePath = `${event.id}/${Date.now()}_${selfie.originalname}`;
            const { error: uploadError } = await supabase.storage
                .from('guest-selfies')
                .upload(filePath, selfie.buffer, { contentType: selfie.mimetype });

            if (uploadError) throw uploadError;
        }

        // 4. Buat token akses pribadi untuk tamu membuka galerinya nanti[cite: 11]
        const access_token = Math.random().toString(36).substring(2) + Date.now().toString(36);

        // 5. Simpan data tamu ke tabel guests dan catat waktu persetujuan (consent_at)[cite: 18]
        const { data: guest, error: guestError } = await supabase
            .from('guests')
            .insert([{
                event_id: event.id,
                name: String(name).trim(),
                access_token,
                consent_at: new Date().toISOString()
            }])
            .select().single();

        if (guestError) throw guestError;

        // 6. (Mode lokal) Simpan vektor wajah ke guest_faces (pgvector).
        //    Best effort: bila tabel belum ada (migrasi belum dijalankan)
        //    registrasi TETAP sukses — hanya pencocokan otomatisnya yang
        //    menunggu migrasi database/migrasi-face-recognition.sql.
        let matchedPhotos = [];
        if (embedding && filePath) {
            const { error: faceError } = await supabase
                .from('guest_faces')
                .insert([{
                    guest_id: guest.id,
                    selfie_path: filePath,
                    embedding: `[${embedding}]`,
                }]);
            if (faceError) {
                console.warn('guest_faces gagal disimpan — jalankan database/migrasi-embedding-foto.sql di SQL Editor Supabase:', faceError.message);
            }

            // 6b. Cocokkan embedding tamu baru ke seluruh embedding wajah
            //     pada foto acara ini (pgvector, sekali query). Hasilnya
            //     ditulis ke photo_matches — foto lama langsung masuk galeri
            //     tamu tanpa perlu diproses ulang.
            try {
                const { data: matched, error: matchErr } = await supabase.rpc('match_photo_faces', {
                    query_embedding: `[${embedding}]`,
                    match_event_id: event.id,
                    match_threshold: MATCH_THRESHOLD,
                });
                if (matchErr) {
                    console.warn('match_photo_faces gagal — jalankan database/migrasi-embedding-foto.sql di SQL Editor Supabase:', matchErr.message);
                } else if (Array.isArray(matched) && matched.length > 0) {
                    // Ambil similarity tertinggi per foto (satu foto bisa
                    // berisi beberapa wajah yang mirip).
                    const best = new Map();
                    for (const m of matched) {
                        if (!best.has(m.photo_id) || best.get(m.photo_id) < m.similarity) {
                            best.set(m.photo_id, m.similarity);
                        }
                    }
                    const rows = [...best.entries()].map(([photo_id, similarity]) => ({
                        photo_id,
                        guest_id: guest.id,
                        similarity,
                    }));
                    const { error: insErr } = await supabase
                        .from('photo_matches')
                        .upsert(rows, { onConflict: 'photo_id,guest_id', ignoreDuplicates: true });
                    if (insErr) {
                        console.error('photo_matches (auto) gagal disimpan:', insErr.message);
                    } else {
                        // Ambil URL foto yang cocok untuk ditampilkan langsung
                        // di halaman pendaftaran (bagian "Pendaftaran Berhasil").
                        const { data: photoRows } = await supabase
                            .from('photos')
                            .select('id, photo_path')
                            .in('id', [...best.keys()]);
                        matchedPhotos = (photoRows || []).map((p) => ({
                            id: p.id,
                            url: supabase.storage.from('event-photos').getPublicUrl(p.photo_path).data.publicUrl,
                        }));
                    }
                }
            } catch (err) {
                console.warn('Pencocokan tamu → foto gagal (lanjut tanpa hasil otomatis):', err.message);
            }
        }

        // 7. Foto acara dari tamu → bucket event-photos + tabel photos.
        //    ANTI-TIMPA (jaminan eksplisit):
        //      • nama berkas selalu unik (`guest_<waktu>_<acak>_nama`) —
        //        tidak pernah memakai nama yang sudah ada di storage;
        //      • endpoint ini tidak memanggil remove/overwrite apa pun;
        //      • baris photos milik fotografer tidak disentuh — foto tamu
        //        dan foto fotografer hidup berdampingan.
        //    uploaded_by = NULL menandai "milik tamu" tanpa migrasi skema.
        //    Bila fotografer belum mengunggah foto sama sekali (photoCount
        //    0) dan tamu tidak membawa foto lain, selfie-nya ikut dijadikan
        //    foto acara pertama agar galeri tetap terisi.
        let addedPhotos = 0;
        const galleryFiles = guestPhotos.length > 0
            ? guestPhotos
            : (selfie && !photoCount ? [selfie] : []);

        if (galleryFiles.length > 0) {
            const saved = [];
            for (const f of galleryFiles) {
                const safeName = (String(f.originalname || 'foto.jpg').replace(/[^\w.\-]+/g, '_').slice(-80)) || 'foto.jpg';
                const photoPath = `${event.id}/guest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;
                const { error } = await supabase.storage
                    .from('event-photos')
                    .upload(photoPath, f.buffer, { contentType: f.mimetype });
                if (!error) saved.push({ photoPath, file: f });
            }

            if (saved.length > 0) {
                const { data: photoRows, error: insertError } = await supabase
                    .from('photos')
                    .insert(saved.map((s) => ({
                        event_id: event.id,
                        uploaded_by: null, // NULL = foto milik tamu
                        photo_path: s.photoPath,
                        processed: false,
                    })))
                    .select('id, photo_path');

                if (insertError) {
                    console.error('Gagal mencatat foto tamu:', insertError.message);
                } else {
                    const idByPath = {};
                    (photoRows || []).forEach((r) => { idByPath[r.photo_path] = r.id; });

                    // Thumbnail foto utuh (sama seperti milik fotografer)
                    const faceRows = [];
                    const doneIds = [];
                    await Promise.all(saved.map(async (s) => {
                        const photoId = idByPath[s.photoPath];
                        if (!photoId) return;
                        doneIds.push(photoId);
                        try {
                            const thumbPath = `${event.id}/${photoId}_f0.jpg`;
                            const thumb = await wholePhotoThumb(s.file.buffer);
                            const { error: upErr } = await supabase.storage
                                .from('event-photos')
                                .upload(thumbPath, thumb, { contentType: 'image/jpeg' });
                            if (!upErr) faceRows.push({ photo_id: photoId, image_path: thumbPath, kind: 'photo' });
                        } catch (err) {
                            console.error('Gagal membuat thumbnail foto tamu:', err.message);
                        }
                    }));

                    if (faceRows.length > 0) {
                        const { error: faceError } = await supabase.from('photo_faces').insert(faceRows);
                        if (faceError) console.error('photo_faces (foto tamu) gagal disimpan:', faceError.message);
                    }
                    if (doneIds.length > 0) {
                        await supabase.from('photos').update({ processed: true }).in('id', doneIds);
                    }
                    addedPhotos = (photoRows || []).length;
                }
            }
        }

        // Berhasil dan tautan pribadi diberikan[cite: 15]
        res.json({
            message: 'Registrasi berhasil',
            access_token,
            gallery_url: `/gallery?token=${access_token}`,
            event_name: event.name,
            photos_added: addedPhotos,
            matched_photos: matchedPhotos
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
// Haar cascade klasik di frontend/src/utils/faceDetect.js. Backend membuat
// thumbnail crop dengan sharp; pada mode lokal (FACE_SERVICE_URL) backend
// juga mengirim foto ke face-service untuk pencocokan otomatis di latar
// belakang. multer memakai upload.fields karena ada dua field: 'photos'
// dan 'faces'.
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

    // JSON berisi koordinat wajah per foto (deteksi Haar di browser):
    // [{ i, boxes: [{x,y,w,h}] }] — dipakai sebagai kotak cadangan bila
    // face-service tidak tersedia.
    let facesMeta = [];
    try {
        facesMeta = JSON.parse(req.body.faces || '[]');
    } catch {
        facesMeta = [];
    }

    // 1. Simpan tiap foto + catat barisnya SATU PER SATU. Baris photos
    //    langsung ada begitu file masuk Storage, sehingga dashboard pemilik
    //    bisa menampilkan foto tanpa menunggu foto lain / thumbnail selesai.
    //    Balasan "berhasil" hanya diberikan untuk foto yang sudah tercatat.
    const saved = [];
    const failed = [];
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const safeName = (String(file.originalname || 'foto.jpg').replace(/[^\w.\-]+/g, '_').slice(-80)) || 'foto.jpg';
        const filePath = `${event_id}/${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}_${safeName}`;
        try {
            const { error: uploadError } = await supabase.storage
                .from('event-photos')
                .upload(filePath, file.buffer, { contentType: file.mimetype });
            if (uploadError) throw uploadError;

            const { data: row, error: insertError } = await supabase
                .from('photos')
                .insert({ event_id, uploaded_by: uploader_id, photo_path: filePath, processed: false })
                .select('id')
                .single();
            if (insertError) throw insertError;

            const meta = facesMeta.find((m) => m && m.i === i);
            saved.push({
                photoId: row.id,
                eventId: event_id,
                filePath,
                file,
                boxes: meta && Array.isArray(meta.boxes) ? meta.boxes : [],
            });
        } catch (err) {
            console.error(`Gagal menyimpan foto ${file.originalname}:`, err.message || err);
            failed.push({ name: file.originalname, error: err.message || String(err) });
        }
    }

    if (saved.length === 0) {
        return res.status(502).json({
            error: 'Semua foto gagal disimpan. Coba lagi.',
            failed_files: failed.map((f) => f.name),
        });
    }

    // 2. Balas segera setelah baris tercatat; thumbnail + embedding + match
    //    berjalan di latar belakang dan tidak pernah menggagalkan unggahan.
    res.json({
        message: 'Foto tersimpan',
        total: files.length,
        saved: saved.length,
        failed: failed.length,
        failed_files: failed.map((f) => f.name),
    });

    waitUntil((async () => {
        for (const s of saved) {
            await processUploadedPhoto(s);
        }
        console.log(`Batch selesai: ${saved.length}/${files.length} foto tercatat.`);
    })());
});

// ==========================================
// PEMROSESAN LATAR FOTO FOTOGRAFER
// ==========================================
// Untuk satu foto yang barisnya sudah tercatat:
//   1. minta face-service mendeteksi wajah + embedding (mode lokal);
//   2. buat thumbnail (kotak face-service, cadangan kotak Haar browser);
//   3. simpan embedding ke photo_face_embeddings (jika ada);
//   4. cocokkan embedding foto → guest_faces acara → photo_matches;
//   5. tandai processed = true.
async function processUploadedPhoto({ photoId, eventId, filePath, file, boxes: browserBoxes }) {
    try {
        // 1. Deteksi wajah + embedding dari face-service.
        //    Bila service mati / belum jalan → facesOut kosong, thumbnail
        //    memakai kotak Haar dari browser dan pencocokan otomatis dilewati.
        let facesOut = [];
        if (FACE_SERVICE_URL) {
            const det = await callFaceService('/detect-multiple', 'foto', file.buffer, file.originalname, 30000);
            if (det.ok && det.data) {
                if (Array.isArray(det.data.faces)) {
                    facesOut = det.data.faces.filter((f) => f && Array.isArray(f.embedding));
                } else if (Array.isArray(det.data.embeddings)) {
                    facesOut = det.data.embeddings.map((e) => ({ embedding: e, box: null }));
                }
            }
        }

        // 2. Thumbnail: utamakan kotak dari model wajah (selaras dengan
        //    embedding), jatuh ke kotak Haar browser bila tidak ada.
        const modelBoxes = facesOut.map((f) => f.box).filter(Boolean);
        const thumbBoxes = modelBoxes.length > 0
            ? modelBoxes
            : (Array.isArray(browserBoxes) ? browserBoxes : []);
        const faceRows = [];
        try {
            if (thumbBoxes.length > 0) {
                for (let k = 0; k < thumbBoxes.length; k++) {
                    const thumbPath = `${eventId}/${photoId}_f${k}.jpg`;
                    const thumb = await cropFaceThumb(file.buffer, thumbBoxes[k]);
                    const { error } = await supabase.storage.from('event-photos')
                        .upload(thumbPath, thumb, { contentType: 'image/jpeg' });
                    if (!error) faceRows.push({ photo_id: photoId, image_path: thumbPath, kind: 'face' });
                }
            } else {
                const thumbPath = `${eventId}/${photoId}_f0.jpg`;
                const thumb = await wholePhotoThumb(file.buffer);
                const { error } = await supabase.storage.from('event-photos')
                    .upload(thumbPath, thumb, { contentType: 'image/jpeg' });
                if (!error) faceRows.push({ photo_id: photoId, image_path: thumbPath, kind: 'photo' });
            }
            if (faceRows.length > 0) {
                const { error: faceError } = await supabase.from('photo_faces').insert(faceRows);
                if (faceError) console.error('photo_faces gagal disimpan:', faceError.message);
            }
        } catch (err) {
            console.error(`Gagal membuat thumbnail ${file.originalname}:`, err.message);
        }

        // 3. Simpan embedding wajah foto (sekali saja per wajah) + cocokkan
        //    ke seluruh tamu acara → photo_matches.
        if (facesOut.length > 0) {
            const embRows = facesOut.map((f, idx) => ({
                photo_id: photoId,
                face_index: idx,
                box: f.box || null,
                embedding: `[${f.embedding}]`,
                model: 'ArcFace',
            }));
            const { error: embError } = await supabase
                .from('photo_face_embeddings')
                .upsert(embRows, { onConflict: 'photo_id,face_index', ignoreDuplicates: true });
            if (embError) {
                console.warn('photo_face_embeddings gagal disimpan — jalankan database/migrasi-embedding-foto.sql di SQL Editor Supabase:', embError.message);
            }

            const matchRows = [];
            let warnedRpc = false;
            for (const f of facesOut) {
                const { data: matches, error: rpcErr } = await supabase.rpc('match_face', {
                    query_embedding: `[${f.embedding}]`,
                    match_event_id: eventId,
                    match_threshold: MATCH_THRESHOLD,
                });
                if (rpcErr) {
                    if (!warnedRpc) {
                        warnedRpc = true;
                        console.warn('match_face gagal — jalankan database/migrasi-face-recognition.sql di SQL Editor Supabase:', rpcErr.message);
                    }
                    continue;
                }
                for (const m of (matches || [])) {
                    matchRows.push({
                        photo_id: photoId,
                        guest_id: m.guest_id,
                        similarity: m.similarity,
                    });
                }
            }
            if (matchRows.length > 0) {
                // Ambil similarity tertinggi per tamu untuk foto ini.
                const best = new Map();
                for (const r of matchRows) {
                    if (!best.has(r.guest_id) || best.get(r.guest_id) < r.similarity) {
                        best.set(r.guest_id, r.similarity);
                    }
                }
                const rows = [...best.entries()].map(([guest_id, similarity]) => ({
                    photo_id: photoId,
                    guest_id,
                    similarity,
                }));
                const { error: insErr } = await supabase
                    .from('photo_matches')
                    .upsert(rows, { onConflict: 'photo_id,guest_id', ignoreDuplicates: true });
                if (insErr) {
                    console.error('photo_matches gagal disimpan:', insErr.message);
                } else {
                    console.log(`Pencocokan otomatis: ${rows.length} pasangan foto-tamu masuk galeri.`);
                }
            }
        }

        // 4. Tandai selesai diproses.
        await supabase.from('photos').update({ processed: true }).eq('id', photoId);
    } catch (error) {
        console.error(`Gagal memproses foto ${filePath}:`, error.message);
    }
}

// ==========================================
// ENDPOINT: MENGHAPUS SATU FOTO (PEMILIK ACARA)
// ==========================================
// Hanya pemilik acara (bukan admin, bukan fotografer lain). File di Storage
// (foto utuh + thumbnail photo_faces) dihapus lebih dulu (best effort), lalu
// baris photos; photo_faces, photo_face_embeddings, dan photo_matches ikut
// terhapus lewat foreign key on delete cascade.
app.delete('/api/photos/:id', requireAuth, async (req, res) => {
    const photoId = req.params.id;
    const { data: photo, error: photoError } = await supabase
        .from('photos')
        .select('id, event_id, photo_path')
        .eq('id', photoId)
        .single();
    if (photoError || !photo) return res.status(404).json({ error: 'Foto tidak ditemukan.' });

    const { data: event, error: eventError } = await supabase
        .from('events')
        .select('id, owner_id')
        .eq('id', photo.event_id)
        .single();
    if (eventError || !event) return res.status(404).json({ error: 'Acara foto tidak ditemukan.' });
    if (event.owner_id !== req.user.id) {
        return res.status(403).json({ error: 'Hanya pemilik acara yang bisa menghapus foto ini.' });
    }

    // Kumpulkan semua berkas milik foto ini (foto utuh + thumbnail wajah)
    const paths = [];
    if (photo.photo_path) paths.push(photo.photo_path);
    const { data: faces } = await supabase
        .from('photo_faces')
        .select('image_path')
        .eq('photo_id', photo.id);
    for (const f of faces || []) {
        if (f.image_path && !paths.includes(f.image_path)) paths.push(f.image_path);
    }
    if (paths.length > 0) {
        const { error: storageErr } = await supabase.storage.from('event-photos').remove(paths);
        if (storageErr) console.warn('Gagal menghapus sebagian berkas foto di Storage:', storageErr.message);
    }

    const { error: deleteError } = await supabase.from('photos').delete().eq('id', photo.id);
    if (deleteError) return res.status(500).json({ error: deleteError.message });

    res.json({ message: 'Foto berhasil dihapus.' });
});

// ==========================================
// ENDPOINT: TAMU MEMILIH / MENGELUARKAN FOTO
// ==========================================
// Pemilihan foto tetap sepenuhnya di tangan tamu: tamu mengklik crop
// wajahnya di galeri, lalu baris masuk ke photo_matches (jalur ini juga
// menjadi cadangan bila pencocokan otomatis tidak aktif). Autentikasi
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
// ENDPOINT ADMIN (khusus peran admin di profiles)
// ==========================================
const ADMIN_ROLES = ['pemilik_acara', 'fotografer', 'admin'];

// Ambil seluruh pengguna Auth (dengan paginasi) untuk panel admin.
async function listAllAuthUsers() {
    const perPage = 1000;
    const all = [];
    for (let page = 1; page <= 20; page++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
        if (error) throw error;
        const users = data?.users || [];
        all.push(...users);
        if (users.length < perPage) break;
    }
    return all;
}

// Ringkasan statistik situs
app.get('/api/admin/overview', requireAuth, requireAdmin, async (req, res) => {
    try {
        const countOf = async (table, apply) => {
            let q = supabase.from(table).select('*', { count: 'exact', head: true });
            if (apply) q = apply(q);
            const { count, error } = await q;
            return error ? null : (count || 0);
        };
        const [users, profiles, events, guests, photos, processed, matches, embeddings] = await Promise.all([
            listAllAuthUsers(),
            supabase.from('profiles').select('role'),
            countOf('events'),
            countOf('guests'),
            countOf('photos'),
            countOf('photos', (q) => q.eq('processed', true)),
            countOf('photo_matches'),
            countOf('photo_face_embeddings'),
        ]);
        const roleCount = { admin: 0, fotografer: 0, pemilik_acara: 0 };
        for (const p of profiles.data || []) {
            if (roleCount[p.role] !== undefined) roleCount[p.role] += 1;
        }
        res.json({
            users: users.length,
            roles: roleCount,
            events,
            guests,
            photos,
            processed,
            matches,
            embeddings,
        });
    } catch (err) {
        console.error('Admin overview gagal:', err.message);
        res.status(500).json({ error: 'Gagal memuat ringkasan.' });
    }
});

// Daftar seluruh acara + pemilik + jumlah data
app.get('/api/admin/events', requireAuth, requireAdmin, async (req, res) => {
    try {
        const search = String(req.query.search || '').trim().toLowerCase();
        const [{ data: events, error: evErr }, { data: profiles }, users] = await Promise.all([
            supabase
                .from('events')
                .select('id, name, event_date, guest_code, photographer_code, owner_id, created_at')
                .order('created_at', { ascending: false }),
            supabase.from('profiles').select('id, full_name, role'),
            listAllAuthUsers(),
        ]);
        if (evErr) throw evErr;

        const profileById = new Map((profiles || []).map((p) => [p.id, p]));
        const emailById = new Map(users.map((u) => [u.id, u.email || '']));

        const list = await Promise.all((events || []).map(async (ev) => {
            const [photoCount, guestCount, matchCount] = await Promise.all([
                supabase.from('photos').select('*', { count: 'exact', head: true }).eq('event_id', ev.id).then((r) => r.count || 0),
                supabase.from('guests').select('*', { count: 'exact', head: true }).eq('event_id', ev.id).then((r) => r.count || 0),
                supabase.from('photo_matches')
                    .select('photo_id, photos!inner(event_id)', { count: 'exact', head: true })
                    .eq('photos.event_id', ev.id)
                    .then((r) => (r.error ? 0 : (r.count || 0))),
            ]);
            const owner = profileById.get(ev.owner_id);
            return {
                ...ev,
                owner_email: emailById.get(ev.owner_id) || '',
                owner_name: owner?.full_name || '',
                photo_count: photoCount,
                guest_count: guestCount,
                match_count: matchCount,
            };
        }));

        const filtered = search
            ? list.filter((ev) => [
                ev.name, ev.guest_code, ev.photographer_code, ev.owner_email, ev.owner_name,
            ].some((v) => String(v || '').toLowerCase().includes(search)))
            : list;

        res.json({ events: filtered });
    } catch (err) {
        console.error('Admin events gagal:', err.message);
        res.status(500).json({ error: 'Gagal memuat daftar acara.' });
    }
});

// Admin menghapus acara siapa pun (Storage + cascade)
app.delete('/api/admin/events/:id', requireAuth, requireAdmin, async (req, res) => {
    const { data: event, error } = await supabase
        .from('events')
        .select('id, name')
        .eq('id', req.params.id)
        .single();
    if (error || !event) return res.status(404).json({ error: 'Acara tidak ditemukan.' });

    await removeEventStorage(event.id);
    const { error: delErr } = await supabase.from('events').delete().eq('id', event.id);
    if (delErr) return res.status(500).json({ error: delErr.message });

    res.json({ message: `Acara "${event.name}" beserta seluruh datanya dihapus.` });
});

// Daftar seluruh pengguna + peran
app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
        const search = String(req.query.search || '').trim().toLowerCase();
        const [users, { data: profiles }] = await Promise.all([
            listAllAuthUsers(),
            supabase.from('profiles').select('id, role, full_name'),
        ]);
        const profileById = new Map((profiles || []).map((p) => [p.id, p]));
        const list = users.map((u) => {
            const profile = profileById.get(u.id);
            const meta = u.user_metadata || {};
            return {
                id: u.id,
                email: u.email || '',
                full_name: profile?.full_name || meta.full_name || meta.name || '',
                role: profile?.role || meta.role || null,
                created_at: u.created_at,
                last_sign_in_at: u.last_sign_in_at,
            };
        }).filter((u) => (
            !search || [u.email, u.full_name].some((v) => String(v || '').toLowerCase().includes(search))
        ));
        res.json({ users: list });
    } catch (err) {
        console.error('Admin users gagal:', err.message);
        res.status(500).json({ error: 'Gagal memuat daftar pengguna.' });
    }
});

// Ubah peran pengguna (pemilik_acara / fotografer / admin)
app.patch('/api/admin/users/:id/role', requireAuth, requireAdmin, async (req, res) => {
    const targetId = req.params.id;
    const role = req.body?.role;
    if (!ADMIN_ROLES.includes(role)) {
        return res.status(400).json({ error: 'Peran tidak valid.' });
    }
    if (targetId === req.user.id && role !== 'admin') {
        return res.status(400).json({ error: 'Tidak bisa menurunkan peran admin Anda sendiri.' });
    }

    const { data: targetData, error: targetErr } = await supabase.auth.admin.getUserById(targetId);
    const target = targetData?.user;
    if (targetErr || !target) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

    const { data: existing, error: profErr } = await supabase
        .from('profiles')
        .select('id, role, full_name')
        .eq('id', targetId)
        .maybeSingle();
    if (profErr) return res.status(500).json({ error: profErr.message });

    let updated;
    if (existing) {
        const { data, error } = await supabase
            .from('profiles')
            .update({ role })
            .eq('id', targetId)
            .select('id, role, full_name')
            .single();
        if (error) return res.status(500).json({ error: error.message });
        updated = data;
    } else {
        const meta = target.user_metadata || {};
        const { data, error } = await supabase
            .from('profiles')
            .insert([{ id: targetId, role, full_name: meta.full_name || meta.name || null }])
            .select('id, role, full_name')
            .single();
        if (error) return res.status(500).json({ error: error.message });
        updated = data;
    }

    // Samakan metadata Auth agar cadangan peran di klien tidak basi (best effort)
    try {
        await supabase.auth.admin.updateUserById(targetId, {
            user_metadata: { ...(target.user_metadata || {}), role },
        });
    } catch (err) {
        console.warn('Gagal memperbarui metadata peran:', err.message);
    }

    res.json({ message: `Peran diubah menjadi ${role}.`, data: updated });
});

// ==========================================
// PENANGANI GALAT MIDDLEWARE (multer dsb.)
// ==========================================
// Galat multer (berkas > 4 MB, jumlah berkas melebihi batas field) harus
// berbalik sebagai JSON 400 — bukan halaman error HTML bawaan Express yang
// tidak bisa dibaca frontend.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err && err.name === 'MulterError') {
        const msg = err.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran satu foto melebihi 4 MB.'
            : 'Berkas foto tidak valid (terlalu banyak atau salah tipe).';
        return res.status(400).json({ error: msg });
    }
    console.error('Galat tak terduga:', err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
});

// ==========================================
// JALANKAN SERVER
// ==========================================
app.listen(PORT, () => {
    console.log(`Backend berjalan di http://localhost:${PORT}`);
});
