// Deteksi wajah KLASIK di browser memakai OpenCV.js (metode Viola–Jones /
// Haar cascade, 2001) — bukan AI, bukan deep learning: tidak ada jaringan
// saraf, tidak ada model yang dilatih/diunduh, dan tidak ada data yang
// dikirim ke pihak ketiga. Hanya dipakai saat fotografer mengunggah foto
// agar sistem tahu koordinat wajah untuk membuat thumbnail crop kecil.
//
// ATURAN KESELAMATAN UI: deteksi HANYA boleh berjalan di Web Worker
// (faceDetect.worker.js). Thread utama tidak pernah memuat OpenCV maupun
// menjalankan detectMultiScale — unduhan ±10 MB dan deteksi berdetik per foto
// semuanya di thread lain, jadi halaman tidak bisa membeku saat unggah.
//
// Bila worker gagal (peramban sangat lama tanpa Worker/OffscreenCanvas,
// CDN OpenCV terblokir, dst.), deteksi DALAM BATCH INI DILEWATI: foto tetap
// terunggah dan tampil sebagai foto utuh di galeri — tidak ada crop wajah,
// tapi tidak ada pula halaman yang membeku.

const CASCADE_URL = `${import.meta.env.BASE_URL || '/'}cascades/haarcascade_frontalface_default.xml`;

let worker = null;
let initPromise = null;
let initResolve = null;
let initReject = null;
let initTimer = null;
let workerReady = false;
let workerFailed = false;
let pending = new Map();
let nextId = 0;
let warned = false;

// Menyerahkan seluruh state worker ke kondisi gagal: worker dihentikan,
// inisialisasi & semua permintaan yang tertunda ditolak. Semua deteksi
// berikutnya langsung dilewati (kembalikan []) tanpa menyentuh thread utama.
function failWorker(err) {
  if (workerFailed) return;
  workerFailed = true;
  workerReady = false;
  try {
    worker?.terminate();
  } catch {
    /* sudah mati */
  }
  worker = null;
  if (initTimer) {
    clearTimeout(initTimer);
    initTimer = null;
  }
  initReject?.(err);
  initResolve = null;
  initReject = null;
  for (const p of pending.values()) p.reject(err);
  pending.clear();
}

// Peringatan hanya sekali agar konsol tidak dibanjiri 50× per batch.
function warnOnce(err) {
  if (warned) return;
  warned = true;
  console.warn(
    'Deteksi wajah dilewati (worker tidak tersedia) — foto tampil sebagai foto utuh:',
    err?.message || err
  );
}

function ensureWorker() {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./faceDetect.worker.js', import.meta.url));
  } catch (err) {
    workerFailed = true;
    warnOnce(err);
    return null;
  }

  worker.onmessage = (e) => {
    const msg = e.data || {};
    if (msg.type === 'ready') {
      workerReady = true;
      if (initTimer) {
        clearTimeout(initTimer);
        initTimer = null;
      }
      initResolve?.();
      initResolve = null;
      initReject = null;
    } else if (msg.type === 'init-error') {
      failWorker(new Error(msg.error || 'Detektor wajah gagal disiapkan'));
    } else if (msg.type === 'result') {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg.boxes || []);
      }
    } else if (msg.type === 'error') {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        p.reject(new Error(msg.error || 'Deteksi wajah gagal'));
      }
    }
  };

  worker.onerror = (e) => {
    failWorker(new Error(e?.message || 'Worker deteksi wajah berhenti'));
  };

  return worker;
}

// Inisialisasi worker sekali per sesi: unduh OpenCV + cascade (semuanya
// di thread worker, bukan di thread UI).
function startInit() {
  if (initPromise) return initPromise;
  const w = ensureWorker();
  if (!w) {
    initPromise = Promise.reject(new Error('Worker deteksi tidak tersedia'));
    initPromise.catch(() => {}); // cegah unhandled rejection
    return initPromise;
  }
  initPromise = new Promise((resolve, reject) => {
    initResolve = resolve;
    initReject = reject;
  });
  // Batas waktu: unduhan ±10 MB bisa lambat di jaringan jelek
  initTimer = setTimeout(() => failWorker(new Error('Detektor wajah terlalu lama siap')), 120000);
  w.postMessage({ type: 'init', cascadeUrl: CASCADE_URL });
  return initPromise;
}

function postDetect(file) {
  return new Promise((resolve, reject) => {
    const w = ensureWorker();
    if (!w || !workerReady) {
      reject(new Error('Worker deteksi belum siap'));
      return;
    }
    const id = ++nextId;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('Deteksi wajah terlalu lama'));
      }
    }, 60000);
    pending.set(id, { resolve, reject, timer });
    try {
      w.postMessage({ type: 'detect', id, file });
    } catch (err) {
      pending.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

/* ============================================================
   API PUBLIK
   ============================================================ */

// Pra-muat detektor (mulai unduhan OpenCV di worker) agar unggahan pertama
// tidak terasa lama. Gagal memuat bukan error fatal: unggah tetap jalan.
export async function preloadFaceDetector() {
  await startInit().catch(() => {});
}

// Deteksi semua wajah dalam satu berkas gambar.
// Mengembalikan array kotak dalam piksel GAMBAR ASLI: [{ x, y, w, h }].
// Bila worker gagal, kembalikan array kosong (unggah tetap jalan, foto nanti
// tampil sebagai foto utuh di galeri tamu) — TANPA pernah memblokir thread UI.
export async function detectFaces(file) {
  try {
    await startInit();
    return await postDetect(file);
  } catch (err) {
    warnOnce(err);
    return [];
  }
}
