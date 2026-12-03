import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Moon, Sun, Lock, Mail, User } from 'lucide-react';
import { useSakugaToast, readSakugaValue } from '../lib/sakuga';
import { supabase } from '../lib/supabase';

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

    const resp = await fetch(`${import.meta.env.VITE_API_URL}/profiles/ensure`, {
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
