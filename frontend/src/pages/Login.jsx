import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Moon, Sun, Lock, Mail, User } from 'lucide-react';
import { useSakugaToast, readSakugaValue } from '../lib/sakuga';
import { supabase } from '../lib/supabase';
import { API_URL } from '../lib/api';

export default function Login() {
  const navigate = useNavigate();

  // State untuk form
  const [isRegister, setIsRegister] = useState(false);
  const [role, setRole] = useState('pemilik_acara');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Ref elemen sakuga: nilai dibaca saat submit
  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const submitRef = useRef(null);
  const { ref: toastRef, show } = useSakugaToast();

  // State & Logika untuk Dark Mode
  const [isDarkMode, setIsDarkMode] = useState(
    localStorage.getItem('theme') === 'dark' ||
    (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  /**
   * Membuat baris profil untuk user yang SUDAH login (punya JWT).
   *
   * Dulu INSERT dilakukan langsung saat signUp. Jika konfirmasi email aktif,
   * signUp tidak mengembalikan sesi -> INSERT jalan sebagai role anon yang
   * sering tidak punya hak INSERT -> error "Permission denied for table
   * profiles". Sekarang:
   *   1. INSERT langsung dari klien (cara paling ringan), atau
   *   2. fallback ke backend POST /api/profiles/ensure (service_role),
   *      yang melewati RLS maupun GRANT apa pun di project Supabase.
   */
  const ensureProfile = async (user, session, meta) => {
    const roleValue = ['pemilik_acara', 'fotografer', 'admin'].includes(meta?.role)
      ? meta.role
      : 'pemilik_acara';
    const fullNameValue = meta?.full_name || null;

    const { error } = await supabase.from('profiles').insert([
      { id: user.id, role: roleValue, full_name: fullNameValue },
    ]);
    if (!error) return;
    if (error.code === '23505') return; // sudah ada (registrasi ganda) -> biarkan

    if (!session) throw error;

    const resp = await fetch(`${API_URL}/profiles/ensure`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ role: roleValue, full_name: fullNameValue }),
    });
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(body.error || error.message);
    }
  };

  /**
   * Setelah kembali dari OAuth Google, Supabase menyimpan sesi di peramban.
   * Halaman ini menuntaskan prosesnya: buat profil (kalau belum ada) lalu
   * arahkan ke dashboard sesuai peran.
   */
  useEffect(() => {
    let active = true;

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== 'SIGNED_IN' || !session) return;
      // Penanda bahwa ini memang alur Google (dipasang saat tombol ditekan)
      const pendingRole = sessionStorage.getItem('pending_role');
      if (!pendingRole) return; // login password biasa ditangani handleSubmit
      sessionStorage.removeItem('pending_role');

      (async () => {
        try {
          const meta = session.user.user_metadata || {};
          await ensureProfile(session.user, session, {
            role: pendingRole,
            full_name: meta.full_name || meta.name || '',
          });
          const { data: profile } = await supabase
            .from('profiles')
            .select('role')
            .eq('id', session.user.id)
            .maybeSingle();
          if (!active || !profile) return;
          localStorage.setItem('user', JSON.stringify({ ...session.user, role: profile.role }));
          show('Berhasil masuk dengan Google!');
          if (profile.role === 'fotografer') navigate('/fotografer');
          else if (profile.role === 'admin') navigate('/admin');
          else navigate('/pemilik');
        } catch (err) {
          if (active) setErrorMsg(err.message || 'Gagal menyiapkan profil.');
        }
      })();
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [navigate, show]);

  // Masuk / daftar memakai akun Google (butuh provider diaktifkan di Supabase)
  const signInWithGoogle = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      sessionStorage.setItem('pending_role', role);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
      if (error) throw error;
      // Peramban akan dialihkan ke halaman Google; halaman ini tidak dilanjutkan
    } catch (err) {
      sessionStorage.removeItem('pending_role');
      setLoading(false);
      const msg = err.message || '';
      setErrorMsg(
        /provider|not enabled|unsupported/i.test(msg)
          ? 'Login Google belum diaktifkan. Aktifkan provider Google di Supabase Dashboard (lihat bagian “Login Google” di README).'
          : msg || 'Gagal memulai login Google.'
      );
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const fullName = readSakugaValue(nameRef).trim();
    const email = readSakugaValue(emailRef).trim();
    const password = readSakugaValue(passwordRef);

    if (!email || !password) {
      setErrorMsg('Email dan kata sandi wajib diisi.');
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setErrorMsg('Format email belum benar, cek lagi ya.');
      return;
    }
    if (isRegister && !fullName) {
      setErrorMsg('Nama lengkap wajib diisi.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      if (isRegister) {
        // Simpan peran & nama di metadata user supaya tersedia saat login
        // pertama nanti (saat profil benar-benar dibuat).
        const { data: authData, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { role, full_name: fullName } },
        });
        if (authError) throw authError;

        if (authData.session) {
          // Konfirmasi email nonaktif -> langsung ada sesi, buat profil sekarang.
          await ensureProfile(authData.user, authData.session, { role, full_name: fullName });
          show('Registrasi berhasil! Silakan login.');
          setIsRegister(false);
        } else {
          // Konfirmasi email aktif -> TANPA sesi, jangan INSERT sebagai anon
          // (dulu inilah sumber "Permission denied for table profiles").
          // Profil dibuat otomatis pada login pertama.
          show('Email konfirmasi sudah dikirim. Cek inbox/Spam, lalu masuk.');
          setIsRegister(false);
        }
      } else {
        const { data: authData, error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;

        let { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('role, full_name')
          .eq('id', authData.user.id)
          .maybeSingle();

        if (!profile) {
          // Profil belum ada (mis. registrasi sebelum email dikonfirmasi,
          // atau INSERT saat registrasi dulu gagal) -> buat sekarang.
          const meta = authData.user.user_metadata || {};
          await ensureProfile(authData.user, authData.session, meta);
          const retry = await supabase
            .from('profiles')
            .select('role, full_name')
            .eq('id', authData.user.id)
            .maybeSingle();
          profile = retry.data;
          profileError = retry.error;
        }

        if (profileError || !profile) throw new Error('Data profil tidak ditemukan.');

        localStorage.setItem('user', JSON.stringify({ ...authData.user, role: profile.role }));

        if (profile.role === 'pemilik_acara') navigate('/pemilik');
        else if (profile.role === 'fotografer') navigate('/fotografer');
        else if (profile.role === 'admin') navigate('/admin');
      }
    } catch (err) {
      const raw = err.message || 'Terjadi kesalahan';
      const map = {
        'Invalid login credentials': 'Email atau kata sandi salah.',
        'User already registered': 'Email ini sudah terdaftar. Silakan masuk.',
        'Password should be at least 6 characters': 'Kata sandi minimal 6 karakter.',
        'Permission denied for table profiles':
          'Gagal menyimpan profil. Pastikan backend Node (port 5000) sedang berjalan, lalu coba lagi.',
      };
      setErrorMsg(map[raw] || raw);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4">
      {/* Tombol Toggle Tema (Kanan Atas) */}
      <button
        onClick={() => setIsDarkMode(!isDarkMode)}
        aria-label="Ganti tema terang / gelap"
        className="sk-btn-ghost absolute top-6 right-6 z-10 justify-center"
        style={{ width: 46, height: 46, borderRadius: '50%', padding: 0 }}
      >
        {isDarkMode ? <Sun size={19} /> : <Moon size={19} />}
      </button>

      {/* Card Login */}
      <div className="relative z-10 w-full max-w-md sk-card p-7 sm:p-8">
        {/* Header Logo & Judul */}
        <div className="text-center mb-7">
          <span className="sk-kicker justify-center mb-4">Wedding Photo</span>
          <div className="w-12 h-12 mx-auto mb-4 grid place-items-center rounded-xl bg-pri text-pri-ink">
            <User size={22} strokeWidth={2} />
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {isRegister ? 'Buat Akun Baru' : 'Selamat Datang'}
          </h2>
          <p className="text-sm text-dim mt-1.5 font-normal">
            Aplikasi Pencocokan Foto Pernikahan
          </p>
        </div>

        {/* Notifikasi Error */}
        {errorMsg && (
          <div className="sk-alert sk-alert-error mb-5" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Pilihan Peran — segmented control */}
          <div>
            <div className="sk-field-label">Masuk sebagai</div>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-[10px] bg-soft border border-line">
              {[
                { value: 'pemilik_acara', label: 'Pemilik Acara' },
                { value: 'fotografer', label: 'Fotografer' },
              ].map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setRole(r.value)}
                  aria-pressed={role === r.value}
                  className={`py-2 rounded-lg text-sm transition ${
                    role === r.value
                      ? 'bg-card text-ink font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-dim hover:text-ink'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {/* Input Nama Lengkap (Khusus Mode Registrasi) */}
          {isRegister && (
            <div>
              <div className="sk-field-label">
                <User size={14} /> Nama Lengkap
              </div>
              <sakuga-input
                ref={nameRef}
                type="text"
                name="fullname"
                label="Nama lengkap"
                placeholder="Nama lengkap"
                autoComplete="name"
              />
            </div>
          )}

          {/* Input Email */}
          <div>
            <div className="sk-field-label">
              <Mail size={14} /> Email
            </div>
            <sakuga-input
              ref={emailRef}
              type="email"
              name="email"
              label="Email"
              placeholder="nama@email.com"
              autoComplete="email"
            />
          </div>

          {/* Input Sandi */}
          <div>
            <div className="sk-field-label">
              <Lock size={14} /> Kata Sandi
            </div>
            <sakuga-input
              ref={passwordRef}
              type="password"
              name="password"
              label="Kata sandi"
              placeholder="Kata sandi"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
            />
          </div>

          {/* Tombol Utama */}
          <sakuga-button
            ref={submitRef}
            type="submit"
            disabled={loading}
            className="sk-btn-full mt-2"
          >
            {loading ? 'Memproses...' : isRegister ? 'Buat Akun' : 'Masuk Sekarang'}
          </sakuga-button>
        </form>

        {/* Masuk / daftar via Google */}
        <div className="mt-5 space-y-3">
          <div className="flex items-center gap-3 text-[11px] font-bold tracking-[0.14em] uppercase text-dim">
            <span className="flex-1 h-px bg-line" />
            atau
            <span className="flex-1 h-px bg-line" />
          </div>
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={loading}
            className="sk-btn-ghost w-full justify-center"
            style={{ padding: '10px 14px', fontSize: 14, opacity: loading ? 0.6 : 1 }}
          >
            <GoogleIcon />
            Lanjutkan dengan Google
          </button>
        </div>

        {/* Lupa password? (W-01 v1.1, FR-32) */}
        {!isRegister && (
          <div className="text-center mt-4">
            <Link to="/lupa-password" className="sk-link text-sm">
              Lupa password?
            </Link>
          </div>
        )}

        {/* Footer Text (Toggle Mode Login / Register) */}
        <div className="text-center mt-7 text-sm text-dim font-medium">
          {isRegister ? (
            <p>
              Sudah punya akun?{' '}
              <button type="button" onClick={() => setIsRegister(false)} className="sk-link">
                Masuk
              </button>
            </p>
          ) : (
            <p>
              Belum punya akun?{' '}
              <button type="button" onClick={() => setIsRegister(true)} className="sk-link">
                Daftar Gratis
              </button>
            </p>
          )}
        </div>
      </div>

      {/* Toast ala sakuga untuk pesan sukses */}
      <sakuga-toast
        ref={toastRef}
        style={{ position: 'fixed', right: 24, bottom: 24 }}
      />
    </div>
  );
}

/** Ikon Google (empat warna resmi) untuk tombol login sosial. */
function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </svg>
  );
}
