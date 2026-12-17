// Deteksi wajah KLASIK di browser memakai OpenCV.js (metode Viola–Jones /
// Haar cascade, 2001) — bukan AI, bukan deep learning: tidak ada jaringan
// saraf, tidak ada model yang dilatih/diunduh, dan tidak ada data yang
// dikirim ke pihak ketiga. Hanya dipakai saat fotografer mengunggah foto
// agar sistem tahu koordinat wajah untuk membuat thumbnail crop kecil.

const OPENCV_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://unpkg.com/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js',
  'https://docs.opencv.org/4.13.0/opencv.js',
];

const CASCADE_FILE = 'haarcascade_frontalface_default.xml';
const CASCADE_URL = `${import.meta.env.BASE_URL || '/'}cascades/${CASCADE_FILE}`;

let cvPromise = null;
let classifierPromise = null;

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

// Muat OpenCV.js (±10 MB, hanya sekali per sesi peramban). Menangani dua
// gaya build: yang mengembalikan Promise dan yang memakai onRuntimeInitialized.
async function loadOpenCV() {
  if (!cvPromise) {
    cvPromise = (async () => {
      let lastError = null;
      for (const src of OPENCV_SOURCES) {
        try {
          if (!window.cv) await loadScript(src);
          if (!window.cv) continue;
          let cv = window.cv;
          if (typeof cv.then === 'function') {
            cv = await cv; // build gaya modularize (Promise)
          } else if (!cv.Mat) {
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('OpenCV terlalu lama siap')), 60000);
              cv.onRuntimeInitialized = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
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

// Pra-muat detektor agar unggahan pertama tidak terasa lama.
// Gagal memuat bukan error fatal: unggah tetap jalan tanpa deteksi wajah.
export async function preloadFaceDetector() {
  await getClassifier();
}

// Deteksi semua wajah dalam satu berkas gambar.
// Mengembalikan array kotak dalam piksel: [{ x, y, w, h }].
// Bila detektor gagal dimuat, kembalikan array kosong (unggah tetap jalan,
// foto nanti tampil sebagai foto utuh di galeri tamu).
export async function detectFaces(file) {
  const { cv, classifier } = await getClassifier();

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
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
    // scaleFactor 1.1, minNeighbors 4: menyeimbangkan agar wajah kecil di
    // latar belakang tetap terdeteksi tanpa terlalu banyak kotak palsu.
    const minSide = Math.max(36, Math.round(Math.min(canvas.width, canvas.height) * 0.06));
    classifier.detectMultiScale(
      gray, faces, 1.1, 4, 0,
      new cv.Size(minSide, minSide),
      new cv.Size(0, 0)
    );

    const boxes = [];
    for (let i = 0; i < faces.size(); i++) {
      const rect = faces.get(i);
      boxes.push({ x: rect.x, y: rect.y, w: rect.width, h: rect.height });
    }
    return boxes;
  } finally {
    img?.delete();
    gray?.delete();
    faces?.delete();
  }
}
