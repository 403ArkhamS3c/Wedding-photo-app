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

  if (!user) return <Navigate to="/" replace state={{ from: location }} />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;

  return children;
}
