/* global importScripts */
// Web Worker deteksi wajah KLASIK — Haar cascade / Viola–Jones (2001)
// memakai OpenCV.js — metode konvensional: tidak ada jaringan saraf, tidak ada model
// yang dilatih, tidak ada data yang dikirim ke pihak ketiga.
//
// Semua pekerjaan berat terjadi di thread terpisah dari antarmuka:
//   - unduh + kompilasi OpenCV.js (±10 MB)
//   - decode gambar & deteksi wajah (detectMultiScale bisa berdetik per foto)
// Akibatnya halaman web tetap responsif saat fotografer mengunggah puluhan foto.
//
// Dimuat oleh src/utils/faceDetect.js lewat
//   new Worker(new URL('./faceDetect.worker.js', import.meta.url))
// File ini tanpa impor/ekspor sehingga berjalan sebagai worker klasik
// (importScripts) baik di mode dev maupun hasil build.

const OPENCV_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://unpkg.com/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://docs.opencv.org/4.13.0/opencv.js',
];

const CASCADE_FILE = 'haarcascade_frontalface_default.xml';

// Sisi terpanjang gambar yang dipakai untuk deteksi. Gambar lebih besar
// diperkecil dulu (biar cepat), lalu kotak wajah dikembalikan ke koordinat
// gambar asli sebelum dikirim ke backend.
const MAX_DETECT_SIDE = 1280;

let cv = null;
let classifier = null;

// Muat skrip OpenCV ke scope worker. Tiga sumber cadangan; build yang
// dikembalikan sebagai Promise maupun lewat onRuntimeInitialized ditangani.
function loadScript(src) {
  return new Promise((resolve, reject) => {
    try {
      importScripts(src);
      resolve();
    } catch (err) {
      reject(new Error(`Gagal memuat ${src}: ${err?.message || err}`));
    }
  });
}

// Tunggu runtime OpenCV siap lewat callback langsung.
//
// PENTING: jangan menulis `await cv` / `await mod` untuk objek ini. Build
// OpenCV.js ini adalah thenable yang MENGEMBALIKAN DIRINYA SENDIRI ketika
// selesai — promise yang mengadopsi nilai thenable tak akan pernah selesai,
// sehingga unggahan mandek selamanya (inilah penyebab web terasa tidak
// responsif saat unggah foto). Cukup pasang callback, lalu pakai objeknya.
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

async function loadOpenCV() {
  let lastError = null;
  for (const src of OPENCV_SOURCES) {
    try {
      if (!self.cv) await loadScript(src);
      if (!self.cv) continue;
      let mod = self.cv;
      if (!mod.Mat && typeof mod.then === 'function') {
        await waitUntilReady(mod); // build gaya Promise/thenable
      } else if (!mod.Mat) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('OpenCV terlalu lama siap')), 60000);
          mod.onRuntimeInitialized = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      if (!mod.Mat) throw new Error('OpenCV tidak siap');
      // PENTING: kembalikan true, BUKAN mod — objek cv adalah thenable yang
      // mengembalikan dirinya sendiri; mengembalikannya lewat async function
      // membuat promise mengadopsi dirinya sendiri dan tidak pernah selesai.
      // Pemanggil membaca hasilnya dari self.cv.
      return true;
    } catch (err) {
      lastError = err;
      self.cv = undefined; // coba sumber berikutnya
    }
  }
  throw lastError || new Error('OpenCV.js tidak dapat dimuat');
}

// Siapkan OpenCV + classifier cascade (sekali saja per sesi worker).
function initialize(cascadeUrl) {
  return (async () => {
    await loadOpenCV();
    cv = self.cv; // hasilnya dibaca langsung (bukan lewat return thenable)
    if (!cv || !cv.Mat) throw new Error('OpenCV tidak siap');
    const resp = await fetch(cascadeUrl);
    if (!resp.ok) throw new Error(`Gagal memuat cascade (${resp.status})`);
    const xml = await resp.text();
    classifier = new cv.CascadeClassifier();
    try {
      cv.FS_createDataFile('/', CASCADE_FILE, new TextEncoder().encode(xml), true, false, false);
    } catch {
      // file sudah pernah dibuat pada sesi ini — abaikan
    }
    classifier.load(CASCADE_FILE);
  })();
}

// Deteksi semua wajah dalam satu berkas gambar -> [{ x, y, w, h }]
// dalam piksel GAMBAR ASLI (bukan gambar yang diperkecil).
async function detect(file) {
  if (!cv || !classifier) throw new Error('Detektor wajah belum siap');

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_DETECT_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const pixels = ctx.getImageData(0, 0, w, h);

  // cv.imread di worker tidak bisa dipakai (memeriksa instanceof
  // HTMLImageElement yang tidak ada di worker) — jadi Mat dibangun manual
  // dari buffer RGBA hasil canvas.
  const mat = new cv.Mat(h, w, cv.CV_8UC4);
  mat.data.set(pixels.data);

  let gray = null;
  let faces = null;
  try {
    gray = new cv.Mat();
    cv.cvtColor(mat, gray, cv.COLOR_RGBA2GRAY);
    cv.equalizeHist(gray, gray);

    faces = new cv.RectVector();
    // scaleFactor 1.1, minNeighbors 4: menyeimbangkan agar wajah kecil di
    // latar belakang tetap terdeteksi tanpa terlalu banyak kotak palsu.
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
    mat.delete();
    gray?.delete();
    faces?.delete();
  }
}

let initPromise = null;

self.onmessage = (e) => {
  const msg = e.data || {};

  if (msg.type === 'init') {
    if (!initPromise) {
      initPromise = initialize(msg.cascadeUrl);
    }
    initPromise.then(
      () => self.postMessage({ type: 'ready' }),
      (err) => {
        initPromise = null; // izinkan percobaan ulang
        self.postMessage({ type: 'init-error', error: String(err?.message || err) });
      }
    );
    return;
  }

  if (msg.type === 'detect') {
    const reply = (payload) => self.postMessage({ type: 'result', id: msg.id, ...payload });
    const run = async () => {
      if (!initPromise) throw new Error('Detektor wajah belum diinisialisasi');
      await initPromise;
      const boxes = await detect(msg.file);
      reply({ boxes });
    };
    run().catch((err) => {
      self.postMessage({ type: 'error', id: msg.id, error: String(err?.message || err) });
    });
  }
};
