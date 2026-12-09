require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const axios = require('axios');
const multer = require('multer');
const FormData = require('form-data');
// waitUntil: memberi tahu Vercel agar fungsi tetap berjalan setelah respons
// dikirim. Tanpa ini, pemrosesan latar belakang bisa dibekukan di tengah jalan.
// Di luar Vercel paket ini tetap aman (hanya meneruskan promise-nya).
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
// ENDPOINT: REGISTRASI WAJAH TAMU
// ==========================================
// Daftar wajah tamu dan mengembalikan tautan pribadi[cite: 43]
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

        // 2. Kirim selfie ke Service Python (POST /encode) untuk ekstraksi embedding[cite: 43]
        const formData = new FormData();
        formData.append('selfie', file.buffer, file.originalname);

        const pythonResponse = await axios.post(`${process.env.FACE_SERVICE_URL}/encode`, formData, {
            headers: formData.getHeaders()
        });

        // Hasil dari service Python: array angka (vektor embedding wajah)[cite: 15]
        const embedding = pythonResponse.data.embedding;

        // 3. Upload file fisik ke Supabase Storage di bucket 'guest-selfies'
        const filePath = `${event.id}/${Date.now()}_${file.originalname}`;
        const { error: uploadError } = await supabase.storage
            .from('guest-selfies')
            .upload(filePath, file.buffer, { contentType: file.mimetype });

        if (uploadError) throw uploadError;

        // 4. Buat token akses pribadi untuk tamu membuka galerinya nanti[cite: 11]
        const access_token = Math.random().toString(36).substring(2) + Date.now().toString(36);
        
        // 5. Simpan data tamu ke tabel guests dan catat waktu persetujuan (consent_at)[cite: 18]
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

        // 6. Simpan URL foto dan embedding vektor ke tabel guest_faces[cite: 18]
        // pgvector PostgreSQL menerima format string array: '[0.12, 0.45, ...]'
        const { error: faceError } = await supabase
            .from('guest_faces')
            .insert([{ 
                guest_id: guest.id, 
                selfie_path: filePath, 
                embedding: `[${embedding}]` 
            }]);

        if (faceError) throw faceError;

        // Berhasil dan tautan pribadi diberikan[cite: 15]
        res.json({ 
            message: 'Registrasi berhasil', 
            access_token,
            gallery_url: `/gallery?token=${access_token}`
        });

    } catch (error) {
        // face-service tidak terjangkau (belum dijalankan / belum di-hosting)
        if (error.isAxiosError && !error.response) {
            return res.status(503).json({
                error: 'Layanan pengenalan wajah sedang tidak tersedia. Silakan coba lagi nanti.'
            });
        }
        // Pesan detail dari face-service (mis. "wajah tidak terdeteksi")
        const errMsg = error.response?.data?.detail || error.message;
        const status = error.response?.status || 500;
        res.status(status >= 400 && status < 600 ? status : 500).json({ error: errMsg });
    }
});

// ==========================================
// ENDPOINT: FOTOGRAFER MENGUNGGAH FOTO ACARA
// ==========================================
// Menggunakan upload.array untuk menerima banyak foto sekaligus (maksimal 50 per batch)
// requireAuth dipasang SEBELUM multer supaya unggahan tanpa JWT langsung ditolak
app.post('/api/photos/upload', requireAuth, upload.array('photos', 50), async (req, res) => {
    const { event_id } = req.body;
    const uploader_id = req.user.id; // dari JWT, bukan dari body
    const files = req.files;

    if (!files || files.length === 0) {
        return res.status(400).json({ error: 'Tidak ada foto yang diunggah' });
    }

    // Mengambil nilai threshold dari environment variable (.env)[cite: 40]
    const threshold = parseFloat(process.env.MATCH_THRESHOLD || 0.6);
    let processedCount = 0;

    // Respon segera dikembalikan agar fotografer tidak menunggu lama (opsional, pemrosesan berjalan di background)[cite: 3]
    res.json({ message: 'Foto diterima, pemrosesan berjalan di latar belakang', total: files.length });

    // Pemrosesan lanjutan dibungkus waitUntil: Vercel boleh memotong
    // eksekusi begitu respons terkirim, kecuali pekerjaan ini dijanjikan.
    waitUntil((async () => {
        // Loop pemrosesan setiap foto yang diunggah
        for (const file of files) {
            try {
                // A. Simpan foto acara ke Supabase Storage (bucket event-photos)[cite: 39]
                const filePath = `${event_id}/${Date.now()}_${file.originalname}`;
                const { error: uploadError } = await supabase.storage
                    .from('event-photos')
                    .upload(filePath, file.buffer, { contentType: file.mimetype });

                if (uploadError) continue; // Lewati jika gagal unggah

                // B. Catat baris di tabel photos dengan status processed = false[cite: 44]
                const { data: photoRec, error: photoError } = await supabase
                    .from('photos')
                    .insert([{ event_id, uploaded_by: uploader_id, photo_path: filePath, processed: false }])
                    .select().single();

                if (photoError) continue;

                // C. Kirim foto ke Service Python untuk deteksi multi-wajah[cite: 15, 44]
                const formData = new FormData();
                formData.append('foto', file.buffer, file.originalname);

                const pythonResponse = await axios.post(`${process.env.FACE_SERVICE_URL}/detect-multiple`, formData, {
                    headers: formData.getHeaders()
                });

                const embeddings = pythonResponse.data.embeddings || [];

                // D. Jika ada wajah, cocokkan tiap wajah menggunakan query pgvector[cite: 14]
                for (const embedding of embeddings) {
                    // Panggil fungsi RPC match_face yang baru saja kita buat di Supabase
                    const { data: matches, error: matchError } = await supabase.rpc('match_face', {
                        query_embedding: `[${embedding}]`,
                        match_event_id: event_id,
                        match_threshold: threshold
                    });

                    if (matchError || !matches || matches.length === 0) continue;

                    // E. Simpan hasil yang melampaui threshold ke photo_matches[cite: 14, 45]
                    for (const match of matches) {
                        await supabase
                            .from('photo_matches')
                            .insert([{ 
                                photo_id: photoRec.id, 
                                guest_id: match.guest_id, 
                                similarity: match.similarity 
                            }])
                            // Abaikan jika terjadi duplikasi (unique constraint)[cite: 19]
                            .catch(err => console.log('Duplikasi match diabaikan:', err.message));
                    }
                }

                // F. Tandai foto selesai diproses[cite: 15, 45]
                await supabase
                    .from('photos')
                    .update({ processed: true })
                    .eq('id', photoRec.id);

                processedCount++;
            } catch (error) {
                console.error(`Gagal memproses foto ${file.originalname}:`, error.message);
            }
        }
        console.log(`Pemrosesan batch selesai: ${processedCount}/${files.length} berhasil diproses.`);
    })());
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
