// Isi embedding wajah untuk foto acara lama (sebelum fitur embedding foto aktif).
//
// Jalankan dari folder backend saat face-service hidup:
//   node backfill-embeddings.js
//   node backfill-embeddings.js --event <event_id>   (hanya satu acara)
//
// Skrip ini idempoten:
//   - hanya memproses foto yang belum punya baris di photo_face_embeddings;
//   - menulis embedding + mencocokkannya ke guest_faces (photo_matches,
//     ignoreDuplicates sehingga pilihan manual tamu tidak tertimpa).
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const FACE_SERVICE_URL = (process.env.FACE_SERVICE_URL || '').replace(/\/+$/, '');
const MATCH_THRESHOLD = parseFloat(process.env.MATCH_THRESHOLD || '0.68');

if (!SUPABASE_URL || !SERVICE_KEY) {
    console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diisi di backend/.env');
    process.exit(1);
}
if (!FACE_SERVICE_URL) {
    console.error('FACE_SERVICE_URL belum diisi — backfill butuh face-service (mode lokal).');
    process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

function parseEventArg() {
    const idx = process.argv.indexOf('--event');
    return idx >= 0 ? process.argv[idx + 1] : null;
}

async function detectFaces(buffer, filename) {
    const form = new FormData();
    form.append('foto', new Blob([buffer]), filename || 'foto.jpg');
    const resp = await fetch(`${FACE_SERVICE_URL}/detect-multiple`, { method: 'POST', body: form });
    if (!resp.ok) throw new Error(`face-service HTTP ${resp.status}`);
    const data = await resp.json();
    if (Array.isArray(data.faces)) return data.faces.filter((f) => f && Array.isArray(f.embedding));
    if (Array.isArray(data.embeddings)) return data.embeddings.map((e) => ({ embedding: e, box: null }));
    return [];
}

async function processPhoto(photo) {
    const { data: blob, error: dlErr } = await supabase.storage
        .from('event-photos')
        .download(photo.photo_path);
    if (dlErr) throw new Error(`gagal unduh file: ${dlErr.message}`);

    const buffer = Buffer.from(await blob.arrayBuffer());
    const filename = photo.photo_path.split('/').pop();
    const faces = await detectFaces(buffer, filename);
    if (faces.length === 0) {
        console.log(`  - ${photo.id}: tidak ada wajah terdeteksi (dilewati)`);
        return { embedded: 0, matches: 0 };
    }

    const embRows = faces.map((f, idx) => ({
        photo_id: photo.id,
        face_index: idx,
        box: f.box || null,
        embedding: `[${f.embedding}]`,
        model: 'ArcFace',
    }));
    const { error: embErr } = await supabase
        .from('photo_face_embeddings')
        .upsert(embRows, { onConflict: 'photo_id,face_index', ignoreDuplicates: true });
    if (embErr) throw new Error(`photo_face_embeddings: ${embErr.message}`);

    const best = new Map();
    for (const f of faces) {
        const { data: matches, error: rpcErr } = await supabase.rpc('match_face', {
            query_embedding: `[${f.embedding}]`,
            match_event_id: photo.event_id,
            match_threshold: MATCH_THRESHOLD,
        });
        if (rpcErr) throw new Error(`match_face: ${rpcErr.message}`);
        for (const m of (matches || [])) {
            if (!best.has(m.guest_id) || best.get(m.guest_id) < m.similarity) {
                best.set(m.guest_id, m.similarity);
            }
        }
    }

    if (best.size > 0) {
        const rows = [...best.entries()].map(([guest_id, similarity]) => ({
            photo_id: photo.id,
            guest_id,
            similarity,
        }));
        const { error: insErr } = await supabase
            .from('photo_matches')
            .upsert(rows, { onConflict: 'photo_id,guest_id', ignoreDuplicates: true });
        if (insErr) throw new Error(`photo_matches: ${insErr.message}`);
    }
    return { embedded: embRows.length, matches: best.size };
}

(async () => {
    console.log(`Backfill embedding foto — face-service: ${FACE_SERVICE_URL}`);
    const eventId = parseEventArg();

    // Foto yang sudah punya embedding dilewati.
    const { data: existing, error: exErr } = await supabase
        .from('photo_face_embeddings')
        .select('photo_id');
    if (exErr) {
        console.error('Tabel photo_face_embeddings belum ada. Jalankan database/migrasi-embedding-foto.sql di SQL Editor Supabase dulu.');
        process.exit(1);
    }
    const done = new Set((existing || []).map((r) => r.photo_id));

    let query = supabase
        .from('photos')
        .select('id, event_id, photo_path')
        .order('created_at', { ascending: true });
    if (eventId) query = query.eq('event_id', eventId);

    const { data: photos, error: pErr } = await query;
    if (pErr) {
        console.error('Gagal membaca tabel photos:', pErr.message);
        process.exit(1);
    }

    const todo = (photos || []).filter((p) => !done.has(p.id));
    console.log(`Total foto: ${(photos || []).length}, sudah ber-embedding: ${(photos || []).length - todo.length}, akan diproses: ${todo.length}`);

    let ok = 0, fail = 0, totalEmbedded = 0, totalMatches = 0;
    for (const photo of todo) {
        try {
            const res = await processPhoto(photo);
            ok++;
            totalEmbedded += res.embedded;
            totalMatches += res.matches;
            console.log(`  ✓ ${photo.id}: ${res.embedded} wajah, ${res.matches} kandidat tamu`);
        } catch (err) {
            fail++;
            console.error(`  ✗ ${photo.id}: ${err.message}`);
        }
    }
    console.log(`Selesai. Berhasil: ${ok}, gagal: ${fail}, embedding baru: ${totalEmbedded}, pasangan foto-tamu: ${totalMatches}`);
    process.exit(fail > 0 ? 1 : 0);
})();
