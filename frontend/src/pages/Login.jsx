import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { Lock, Mail, User, ShieldCheck } from 'lucide-react';
import { useToast, readSakugaValue } from '../lib/controls';
import Toast from '../components/Toast';
import Field from '../components/Field';
import Brand from '../components/Brand';
import { supabase } from '../lib/supabase';
import { API_URL } from '../lib/api';

export default function Login() {
  const navigate = useNavigate();

  // State untuk form
  const [isRegister, setIsRegister] = useState(false);
  const [role, setRole] = useState('pemilik_acara');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Landing page bisa mengarahkan ke sini dengan ?role=fotografer supaya
  // pilihan peran sudah terisi (hanya pre-fill UI — alur login tidak berubah)
  const [searchParams] = useSearchParams();
  const location = useLocation();

  // Tujuan asal dari RequireRole: ?next=/admin atau state.from. Bila tujuannya
  // /admin, halaman masuk tampil khusus admin (tanpa pilihan peran umum).
  const nextParam = searchParams.get('next') || '';
  const fromState = location.state?.from;
  const fromPath = fromState ? `${fromState.pathname || ''}${fromState.search || ''}` : '';
  const nextPath = nextParam || fromPath;
  const adminOnly = nextPath === '/admin' || nextPath.startsWith('/admin?') || nextPath.startsWith('/admin/');

  useEffect(() => {
    if (searchParams.get('role') === 'fotografer') setRole('fotografer');
  }, [searchParams]);

  useEffect(() => {
    if (adminOnly) setIsRegister(false);
  }, [adminOnly]);

  // Ref input: nilai dibaca saat submit
  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const submitRef = useRef(null);
  const { ref: toastRef, show } = useToast();

  // Aplikasi selalu mode terang — hapus sisa preferensi mode gelap lama
  // (tersimpan di localStorage oleh versi sebelumnya).
  useEffect(() => {
    localStorage.removeItem('theme');
    document.documentElement.classList.remove('dark');
  }, []);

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
      // Pindah akun/peran: bila masih ada sesi akun berbeda di peramban,
      // tutup dulu supaya data akun lama tidak terbaca dashboard berikutnya.
      const { data: beforeSwitch } = await supabase.auth.getSession();
      const prevEmail = beforeSwitch?.session?.user?.email;
      if (prevEmail && prevEmail.toLowerCase() !== email.toLowerCase()) {
        await supabase.auth.signOut();
      }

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

        // Pintu masuk admin: tolak akun non-admin dan bersihkan sesinya agar
        // tidak tertinggal setengah login.
        if (adminOnly && profile.role !== 'admin') {
          await supabase.auth.signOut();
          localStorage.removeItem('user');
          setErrorMsg('Akun ini bukan admin. Gunakan akun dengan peran admin.');
          return;
        }

        localStorage.setItem('user', JSON.stringify({ ...authData.user, role: profile.role }));

        if (profile.role === 'fotografer') navigate('/fotografer');
        else if (profile.role === 'admin') navigate('/admin', { replace: true });
        else navigate('/pemilik');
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
      {/* Card Login */}
      <div className="relative z-10 w-full max-w-md sk-card p-7 sm:p-8">
        {/* Header Logo & Judul */}
        <div className="text-center mb-7">
          <div className="mb-4">
            <Brand showLogo={false} />
          </div>
          <img
            src="/logo-nikahku.jpeg"
            alt="Logo nikahKu"
            className="w-20 h-20 mx-auto mb-4 object-contain mix-blend-multiply"
          />
          <h2 className="text-2xl font-semibold tracking-tight">
            {adminOnly ? 'Masuk Admin' : isRegister ? 'Buat Akun Baru' : 'Selamat Datang'}
          </h2>
          <p className="text-sm text-dim mt-1.5 font-normal">
            {adminOnly ? 'Khusus pengelola situs' : 'Aplikasi Pencocokan Foto Pernikahan'}
          </p>
        </div>

        {/* Notifikasi Error */}
        {errorMsg && (
          <div className="sk-alert sk-alert-error mb-5" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{errorMsg}</span>
          </div>
        )}

        {adminOnly && (
          <div className="sk-card-soft p-3 mb-5 flex items-start gap-2.5">
            <ShieldCheck size={16} className="text-acc shrink-0 mt-0.5" />
            <p className="text-xs font-medium text-dim leading-relaxed">
              Halaman ini hanya untuk admin. Masuk memakai akun yang sudah
              berperan admin; akun pemilik acara atau fotografer akan ditolak.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Pilihan Peran — segmented control (tidak dipakai di pintu admin) */}
          {!adminOnly && (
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
          )}

          {/* Input Nama Lengkap (Khusus Mode Registrasi) */}
          {isRegister && (
            <div>
              <div className="sk-field-label">
                <User size={14} /> Nama Lengkap
              </div>
              <Field
                ref={nameRef}
                type="text"
                name="fullname"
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
            <Field
              ref={emailRef}
              type="email"
              name="email"
              placeholder="nama@email.com"
              autoComplete="email"
            />
          </div>

          {/* Input Sandi */}
          <div>
            <div className="sk-field-label">
              <Lock size={14} /> Kata Sandi
            </div>
            <Field
              ref={passwordRef}
              type="password"
              name="password"
              placeholder="Kata sandi"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
            />
          </div>

          {/* Tombol Utama */}
          <button
            ref={submitRef}
            type="submit"
            disabled={loading}
            className="sk-btn sk-btn-full mt-2"
          >
            {loading ? 'Memproses...' : adminOnly ? 'Masuk Admin' : isRegister ? 'Buat Akun' : 'Masuk Sekarang'}
          </button>
        </form>

        {/* Masuk / daftar via Google (tidak dipakai di pintu admin) */}
        {!adminOnly && (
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
        )}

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
          {adminOnly ? (
            <p>
              Bukan admin?{' '}
              <Link to="/login" className="sk-link">
                Masuk di sini
              </Link>
            </p>
          ) : isRegister ? (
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

      {/* Toast pesan sukses */}
      <Toast ref={toastRef} />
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
