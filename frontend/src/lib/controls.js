import { useEffect, useRef, useCallback } from 'react';

/**
 * Kontrol UI bawaan aplikasi (pengganti skrip sakuga-vfx).
 *
 * Sebelumnya tombol/input/toast memakai custom element sakuga-vfx yang
 * menjalankan kanvas partikel + loop requestAnimationFrame pada setiap klik
 * dan ketikan. Semua diganti elemen HTML biasa bergaya CSS: nol animasi
 * dekoratif, tanpa beban jalan di latar belakang.
 */

/**
 * Pasang listener event pada elemen referensi.
 *
 *   const ref = useRef();
 *   useSakugaEvent... -> useNativeEvent(ref, 'input', (e) => setName(e.target.value));
 */
export function useNativeEvent(ref, type, handler) {
  const saved = useRef(handler);

  // Simpan handler terbaru setelah render (bukan saat render, aturan React)
  useEffect(() => {
    saved.current = handler;
  });

  useEffect(() => {
    const el = ref && ref.current;
    if (!el || typeof el.addEventListener !== 'function') return undefined;

    const listener = (e) => saved.current(e, el);
    el.addEventListener(type, listener);
    return () => el.removeEventListener(type, listener);
  }, [ref, type]);
}

/**
 * Dapatkan fungsi show(message) untuk <Toast ref={...}>.
 *
 *   const { ref: toastRef, show } = useToast();
 *   <Toast ref={toastRef} />
 *   show('Acara berhasil dibuat');
 */
export function useToast() {
  const ref = useRef(null);

  const show = useCallback((message) => {
    const el = ref.current;
    if (el && typeof el.show === 'function') el.show(message);
  }, []);

  return { ref, show };
}

/** Baca nilai <input> lewat ref (input tidak dikendalikan React). */
export function readSakugaValue(ref, fallback = '') {
  const el = ref && ref.current;
  if (!el) return fallback;
  return typeof el.value === 'string' ? el.value : fallback;
}
