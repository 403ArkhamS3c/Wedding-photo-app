import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Camera, Upload, CheckCircle2, ShieldCheck, Check, X } from 'lucide-react';
import { useToast, readSakugaValue } from '../lib/controls';
import Toast from '../components/Toast';
import Field from '../components/Field';
import Brand from '../components/Brand';
import { API_URL } from '../lib/api';
import { compressImages } from '../utils/compressImage';

const MAX_EVENT_PHOTOS = 5;
// Batas gabungan berkas yang dikirim: backend di Vercel menerima badan
// request maksimal 4,5 MB, jadi total dijaga di bawah 4 MB.
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

export default function RegistrasiTamu() {
  const { guestCode } = useParams();
  const navigate = useNavigate();

  // Info acara dari backend: nama asli + apakah fotografer sudah unggah foto
  // (tanpa URL foto — foto baru tampil setelah pencocokan wajah)
  const [eventInfo, setEventInfo] = useState({ name: 'Acara Pernikahan', hasPhotos: false });
  const [previewLoading, setPreviewLoading] = useState(true);
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);

  // Foto acara pilihan tamu (opsional bila fotografer sudah unggah foto)
  const [photoFiles, setPhotoFiles] = useState([]);
  const [photoPreviews, setPhotoPreviews] = useState([]);

  // State kamera langsung (live cam)
  const [camOpen, setCamOpen] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const captureInputRef = useRef(null); // fallback: input capture (ponsel)

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successData, setSuccessData] = useState(null);
  // Opsi foto hasil pencocokan: ID yang dipilih tamu + foto yang sedang diproses
  const [selectedMatchedIds, setSelectedMatchedIds] = useState([]);
  const [matchedBusyId, setMatchedBusyId] = useState(null);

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

  // Muat info acara (nama + apakah fotografer sudah unggah foto) begitu kode
  // tamu diketahui. Hasilnya hanya menentukan apakah selfie wajib — tidak ada
  // foto acara yang ditampilkan sebelum wajah tamu lolos pencocokan.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch(
          `${API_URL}/guests/event-preview?code=${encodeURIComponent(guestCode)}`
        );
        const result = await response.json();
        if (!alive) return;
        if (response.ok) {
          setEventInfo({
            name: result.name || 'Acara Pernikahan',
            hasPhotos: !!result.has_photos,
          });
        } else if (response.status === 404) {
          setErrorMsg('Kode tamu tidak valid. Periksa lagi tautan undangan Anda.');
        }
      } catch {
        // Backend belum terjangkau — tampilan netral tanpa preview;
        // pengiriman form tetap dicoba (respons error muncul sendiri)
      } finally {
        if (alive) setPreviewLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [guestCode]);

  // Pratinjau mini foto acara terpilih; URL dicabut saat daftar berubah
  useEffect(() => {
    const urls = photoFiles.map((f) => URL.createObjectURL(f));
    setPhotoPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [photoFiles]);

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

  // Tambahkan foto acara (boleh lebih dari satu, maks 5)
  const handlePhotoChange = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;
    setErrorMsg('');
    try {
      // Dikecilkan dulu (maks 1920 px, JPEG 82%) seperti unggahan fotografer
      const compressed = await compressImages(picked);
      setPhotoFiles((prev) => [...prev, ...compressed].slice(0, MAX_EVENT_PHOTOS));
    } catch {
      setErrorMsg('Foto gagal dibaca. Coba berkas gambar lain.');
    }
  };

  const removePhoto = (index) => {
    setPhotoFiles((prev) => prev.filter((_, i) => i !== index));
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
      setErrorMsg('Anda harus menyetujui penyimpanan foto Anda.');
      show('Centang persetujuan dulu ya!');
      return;
    }
    if (!name) {
      setErrorMsg('Nama lengkap wajib diisi.');
      return;
    }
    // Cabang A (fotografer sudah unggah foto): selfie wajib agar identitas
    // & pencocokan tetap tersedia. Cabang B (belum ada foto): selfie boleh
    // dilewati, tapi minimal satu foto wajib ada — selfie pun dihitung dan
    // akan dijadikan foto acara pertama oleh backend.
    if (eventInfo.hasPhotos) {
      if (!file) {
        setErrorMsg('Silakan ambil selfie atau pilih berkas gambar.');
        show('Selfie belum dipilih.');
        return;
      }
    } else if (!file && photoFiles.length === 0) {
      setErrorMsg('Fotografer belum mengunggah foto — unggah minimal satu foto Anda.');
      show('Foto belum dipilih.');
      return;
    }
    const totalBytes = photoFiles.reduce((n, f) => n + f.size, 0) + (file ? file.size : 0);
    if (totalBytes > MAX_TOTAL_BYTES) {
      setErrorMsg('Total foto terlalu besar (maks 4 MB). Kurangi jumlah atau ukuran foto.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    const formData = new FormData();
    formData.append('guest_code', guestCode);
    formData.append('name', name);
    if (file) formData.append('selfie', file);
    photoFiles.forEach((f) => formData.append('photo', f));

    try {
      const response = await fetch(`${API_URL}/guests/register`, {
        method: 'POST',
        body: formData
      });

      const result = await response.json();

      if (response.ok) {
        const matched = Array.isArray(result.matched_photos) ? result.matched_photos : [];
        setSelectedMatchedIds(matched.map((p) => p.id));
        setSuccessData(result);
        show(result.photos_added > 0 ? 'Pendaftaran berhasil! Foto Anda masuk galeri.' : 'Pendaftaran berhasil! Selamat datang.');
      } else {
        setErrorMsg(result.error || 'Registrasi gagal. Silakan coba lagi.');
      }
    } catch (err) {
      setErrorMsg('Kesalahan koneksi server: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  // Pilih / batalkan foto hasil pencocokan di galeri tamu (pakai token galeri)
  const toggleMatchedPhoto = async (photoId) => {
    if (!successData?.access_token || matchedBusyId) return;
    const wasSelected = selectedMatchedIds.includes(photoId);
    setMatchedBusyId(photoId);
    try {
      const response = await fetch(`${API_URL}/gallery/claim`, {
        method: wasSelected ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: successData.access_token, photo_id: photoId }),
      });
      const result = await response.json().catch(() => ({}));
      // 404 saat membatalkan = foto memang sudah tidak ada di galeri
      if (!response.ok && !(wasSelected && response.status === 404)) {
        show(result.error || 'Gagal memperbarui pilihan foto.');
        return;
      }
      setSelectedMatchedIds((prev) => (
        wasSelected ? prev.filter((id) => id !== photoId) : [...prev, photoId]
      ));
    } catch (err) {
      show('Kesalahan koneksi server: ' + err.message);
    } finally {
      setMatchedBusyId(null);
    }
  };

  // Tampilan Berhasil Registrasi (W-04)
  if (successData) {
    const matchedPhotos = Array.isArray(successData.matched_photos) ? successData.matched_photos : [];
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
            {successData.photos_added > 0 && (
              <p className="text-sm text-acc font-semibold mt-2">
                {successData.photos_added} foto Anda sudah tampil di galeri acara.
              </p>
            )}
          </div>

          {/* Opsi foto yang cocok dengan wajah tamu — hanya tampil bila ada */}
          {matchedPhotos.length > 0 && (
            <div className="text-left space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="sk-field-label">
                  Foto Anda yang cocok ({matchedPhotos.length})
                </div>
                <span className="text-xs font-bold text-dim">
                  {selectedMatchedIds.length} dipilih
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {matchedPhotos.map((photo) => {
                  const isSelected = selectedMatchedIds.includes(photo.id);
                  const isBusy = matchedBusyId === photo.id;
                  return (
                    <div key={photo.id} className="relative">
                      <a
                        href={photo.url}
                        target="_blank"
                        rel="noreferrer"
                        title="Buka foto"
                        className="block"
                      >
                        <img
                          src={photo.url}
                          alt={isSelected ? 'Foto Anda terpilih' : 'Foto Anda tidak dipilih'}
                          loading="lazy"
                          decoding="async"
                          className={`aspect-square w-full object-cover rounded-md border ${
                            isSelected ? 'border-acc' : 'border-line opacity-40'
                          }`}
                        />
                      </a>
                      <button
                        type="button"
                        onClick={() => toggleMatchedPhoto(photo.id)}
                        disabled={isBusy}
                        aria-pressed={isSelected}
                        aria-label={isSelected ? 'Batalkan pilihan foto' : 'Pilih foto'}
                        title={isSelected ? 'Batalkan pilihan' : 'Pilih foto'}
                        className={`absolute top-1 right-1 w-6 h-6 grid place-items-center rounded-full border text-xs disabled:opacity-60 ${
                          isSelected
                            ? 'bg-acc text-white border-acc'
                            : 'bg-card text-dim border-line'
                        }`}
                      >
                        {isBusy ? '…' : isSelected ? <Check size={13} strokeWidth={3} /> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-dim font-medium">
                Centang foto yang ingin disimpan di galeri Anda.
              </p>
            </div>
          )}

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

        {previewLoading && (
          <p className="text-center text-xs font-bold text-dim">Memuat info acara…</p>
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
              <Camera size={14} /> Foto Selfie{' '}
              <span className="text-dim font-medium">
                ({eventInfo.hasPhotos ? 'wajib' : 'opsional'})
              </span>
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

          {/* Foto acara dari tamu — jadi wajib bila fotografer belum unggah */}
          <div>
            <div className="sk-field-label">
              <Upload size={14} /> Foto Acara{' '}
              <span className="text-dim font-medium">
                ({eventInfo.hasPhotos ? 'opsional' : 'wajib min. 1'})
              </span>
            </div>
            <p className="text-xs font-bold text-dim mb-2">
              {eventInfo.hasPhotos
                ? 'Boleh lebih dari satu — foto Anda tampil di galeri acara.'
                : 'Selfie juga dihitung sebagai foto pertama bila Anda tidak memilih foto lain.'}
            </p>
            <label className="sk-btn-ghost sk-btn-soft cursor-pointer">
              <Upload size={14} />
              <span>
                {photoFiles.length > 0
                  ? `Tambah Foto (${photoFiles.length}/${MAX_EVENT_PHOTOS})`
                  : 'Pilih Foto'}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotoChange}
                className="hidden"
              />
            </label>
            {photoPreviews.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mt-3">
                {photoPreviews.map((url, i) => (
                  <div key={url} className="relative">
                    <img
                      src={url}
                      alt={`Foto terpilih ${i + 1}`}
                      className="aspect-square w-full object-cover rounded-md border border-line"
                    />
                    <button
                      type="button"
                      onClick={() => removePhoto(i)}
                      aria-label={`Hapus foto ${i + 1}`}
                      className="absolute top-1 right-1 w-5 h-5 grid place-items-center rounded-full bg-card border border-line text-dim hover:text-ink"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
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
                  className="mt-0.5 w-4 h-4 shrink-0 accent-[#263C34] cursor-pointer"
                />
                <span className="text-sm leading-snug">
                  Saya menyetujui penyimpanan &amp; penayangan foto saya pada acara ini: selfie
                  disimpan untuk identifikasi tamu dan pencocokan foto otomatis, dan foto acara
                  tampil di galeri tamu acara pernikahan ini.
                </span>
              </label>
            </div>
          </div>

          <button
            ref={submitRef}
            type="submit"
            disabled={loading || previewLoading}
            className="sk-btn sk-btn-full"
          >
            {previewLoading ? 'Memuat Info Acara...' : loading ? 'Mendaftarkan...' : 'Daftar Sekarang'}
          </button>
        </form>
      </div>

      <Toast ref={toastRef} />
    </div>
  );
}
