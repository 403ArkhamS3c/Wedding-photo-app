import { useState } from 'react';

/**
 * Slot branding (logo + nama aplikasi) — dipasang di header setiap halaman.
 *
 * Aset logo & nama resmi menyusul. Konfigurasi lewat environment variable:
 *   VITE_APP_LOGO  path file logo (default: /logo.svg)
 *   VITE_APP_NAME  nama aplikasi (default: "Wedding Photo")
 *
 * Bila file logo belum diunggah (404), gambar otomatis disembunyikan dan
 * nama aplikasi tetap tampil — tidak ada aset logo buatan di repo ini.
 */
const LOGO_SRC = import.meta.env.VITE_APP_LOGO || '/logo.svg';
const APP_NAME = import.meta.env.VITE_APP_NAME || 'Wedding Photo';

export default function Brand({ className = '' }) {
  const [logoVisible, setLogoVisible] = useState(true);

  return (
    <span className={`sk-brand ${className}`.trim()}>
      {logoVisible && (
        <img
          src={LOGO_SRC}
          alt=""
          className="sk-brand-logo"
          onError={() => setLogoVisible(false)}
        />
      )}
      <span className="sk-brand-name">{APP_NAME}</span>
    </span>
  );
}
