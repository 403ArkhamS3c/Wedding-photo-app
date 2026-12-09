// Kompresi foto sebelum dikirim ke backend.
// Vercel membatasi ukuran body request ke 4,5 MB, sedangkan foto mentah dari
// HP bisa 5–8 MB. Foto diperkecil ke maksimal 1920 px lalu dikodekan ulang
// sebagai JPEG berkualitas 82%. Bila hasil kompresi lebih besar dari aslinya
// (mis. gambar yang sudah kecil), file asli dipakai apa adanya.

export async function compressImage(file, { maxSize = 1920, quality = 0.82 } = {}) {
  if (!file || !file.type.startsWith('image/')) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'foto';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    // Bila gambar tidak bisa dibaca (format aneh), kirim file apa adanya
    return file;
  }
}

// Kompresi banyak file berurutan (urutan dipertahankan)
export async function compressImages(files) {
  const out = [];
  for (const file of files) out.push(await compressImage(file));
  return out;
}
