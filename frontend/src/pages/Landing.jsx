import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Camera,
  Download,
  Heart,
  Images,
  Menu,
  ScanFace,
  Sparkles,
  X,
} from 'lucide-react';
import Reveal from '../components/Reveal';

/**
 * Landing page nikahKu — pintu masuk aplikasi (route "/").
 *
 * Halaman pengenalan: hero split, fitur, tiga langkah, CTA, dan footer.
 * Palet & font khusus halaman ini (Plus Jakarta Sans) — halaman aplikasi
 * lama tidak disentuh. Tombol terhubung ke route yang sudah ada:
 *   - "Masuk sebagai Fotografer" -> /login?role=fotografer
 *   - "Temukan Foto Saya"        -> /tamu/:kode (registrasi tamu)
 *   - footer "Pemilik Acara"     -> /login
 */

// Foto hero. Bila file belum tersedia (404), kolom kanan otomatis menjadi
// panel hijau solid — cukup letakkan /hero-nikahku.jpg di public/.
const HERO_IMG = '/hero-nikahku.jpg';

function scrollToId(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Form kecil: tamu memasukkan kode dari undangan -> halaman registrasi. */
function GuestCodeForm({ id }) {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    const value = code.trim().toUpperCase();
    if (!value) {
      setError('Masukkan kode tamu dari undangan Anda.');
      return;
    }
    navigate(`/tamu/${encodeURIComponent(value)}`);
  };

  return (
    <form onSubmit={submit} className="mt-4 max-w-md">
      <div className="flex gap-2">
        <label className="sr-only" htmlFor={id}>
          Kode tamu
        </label>
        <input
          id={id}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError('');
          }}
          placeholder="Masukkan kode tamu, contoh: LWW8QB"
          className="w-full min-w-0 rounded-xl border border-[#E9EEEA] bg-white px-4 py-3 text-sm text-[#263C34] placeholder:text-[#69766E]/70 focus:outline-none focus:ring-2 focus:ring-[#C6A77B]"
        />
        <button
          type="submit"
          className="shrink-0 rounded-xl bg-[#263C34] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#526D5C]"
        >
          Cari
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-[#a14a4a]">{error}</p>}
    </form>
  );
}

/** Tombol "Temukan Foto Saya" yang membuka form kode tamu di bawahnya. */
function FindMyPhotoButton({ variant = 'primary' }) {
  const [open, setOpen] = useState(false);
  const secondary = variant === 'secondary';

  return (
    <div className="w-full sm:w-auto">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`group inline-flex w-full items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-semibold transition-colors sm:w-auto ${
          secondary
            ? 'border border-[#263C34]/25 bg-white text-[#263C34] hover:bg-[#E9EEEA]'
            : 'bg-[#263C34] text-white hover:bg-[#526D5C]'
        }`}
      >
        <Heart size={16} strokeWidth={2.5} />
        Temukan Foto Saya
        <ArrowRight
          size={16}
          strokeWidth={2.5}
          className="transition-transform group-hover:translate-x-0.5"
        />
      </button>
      {open && (
        <GuestCodeForm id={secondary ? 'kode-tamu-hero' : 'kode-tamu-cta'} />
      )}
    </div>
  );
}

const FEATURES = [
  {
    icon: ScanFace,
    title: 'Face Recognition',
    desc: 'Temukan foto yang menampilkan dirimu melalui teknologi pengenalan wajah.',
  },
  {
    icon: Images,
    title: 'Personal Gallery',
    desc: 'Akses kumpulan foto pernikahan yang cocok dengan wajahmu.',
  },
  {
    icon: Download,
    title: 'Easy Download',
    desc: 'Lihat dan unduh foto dokumentasi yang menampilkan dirimu.',
  },
];

const STEPS = [
  { title: 'Daftar Wajah', desc: 'Masukkan kode acara dan unggah selfie.' },
  { title: 'Proses Pencocokan', desc: 'Sistem akan mencocokkan wajahmu dengan foto.' },
  { title: 'Temukan dan Unduh', desc: 'Lihat foto yang cocok dan unduh kenanganmu.' },
];

function BrandMark({ size = 'md' }) {
  const dims = size === 'sm' ? 'h-7 w-7' : 'h-9 w-9';
  return (
    <span className="inline-flex items-center gap-2.5">
      <img
        src="/logo-nikahku.jpeg"
        alt=""
        className={`${dims} rounded-md object-contain mix-blend-multiply`}
      />
      <span
        className={`font-extrabold tracking-tight text-[#263C34] ${
          size === 'sm' ? 'text-lg' : 'text-xl'
        }`}
      >
        nikahKu.
      </span>
    </span>
  );
}

export default function Landing() {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [heroOk, setHeroOk] = useState(true);

  const navItems = [
    { label: 'Beranda', action: () => scrollToId('beranda') },
    { label: 'Tentang', action: () => scrollToId('tentang') },
  ];

  return (
    <div className="lp-font min-h-screen bg-[#F8F9F8] text-[#263C34]">
      {/* ================= NAVBAR ================= */}
      <header className="sticky top-0 z-40 border-b border-[#E9EEEA] bg-[#F8F9F8]/90 backdrop-blur">
        <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <button type="button" onClick={() => scrollToId('beranda')} aria-label="nikahKu — beranda">
            <BrandMark />
          </button>

          {/* Menu desktop */}
          <div className="hidden items-center gap-8 md:flex">
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="text-sm font-medium text-[#69766E] transition-colors hover:text-[#263C34]"
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Hamburger mobile */}
          <button
            type="button"
            className="rounded-lg p-2 text-[#263C34] md:hidden"
            aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </nav>

        {/* Panel menu mobile */}
        {menuOpen && (
          <div className="border-t border-[#E9EEEA] bg-[#F8F9F8] px-5 py-3 md:hidden">
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  item.action();
                }}
                className="block w-full py-2.5 text-left text-sm font-medium text-[#69766E] transition-colors hover:text-[#263C34]"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* ================= HERO ================= */}
      <section id="beranda" className="mx-auto max-w-6xl px-5 pt-12 pb-16 sm:px-8 sm:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
          {/* Kolom kiri */}
          <Reveal>
            <span className="inline-flex items-center gap-2 rounded-full bg-[#E9EEEA] px-4 py-1.5 text-xs font-semibold tracking-wide text-[#526D5C]">
              <Sparkles size={14} strokeWidth={2.5} />
              Wedding Photo Platform
            </span>

            <h1 className="mt-6 text-4xl leading-[1.08] font-extrabold tracking-tight sm:text-5xl lg:text-[3.4rem]">
              Setiap Momen <br />
              Punya Cerita.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-[#69766E] sm:text-lg">
              nikahKu memudahkanmu menemukan dokumentasi pernikahan melalui
              teknologi pengenalan wajah. Tidak perlu lagi mencari foto satu
              per satu di antara ratusan dokumentasi.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => navigate('/login?role=fotografer')}
                className="group inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#263C34] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#526D5C] sm:w-auto"
              >
                <Camera size={16} strokeWidth={2.5} />
                Masuk sebagai Fotografer
                <ArrowRight
                  size={16}
                  strokeWidth={2.5}
                  className="transition-transform group-hover:translate-x-0.5"
                />
              </button>
              <FindMyPhotoButton variant="secondary" />
            </div>
          </Reveal>

          {/* Kolom kanan — foto (fallback: panel hijau) */}
          <Reveal delay={120}>
            <div className="relative aspect-[4/3] overflow-hidden rounded-3xl bg-[#263C34] lg:aspect-[5/4]">
              {heroOk ? (
                <img
                  src={HERO_IMG}
                  alt="Dokumentasi pernikahan"
                  className="h-full w-full object-cover object-[50%_35%]"
                  loading="eager"
                  decoding="async"
                  onError={() => setHeroOk(false)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <div className="relative flex h-28 w-28 items-center justify-center rounded-full border border-white/25">
                    <Camera size={44} strokeWidth={1.5} className="text-[#C6A77B]" />
                    <Heart
                      size={18}
                      className="absolute -top-2 -right-1 fill-[#C6A77B] text-[#C6A77B]"
                    />
                  </div>
                </div>
              )}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ================= FITUR ================= */}
      <section id="tentang" className="border-y border-[#E9EEEA] bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <Reveal>
            <h2 className="text-center text-2xl font-extrabold tracking-tight sm:text-3xl">
              Kenangan yang Lebih Mudah Ditemukan.
            </h2>
          </Reveal>

          <div className="mt-12 grid gap-10 md:grid-cols-3 md:gap-0">
            {FEATURES.map((feature, i) => (
              <Reveal
                key={feature.title}
                delay={i * 90}
                className={`md:px-8 ${
                  i > 0 ? 'md:border-l md:border-[#E9EEEA]' : ''
                }`}
              >
                <div className="text-center">
                  <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#E9EEEA]">
                    <feature.icon size={26} strokeWidth={2} className="text-[#263C34]" />
                  </span>
                  <h3 className="mt-5 text-base font-bold">{feature.title}</h3>
                  <p className="mx-auto mt-2 max-w-[15rem] text-sm leading-relaxed text-[#69766E]">
                    {feature.desc}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ================= TIGA LANGKAH ================= */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <Reveal>
            <h2 className="text-center text-2xl font-extrabold tracking-tight sm:text-3xl">
              Temukan fotomu dalam tiga langkah.
            </h2>
          </Reveal>

          <div className="mt-12 grid gap-8 sm:gap-6 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-start md:gap-4">
            {STEPS.map((step, i) => (
              <div key={step.title} className="contents">
                <Reveal delay={i * 90} className="text-center">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#526D5C] text-sm font-bold text-white">
                    {i + 1}
                  </span>
                  <h3 className="mt-4 text-base font-bold">{step.title}</h3>
                  <p className="mx-auto mt-1.5 max-w-[14rem] text-sm leading-relaxed text-[#69766E]">
                    {step.desc}
                  </p>
                </Reveal>
                {i < STEPS.length - 1 && (
                  <ArrowRight
                    size={22}
                    strokeWidth={2}
                    className="mx-auto hidden text-[#69766E] md:mt-6 md:block"
                    aria-hidden="true"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================= CTA ================= */}
      <section className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-20">
        <Reveal>
          <div className="overflow-hidden rounded-3xl bg-[#263C34] px-7 py-10 sm:px-12 sm:py-12">
            <div className="max-w-xl">
              <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                Jangan Biarkan Momen Berharga Terlewat.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-white/75 sm:text-base">
                Mulai temukan setiap kenangan yang tersimpan dalam dokumentasi
                pernikahan.
              </p>
              <div className="mt-6 text-white [&_input]:bg-white/10 [&_input]:border-white/20 [&_input]:text-white [&_input]:placeholder:text-white/50">
                <FindMyPhotoButton />
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ================= FOOTER ================= */}
      <footer className="border-t border-[#E9EEEA] bg-white">
        <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
          <div className="flex flex-col items-center gap-6 md:flex-row md:justify-between">
            <BrandMark size="sm" />

            <div className="flex items-center gap-4 text-sm text-[#69766E]">
              <button
                type="button"
                onClick={() => scrollToId('beranda')}
                className="font-medium transition-colors hover:text-[#263C34]"
              >
                Beranda
              </button>
              <span className="text-[#E9EEEA]">|</span>
              <button
                type="button"
                onClick={() => scrollToId('tentang')}
                className="font-medium transition-colors hover:text-[#263C34]"
              >
                Tentang
              </button>
            </div>

            <p className="text-sm text-[#69766E]">
              © 2026 nikahKu. All rights reserved.
            </p>
          </div>

          <div className="mt-8 flex justify-center md:justify-end">
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[#263C34] underline decoration-[#C6A77B] decoration-2 underline-offset-4 transition-colors hover:text-[#526D5C]"
            >
              Pemilik Acara? Masuk di Sini
              <ArrowRight
                size={15}
                strokeWidth={2.5}
                className="transition-transform group-hover:translate-x-0.5"
              />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
