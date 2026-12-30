import { supabase } from './supabase';

/**
 * Sumber kebenaran autentikasi aplikasi.
 *
 * Sebelumnya setiap halaman membaca `localStorage.user` (cache) langsung,
 * sehingga saat pengguna pindah peran (Fotografer <-> Pemilik) di tab yang
 * sama, dashboard bisa memakai identitas/peran basi -> halaman kosong atau
 * data akun lama. Sekarang:
 *   - SESI Supabase (hidup) yang menentukan siapa pengguna,
 *   - peran diambil dari tabel profiles (cadangan: metadata, lalu cache),
 *   - cache localStorage hanya dipertahankan sebagai cadangan terakhir
 *     dan selalu disinkronkan ulang dari sesi yang benar.
 */

const VALID_ROLES = ['pemilik_acara', 'fotografer', 'admin'];

/** Halaman tujuan per peran. */
export function homeFor(role) {
  if (role === 'fotografer') return '/fotografer';
  if (role === 'admin') return '/admin';
  return '/pemilik';
}

/**
 * Ambil pengguna dari sesi Supabase yang hidup.
 * @returns {Promise<{id: string, email: string, role: string}|null>}
 *          null bila tidak ada sesi (atau sesi sudah kedaluwarsa).
 */
export async function getAuthUser() {
  let user;
  try {
    const { data } = await supabase.auth.getSession();
    user = data?.session?.user || null;
  } catch {
    user = null;
  }

  if (!user) {
    // Tidak ada sesi -> buang cache basi supaya tidak dipakai halaman lain.
    localStorage.removeItem('user');
    return null;
  }

  // 1. Peran dari tabel profiles (sumber resmi; RLS: baris sendiri)
  let role = null;
  let fullName = null;
  try {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .maybeSingle();
    if (profile?.role) {
      role = profile.role;
      fullName = profile.full_name ?? null;
    }
  } catch {
    /* jaringan/RLS bermasalah -> lanjut ke cadangan di bawah */
  }

  // 2. Metadata user (dipasang saat registrasi)
  const meta = user.user_metadata || {};
  if (!role && VALID_ROLES.includes(meta.role)) role = meta.role;

  // 3. Cache lama — hanya bila milik user yang sama (anti data campur)
  if (!role) {
    try {
      const cached = JSON.parse(localStorage.getItem('user') || 'null');
      if (cached && cached.id === user.id && VALID_ROLES.includes(cached.role)) {
        role = cached.role;
      }
    } catch {
      /* cache rusak -> abaikan */
    }
  }

  // Default sama dengan Login.jsx bila peran belum tersimpan di mana pun.
  if (!role) role = 'pemilik_acara';

  const result = {
    ...user,
    role,
    full_name: fullName ?? meta.full_name ?? null,
  };

  // Sinkronkan cache agar halaman lain yang masih membaca localStorage
  // ikut memakai identitas terbaru.
  try {
    localStorage.setItem('user', JSON.stringify(result));
  } catch {
    /* penyimpanan penuh/diizinkan -> abaikan */
  }

  return result;
}
