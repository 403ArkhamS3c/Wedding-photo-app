import { useState } from 'react';

/**
 * Slot branding (logo + nama aplikasi) — dipasang di header setiap halaman.
 *
 * Default memakai logo & nama resmi nikahKu. Bisa ditimpa lewat environment
 * variable:
 *   VITE_APP_LOGO  path file logo (default: /logo-nikahku.jpeg)
 *   VITE_APP_NAME  nama aplikasi (default: "nikahKu")
 *
 * Bila file logo tidak ditemukan (404), gambar otomatis disembunyikan dan
 * nama aplikasi tetap tampil.
 */
const LOGO_SRC = import.meta.env.VITE_APP_LOGO || '/logo-nikahku.jpeg';
const APP_NAME = import.meta.env.VITE_APP_NAME || 'nikahKu';

export default function Brand({ className = '', showLogo = true }) {
  const [logoVisible, setLogoVisible] = useState(true);

  return (
    <span className={`sk-brand ${className}`.trim()}>
      {showLogo && logoVisible && (
        <img
          src={LOGO_SRC}
          alt=""
          className="sk-brand-logo mix-blend-multiply"
          onError={() => setLogoVisible(false)}
        />
      )}
      <span className="sk-brand-name">{APP_NAME}</span>
    </span>
  );
}
