import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Camera, Upload, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { useToast, readSakugaValue } from '../lib/controls';
import Toast from '../components/Toast';
import Field from '../components/Field';
import Brand from '../components/Brand';
import { API_URL } from '../lib/api';

export default function RegistrasiTamu() {
  const { guestCode } = useParams();
  const navigate = useNavigate();

  // Info acara (untuk sementara memakai nama generik; bisa diganti query asli)
  const eventInfo = { name: 'Acara Pernikahan', guestCode };
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);

  // State kamera langsung (live cam)
  const [camOpen, setCamOpen] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const captureInputRef = useRef(null); // fallback: input capture (ponsel)

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successData, setSuccessData] = useState(null);

  const nameRef = useRef(null);
  const submitRef = useRef(null);
  const errorRef = useRef(null);
  const { ref: toastRef, show } = useToast();

  // Pesan error dirender di atas kartu; di mobile pengguna biasanya sudah
  // berada di bawah (dekat tombol), jadi gulirkan pesan error ke tengah
  // layar agar terlihat — kalau tidak, terasa seperti tombol tidak bereaksi.
  useEffect(() => {
    if (errorMsg && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [errorMsg]);

  const handleFileChange = (e) => {
    const selected = e.target.files[0];
    if (selected) {
      setFile(selected);
      setPreview(URL.createObjectURL(selected));
      setErrorMsg('');
    }
    // reset supaya file yang sama bisa dipilih lagi
    e.target.value = '';
  };

  // ---- Kamera langsung (live cam) ----------------------------------------
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCamOpen(false);
  };

  const openCamera = async () => {
    setErrorMsg('');
    // navigator.mediaDevices hanya ada di konteks aman (https / localhost).
    // Di luar itu, jatuhkan ke input capture: ponsel langsung membuka kamera.
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      captureInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCamOpen(true);
    } catch (err) {
      setErrorMsg(
        'Kamera tidak bisa diakses. Izinkan akses kamera pada peramban, ' +
          'atau pilih berkas gambar.' +
          (err?.name ? ` (${err.name})` : '')
      );
      // Cadangan: di ponsel, input capture langsung membuka aplikasi kamera
      captureInputRef.current?.click();
    }
  };

  // Pasang stream ke <video> setelah panel kamera dirender
  useEffect(() => {
    if (camOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play?.().catch(() => {});
    }
  }, [camOpen]);

  // Hentikan kamera saat komponen dilepas (pindah halaman / tab ditutup)
  useEffect(() => () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  // Ambil frame dari video -> berkas gambar
  const captureSelfie = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const captured = new File([blob], `selfie-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setFile(captured);
      setPreview(URL.createObjectURL(captured));
      setErrorMsg('');
      stopCamera();
      show('Selfie diambil dari kamera.');
    }, 'image/jpeg', 0.92);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const name = readSakugaValue(nameRef).trim();

    if (!consent) {
      setErrorMsg('Anda harus menyetujui penyimpanan foto selfie Anda.');
      show('Centang persetujuan dulu ya!');
      return;
    }
    if (!file) {
      setErrorMsg('Silakan ambil selfie atau pilih berkas gambar.');
      show('Selfie belum dipilih.');
      return;
    }
    if (!name) {
      setErrorMsg('Nama lengkap wajib diisi.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    const formData = new FormData();
    formData.append('guest_code', guestCode);
    formData.append('name', name);
    formData.append('selfie', file);

    try {
      const response = await fetch(`${API_URL}/guests/register`, {
        method: 'POST',
        body: formData
      });

      const result = await response.json();

      if (response.ok) {
        setSuccessData(result);
        show('Pendaftaran berhasil! Selamat datang.');
      } else {
        setErrorMsg(result.error || 'Registrasi gagal. Silakan coba lagi.');
      }
    } catch (err) {
      setErrorMsg('Kesalahan koneksi server: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  // Tampilan Berhasil Registrasi (W-04)
  if (successData) {
    return (
      <div className="relative min-h-screen flex items-center justify-center p-4 overflow-hidden">

        <div className="relative z-10 bg-card max-w-md w-full p-7 sm:p-8 sk-card text-center space-y-5">
          <span className="sk-kicker justify-center">Pendaftaran Berhasil</span>
          <div
            className="w-16 h-16 mx-auto grid place-items-center rounded-full bg-ok/10 text-ok border border-line"
          >
            <CheckCircle2 size={34} strokeWidth={2.4} />
          </div>
          <div>
            <h2 className="text-2xl font-semibold">Pendaftaran Berhasil!</h2>
            <p className="text-sm text-dim mt-2 font-medium leading-relaxed">
              Data pendaftaran Anda tersimpan. Buka galeri pribadi untuk memilih
              foto-foto Anda kapan saja.
            </p>
          </div>

          <div className="sk-card-soft p-4 text-left space-y-2">
            <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-dim">
              Tautan Pribadi Anda
            </div>
            <div className="sk-code text-xs break-all">
              {window.location.origin}/gallery?token={successData.access_token}
            </div>
          </div>

          <button
            ref={submitRef}
            type="button"
            className="sk-btn sk-btn-full"
            onClick={() => navigate(`/gallery?token=${successData.access_token}`)}
          >
            Buka Galeri Foto Saya
          </button>
        </div>

        <Toast ref={toastRef} />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 overflow-hidden">

      {/* Container Registrasi Wajah (W-04) */}
      <div className="relative z-10 bg-card max-w-md w-full p-6 sm:p-8 sk-card space-y-5">
        <div className="text-center">
          <div className="mb-3">
            <Brand />
          </div>
          <span className="sk-kicker justify-center mb-3">Registrasi Tamu</span>
          <h2 className="text-2xl font-semibold">Daftarkan Diri Anda</h2>
          <p className="text-sm text-dim mt-1.5 font-medium">
            Acara:{' '}
            <span className="text-acc font-semibold">{eventInfo.name}</span>{' '}
            <span className="sk-code text-xs">{guestCode}</span>
          </p>
        </div>

        {errorMsg && (
          <div ref={errorRef} className="sk-alert sk-alert-error" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="sk-field-label">Nama Lengkap</div>
            <Field
              ref={nameRef}
              type="text"
              name="guest_name"
              placeholder="Masukkan nama Anda"
              autoComplete="name"
            />
          </div>

          {/* Oval Frame Preview Selfie (W-04) */}
          <div>
            <div className="sk-field-label">
              <Camera size={14} /> Foto Selfie
            </div>
            <div
              className="relative aspect-[3/4] w-44 mx-auto rounded-[50%] overflow-hidden flex items-center justify-center"
              style={{
                border: '1px dashed color-mix(in srgb, var(--color-ink) 38%, transparent)',
                background: 'var(--color-soft)',
              }}
            >
              {camOpen ? (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                  style={{ transform: 'scaleX(-1)' }}
                />
              ) : preview ? (
                <img src={preview} alt="Selfie Preview" className="w-full h-full object-cover" />
              ) : (
                <div className="text-center p-4 text-dim">
                  <Camera size={34} className="mx-auto mb-2 opacity-70" />
                  <span className="text-xs font-bold">Foto wajah lurus ke depan</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 justify-center mt-4">
              {!camOpen ? (
                <button type="button" onClick={openCamera} className="sk-btn-ghost">
                  <Camera size={14} />
                  <span>Ambil Selfie</span>
                </button>
              ) : (
                <>
                  <button type="button" onClick={captureSelfie} className="sk-btn-ghost">
                    <Camera size={14} />
                    <span>Ambil Foto</span>
                  </button>
                  <button type="button" onClick={stopCamera} className="sk-btn-ghost sk-btn-soft">
                    <X size={14} />
                    <span>Tutup Kamera</span>
                  </button>
                </>
              )}
              <label className="sk-btn-ghost sk-btn-soft cursor-pointer">
                <Upload size={14} />
                <span>Pilih Berkas</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              {/* Cadangan bila live cam tidak tersedia (mis. izin ditolak) */}
              <input
                ref={captureInputRef}
                type="file"
                accept="image/*"
                capture="user"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
            {camOpen && (
              <p className="text-center text-xs font-bold text-dim mt-2">
                Posisikan wajah di tengah bingkai, lalu klik “Ambil Foto”.
              </p>
            )}
            {file && !camOpen && (
              <p className="text-center text-xs font-bold text-acc mt-2">
                ✓ {file.name}
              </p>
            )}
          </div>

          {/* Persetujuan Data Wajah (Consent Checkbox) (W-04) */}
          <div className="sk-card-soft p-3.5 flex items-start gap-3">
            <ShieldCheck size={18} className="shrink-0 text-pri mt-0.5" />
            <div className="flex-1">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  name="consent"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5 w-4 h-4 shrink-0 accent-[#18181b] cursor-pointer"
                />
                <span className="text-sm leading-snug">
                  Saya menyetujui penyimpanan foto selfie saya untuk keperluan identifikasi tamu pada acara pernikahan ini.
                </span>
              </label>
            </div>
          </div>

          <button ref={submitRef} type="submit" disabled={loading} className="sk-btn sk-btn-full">
            {loading ? 'Mendaftarkan...' : 'Daftar Sekarang'}
          </button>
        </form>
      </div>

      <Toast ref={toastRef} />
    </div>
  );
}
