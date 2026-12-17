// Deteksi wajah KLASIK di browser memakai OpenCV.js (metode Viola–Jones /
// Haar cascade, 2001) — bukan AI, bukan deep learning: tidak ada jaringan
// saraf, tidak ada model yang dilatih/diunduh, dan tidak ada data yang
// dikirim ke pihak ketiga. Hanya dipakai saat fotografer mengunggah foto
// agar sistem tahu koordinat wajah untuk membuat thumbnail crop kecil.
//
// Dua jalur:
//   1. UTAMA — Web Worker (faceDetect.worker.js). Unduh/kompilasi OpenCV
//      (±10 MB) dan detectMultiScale (bisa berdetik per foto) berjalan di
//      thread terpisah, sehingga halaman tidak pernah membeku saat unggah.
//   2. CADANGAN — bila worker gagal (peramban lama tanpa OffscreenCanvas,
//      CDN terblokir, dst.), deteksi dijalankan di thread UI dengan gambar
//      diperkecil dulu ke maksimum 1280 px (jauh lebih cepat daripada
//      versi lama yang mendeteksi pada gambar 1920 px penuh).

const OPENCV_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://unpkg.com/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://docs.opencv.org/4.13.0/opencv.js',
];

const CASCADE_FILE = 'haarcascade_frontalface_default.xml';
const CASCADE_URL = `${import.meta.env.BASE_URL || '/'}cascades/${CASCADE_FILE}`;

// Sisi terpanjang gambar untuk deteksi (kedua jalur memakai angka ini)
const MAX_DETECT_SIDE = 1280;

/* ============================================================
   JALUR UTAMA — Web Worker
   ============================================================ */
let worker = null;
let initPromise = null;
let initResolve = null;
let initReject = null;
let initTimer = null;
let workerReady = false;
let workerFailed = false;
let pending = new Map();
let nextId = 0;

// Menyerahkan seluruh state worker ke kondisi gagal: worker dihentikan,
// inisialisasi & semua permintaan yang tertunda ditolak. Deteksi berikutnya
// jatuh ke jalur cadangan (thread UI).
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

function ensureWorker() {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./faceDetect.worker.js', import.meta.url));
  } catch {
    workerFailed = true;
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

// Inisialisasi worker sekali per sesi: unduh OpenCV + cascade.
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
   JALUR CADANGAN — deteksi di thread UI (gambar diperkecil)
   ============================================================ */
let cvPromise = null;
let classifierPromise = null;
let legacyFailures = 0;
const LEGACY_MAX_FAILURES = 2;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Gagal memuat ${src}`));
    document.head.appendChild(script);
  });
}

// Tunggu runtime OpenCV siap lewat callback langsung.
//
// PENTING: jangan menulis `await cv` untuk objek ini. Build OpenCV.js ini
// adalah thenable yang MENGEMBALIKAN DIRINYA SENDIRI ketika selesai —
// promise yang mengadopsi nilai thenable tak akan pernah selesai, sehingga
// alur unggahan mandek selamanya. Cukup pasang callback, lalu pakai objeknya.
function waitUntilReady(mod) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('OpenCV terlalu lama siap')), 60000);
    try {
      mod.then(() => {
        clearTimeout(timer);
        resolve(); // resolve TANPA nilai agar promise tidak mengadopsi thenable
      });
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}

// Muat OpenCV.js (±10 MB, hanya sekali per sesi peramban). Menangani dua
// gaya build: yang memakai thenable dan yang memakai onRuntimeInitialized.
async function loadOpenCV() {
  if (!cvPromise) {
    cvPromise = (async () => {
      let lastError = null;
      for (const src of OPENCV_SOURCES) {
        try {
          if (!window.cv) await loadScript(src);
          if (!window.cv) continue;
          const cv = window.cv;
          if (!cv.Mat && typeof cv.then === 'function') {
            await waitUntilReady(cv);
          } else if (!cv.Mat) {
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('OpenCV terlalu lama siap')), 60000);
              cv.onRuntimeInitialized = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
          if (!cv.Mat) throw new Error('OpenCV tidak siap');
          return cv;
        } catch (err) {
          lastError = err;
          window.cv = undefined; // coba sumber berikutnya
        }
      }
      throw lastError || new Error('OpenCV.js tidak dapat dimuat');
    })().catch((err) => {
      cvPromise = null; // izinkan percobaan ulang di unggahan berikutnya
      throw err;
    });
  }
  return cvPromise;
}

// Muat cascade Haar frontal dari folder public (file lokal, bukan unduhan).
async function getClassifier() {
  if (!classifierPromise) {
    classifierPromise = (async () => {
      const cv = await loadOpenCV();
      const response = await fetch(CASCADE_URL);
      if (!response.ok) throw new Error(`Gagal memuat cascade (${response.status})`);
      const xml = await response.text();
      const classifier = new cv.CascadeClassifier();
      try {
        cv.FS_createDataFile('/', CASCADE_FILE, new TextEncoder().encode(xml), true, false, false);
      } catch {
        // file sudah pernah dibuat pada sesi ini — abaikan
      }
      classifier.load(CASCADE_FILE);
      return { cv, classifier };
    })().catch((err) => {
      classifierPromise = null;
      throw err;
    });
  }
  return classifierPromise;
}

// Deteksi di thread UI. Gambar diperkecil ke maksimum MAX_DETECT_SIDE dulu
// agar deteksi tidak memblokir lama; kotak hasilnya dikembalikan ke
// koordinat gambar asli. Gagal total -> kembalikan [] (foto tampil utuh).
async function detectFacesLegacy(file) {
  if (legacyFailures >= LEGACY_MAX_FAILURES) return [];
  try {
    const { cv, classifier } = await getClassifier();

    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DETECT_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();

    let img = null;
    let gray = null;
    let faces = null;
    try {
      img = cv.imread(canvas);
      gray = new cv.Mat();
      cv.cvtColor(img, gray, cv.COLOR_RGBA2GRAY);
      cv.equalizeHist(gray, gray);

      faces = new cv.RectVector();
      const minSide = Math.max(24, Math.round(Math.min(w, h) * 0.06));
      classifier.detectMultiScale(
        gray, faces, 1.1, 4, 0,
        new cv.Size(minSide, minSide),
        new cv.Size(0, 0)
      );

      const inv = scale === 1 ? 1 : 1 / scale;
      const boxes = [];
      for (let i = 0; i < faces.size(); i++) {
        const rect = faces.get(i);
        boxes.push({
          x: Math.round(rect.x * inv),
          y: Math.round(rect.y * inv),
          w: Math.round(rect.width * inv),
          h: Math.round(rect.height * inv),
        });
      }
      return boxes;
    } finally {
      img?.delete();
      gray?.delete();
      faces?.delete();
    }
  } catch (err) {
    legacyFailures++;
    console.warn('Deteksi wajah cadangan gagal:', err?.message || err);
    return [];
  }
}

/* ============================================================
   API PUBLIK
   ============================================================ */

// Pra-muat detektor (sekarang: mulai unduhan OpenCV di worker) agar
// unggahan pertama tidak terasa lama. Gagal memuat bukan error fatal:
// unggah tetap jalan tanpa deteksi wajah.
export async function preloadFaceDetector() {
  await startInit().catch(() => {});
}

// Deteksi semua wajah dalam satu berkas gambar.
// Mengembalikan array kotak dalam piksel GAMBAR ASLI: [{ x, y, w, h }].
// Bila detektor gagal dimuat, kembalikan array kosong (unggah tetap jalan,
// foto nanti tampil sebagai foto utuh di galeri tamu).
export async function detectFaces(file) {
  try {
    await startInit();
    return await postDetect(file);
  } catch (err) {
    console.warn('Deteksi wajah worker gagal — memakai cadangan thread UI:', err?.message || err);
    return detectFacesLegacy(file);
  }
}
