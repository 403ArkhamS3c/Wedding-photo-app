import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { getAuthUser, homeFor } from '../lib/auth';

/**
 * Penjaga rute dashboard.
 *
 * Sebelumnya /pemilik dan /fotografer bisa dibuka tanpa cek sesi sama sekali
 * (halaman kosong bila belum login atau perannya salah). Komponen ini:
 *   - belum login            -> dialihkan ke halaman masuk,
 *   - peran tidak cocok      -> dialihkan ke dashboard yang benar,
 *   - sesi valid & cocok     -> halaman ditampilkan.
 *
 * Pemeriksaan berjalan sekali per kunjungan rute memakai sesi Supabase yang
 * hidup (lib/auth), bukan cache localStorage.
 */
export default function RequireRole({ roles, children }) {
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready'
  const [user, setUser] = useState(null);
  const location = useLocation();

  useEffect(() => {
    let active = true;
    (async () => {
      const authUser = await getAuthUser();
      if (!active) return;
      setUser(authUser);
      setStatus('ready');
    })();
    return () => {
      active = false;
    };
  }, []);

  if (status === 'loading') {
    return (
      <div className="sk-loading">
        <div className="sk-spinner" />
        <p>Memeriksa sesi...</p>
      </div>
    );
  }

  if (!user) {
    // Bawa tujuan asal (mis. /admin) agar halaman masuk bisa menampilkan
    // form yang sesuai dan kembali ke sana setelah berhasil masuk.
    const next = `${location.pathname}${location.search || ''}`;
    const loginTo = next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
    return <Navigate to={loginTo} replace state={{ from: location }} />;
  }
  if (!roles.includes(user.role)) {
    // Bawa pesan ke dashboard tujuan agar pengguna paham sesinya sudah
    // berganti peran (mis. satu browser dipakai untuk dua peran sekaligus).
    return (
      <Navigate
        to={homeFor(user.role)}
        replace
        state={{ roleNotice: user.role, from: location }}
      />
    );
  }

  return children;
}
