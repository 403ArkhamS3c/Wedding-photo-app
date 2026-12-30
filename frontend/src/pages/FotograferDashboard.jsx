import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { createClient } from '@supabase/supabase-js';
import { Upload, Plus, Users, Image as ImageIcon, CheckCircle, LogOut, RefreshCw, Sparkles } from 'lucide-react';
import { useToast, readSakugaValue } from '../lib/controls';
import Toast from '../components/Toast';
import Field from '../components/Field';
import Brand from '../components/Brand';
import ConfirmDialog from '../components/ConfirmDialog';
import { compressImage } from '../utils/compressImage';
import { detectFaces, preloadFaceDetector } from '../utils/faceDetect';
import { API_URL } from '../lib/api';
import { getAuthUser } from '../lib/auth';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

export default function FotograferDashboard() {
  const [events, setEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [stats, setStats] = useState({ guests: 0, photos: 0, processed: 0 });
  const [loading, setLoading] = useState(true);

  // Modal Join Acara
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);

  // Konfirmasi keluar (logout)
  const [showLogout, setShowLogout] = useState(false);

  // Upload State
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');

  const refCodeRef = useRef(null);
  const { ref: toastRef, show } = useToast();

  // Pesan dari guard rute: sesi ternyata berperan lain (satu browser, dua tab)
  const location = useLocation();
  const [roleNotice, setRoleNotice] = useState(location.state?.roleNotice || null);

  // Progres foto diproses (persentase)
  const progressPercentage = stats.photos > 0 ? Math.round((stats.processed / stats.photos) * 100) : 0;

  // Fetch daftar acara yang diikuti fotografer
  // quiet=true: perbarui daftar tanpa mengganti halaman dengan layar
  // "Memuat data..." (dipakai setelah join — kalau tidak, Toast ikut
  // unmount dan pesan sukses hilang sebelum terbaca)
  const fetchPhotographerEvents = async (quiet = false) => {
    if (!quiet) setLoading(true);
    // Identitas dari sesi Supabase yang hidup (bukan cache localStorage)
    const user = await getAuthUser();

    if (!user) {
      window.location.href = '/login';
      return;
    }

    // Query tabel event_photographers join events
    const { data, error } = await supabase
      .from('event_photographers')
      .select('event_id, events(*)')
      .eq('photographer_id', user.id);

    if (!error && data) {
      const eventList = data.map(item => item.events);
      setEvents(eventList);
      if (eventList.length > 0 && !selectedEvent) {
        setSelectedEvent(eventList[0]);
      }
    }
    setLoading(false);
  };

  // Fetch statistik acara (jumlah tamu terdaftar & foto diproses)
  const fetchEventStats = async (eventId) => {
    const { count: guestCount } = await supabase
      .from('guests')
      .select('*', { count: 'exact', head: true })
      .eq('event_id', eventId);

    const { data: photoData } = await supabase
      .from('photos')
      .select('id, processed')
      .eq('event_id', eventId);

    const totalPhotos = photoData ? photoData.length : 0;
    const processedPhotos = photoData ? photoData.filter(p => p.processed).length : 0;

    setStats({
      guests: guestCount || 0,
      photos: totalPhotos,
      processed: processedPhotos
    });
  };

  // Gabung Acara via Kode Referral — dicari & dicatat di backend
  // (RLS events menyembunyikan acara dari fotografer yang belum join,
  // jadi pencarian by-code tidak bisa dilakukan dari browser)
  const handleJoinEvent = async (e) => {
    e.preventDefault();
    setJoinError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      window.location.href = '/login';
      return;
    }
    const code = readSakugaValue(refCodeRef).trim().toUpperCase();

    if (!code) {
      setJoinError('Kode referral masih kosong.');
      return;
    }

    setJoining(true);
    try {
      const response = await fetch(`${API_URL}/events/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ code }),
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        setJoinError(result.error || 'Gagal bergabung ke acara, coba lagi.');
        return;
      }

      setShowJoinModal(false);
      show(result.message || 'Berhasil bergabung ke acara!');
      fetchPhotographerEvents(true);
    } catch {
      setJoinError('Tidak bisa terhubung ke server, coba lagi.');
    } finally {
      setJoining(false);
    }
  };

  // Unggah foto satu per satu ke Backend API.
  // Tiap foto langsung disimpan & dicatat di server sehingga muncul di
  // dashboard pemilik tanpa menunggu foto terakhir dalam batch selesai.
  const handleBatchUpload = async (e) => {
    e.preventDefault();
    if (files.length === 0 || !selectedEvent) return;

    const list = Array.from(files);
    setUploading(true);
    setUploadStatus('Menyiapkan deteksi wajah (unduhan pertama ±10 MB)...');

    let uploaded = 0;
    let failed = 0;
    let withFace = 0;
    let lastError = '';

    try {
      await preloadFaceDetector().catch(() => {});

      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || '';

      for (let i = 0; i < list.length; i++) {
        setUploadStatus(`Memproses foto ${i + 1}/${list.length}...`);
        // Beri jeda agar UI sempat memperbarui status
        await new Promise((r) => setTimeout(r, 0));

        const compressed = await compressImage(list[i]);

        // Deteksi wajah Haar cascade di browser — koordinat hanya dipakai
        // sebagai cadangan thumbnail bila face-service tidak tersedia.
        let boxes = [];
        try {
          boxes = await detectFaces(compressed);
        } catch {
          boxes = [];
        }
        if (boxes.length > 0) withFace++;

        const formData = new FormData();
        formData.append('event_id', selectedEvent.id);
        formData.append('photos', compressed);
        formData.append('faces', JSON.stringify([{ i: 0, boxes }]));

        setUploadStatus(`Mengunggah foto ${i + 1}/${list.length}...`);
        try {
          const response = await fetch(`${API_URL}/photos/upload`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          });
          const result = await response.json().catch(() => ({}));
          if (response.ok) {
            uploaded++;
            fetchEventStats(selectedEvent.id);
          } else {
            failed++;
            lastError = response.status === 413
              ? 'Foto terlalu besar. Kirim lebih sedikit foto sekaligus (maks ±4 MB total).'
              : (result.error || `Gagal mengunggah foto ${i + 1}`);
          }
        } catch (err) {
          failed++;
          lastError = 'Terjadi kesalahan jaringan: ' + err.message;
        }
      }

      if (uploaded > 0) {
        const faceNote = withFace > 0 ? ` ${withFace} foto berisi wajah terdeteksi.` : '';
        setUploadStatus(`Berhasil! ${uploaded} foto tersimpan.${faceNote}${failed > 0 ? ` ${failed} foto gagal.` : ''}`);
        show(`${uploaded} foto tersimpan. Siap ditampilkan di galeri tamu!`);
        if (failed > 0 && lastError) show(lastError);
        setFiles([]);
        fetchEventStats(selectedEvent.id);
        setTimeout(() => setUploadStatus(''), 5000);
      } else {
        setUploadStatus('');
        show(lastError || 'Gagal mengunggah foto.');
      }
    } catch (err) {
      show('Terjadi kesalahan: ' + err.message);
    } finally {
      setUploading(false);
    }
  };

  // Muat daftar acara fotografer saat halaman dibuka
  useEffect(() => {
    fetchPhotographerEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedEvent) {
      fetchEventStats(selectedEvent.id);
    }

  }, [selectedEvent]);

  if (loading) {
    return (
      <div className="sk-loading">
        <div className="sk-spinner" />
        <p>Memuat data fotografer...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      {/* Pesan guard rute: sesi sedang berperan lain */}
      {roleNotice && (
        <div className="max-w-6xl mx-auto mb-6 sk-alert sk-alert-warn flex items-start justify-between gap-3" role="status">
          <span>
            Sesi ini sedang login sebagai{' '}
            <strong>{roleNotice === 'fotografer' ? 'fotografer' : 'pemilik acara'}</strong>{' '}
            keluar dulu untuk masuk sebagai {roleNotice === 'fotografer' ? 'pemilik acara' : 'fotografer'}.
          </span>
          <button
            type="button"
            aria-label="Tutup pesan"
            onClick={() => setRoleNotice(null)}
            className="shrink-0 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header */}
      <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <Brand className="mb-3" />
          <span className="sk-kicker mb-2">Fotografer</span>
          <h1 className="text-2xl md:text-3xl font-semibold">Dashboard Fotografer</h1>
          <p className="text-dim text-sm font-medium mt-1">
            Unggah foto acara dan pantau progres penyimpanan foto
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="sk-btn" onClick={() => setShowJoinModal(true)}>
            <span className="inline-flex items-center gap-1.5">
              <Plus size={17} strokeWidth={3} />
              Gabung Acara
            </span>
          </button>
          <button
            onClick={() => setShowLogout(true)}
            aria-label="Keluar"
            className="sk-btn-ghost sk-btn-danger"
            style={{ width: 44, height: 44, borderRadius: 12, padding: 0, justifyContent: 'center' }}
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Sidebar Acara Saya (W-03) */}
        <div className="lg:col-span-1 sk-card p-4 h-fit">
          <div className="sk-field-label">Acara Ditangani</div>
          {events.length === 0 ? (
            <p className="text-xs font-bold text-dim leading-relaxed">
              Belum ada acara. Klik “Gabung Acara” untuk memasukkan kode referral.
            </p>
          ) : (
            <div className="space-y-1.5">
              {events.map((evt) => (
                <button
                  key={evt.id}
                  onClick={() => setSelectedEvent(evt)}
                  className={`sk-item ${selectedEvent?.id === evt.id ? 'sk-item-active' : ''}`}
                >
                  <div className="font-semibold truncate">{evt.name}</div>
                  <div className="text-xs text-dim font-semibold mt-1">
                    {evt.event_date || 'Tanpa tanggal'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Konten Utama Upload & Progres (W-03) */}
        {selectedEvent ? (
          <div className="lg:col-span-3 space-y-6">
            {/* Header Acara Terpilih */}
            <div className="sk-card p-6 flex justify-between items-center gap-4">
              <div>
                <span className="sk-kicker mb-1.5">Acara Terpilih</span>
                <h2 className="text-xl font-semibold">{selectedEvent.name}</h2>
                <p className="text-sm text-dim font-semibold">{selectedEvent.event_date}</p>
              </div>
              <button
                onClick={() => fetchEventStats(selectedEvent.id)}
                aria-label="Segarkan statistik"
                className="sk-btn-ghost"
                style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}
              >
                <RefreshCw size={17} />
              </button>
            </div>

            {/* Grid Ringkasan Progres (W-03) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sk-stat">
                <div className="sk-iconbox sk-iconbox-pri">
                  <Users size={22} />
                </div>
                <div>
                  <div className="text-2xl font-semibold">{stats.guests}</div>
                  <div className="text-xs font-bold text-dim">Tamu Terdaftar</div>
                </div>
              </div>

              <div className="sk-stat">
                <div className="sk-iconbox sk-iconbox-acc">
                  <ImageIcon size={22} />
                </div>
                <div>
                  <div className="text-2xl font-semibold">{stats.photos}</div>
                  <div className="text-xs font-bold text-dim">Foto Diunggah</div>
                </div>
              </div>

              <div className="sk-stat flex-col items-stretch justify-center gap-1">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles size={13} className="text-acc" />
                    Foto Diproses
                  </span>
                  <span className="text-acc">{progressPercentage}%</span>
                </div>
                <div
                  className="h-2 rounded-full bg-soft overflow-hidden"
                  role="progressbar"
                  aria-label="Progres foto diproses"
                  aria-valuenow={progressPercentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-pri transition-[width] duration-500"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Area Dropzone Upload Foto Batch (W-03) */}
            <div className="sk-card p-6 space-y-4">
              <h3 className="font-semibold flex items-center gap-2">
                <Upload size={18} className="text-pri" />
                Unggah Foto Acara
              </h3>

              {uploadStatus && (
                <div className="sk-alert sk-alert-ok" role="status">
                  <CheckCircle size={17} className="shrink-0 mt-0.5" />
                  <span>{uploadStatus}</span>
                </div>
              )}

              <form onSubmit={handleBatchUpload} className="space-y-4">
                <div className="sk-dropzone">
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png"
                    onChange={(e) => setFiles(e.target.files)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                  <Upload size={38} className="mx-auto text-pri mb-3" />
                  <p className="text-sm font-semibold">
                    {files.length > 0 ? `${files.length} file dipilih` : 'Klik atau seret file foto ke sini'}
                  </p>
                  <p className="text-xs font-bold text-dim mt-1.5">
                    Format JPG atau PNG (Maksimal 50 foto per batch)
                  </p>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="sk-btn"
                    disabled={uploading || files.length === 0}
                  >
                    {uploading ? 'Mengunggah & Mendeteksi Wajah...' : `Unggah ${files.length} Foto`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-3 sk-card p-12 text-center">
            <p className="font-bold text-dim">
              Pilih acara atau klik “Gabung Acara” dengan kode referral.
            </p>
          </div>
        )}
      </div>

      {/* Modal Gabung Acara */}
      {showJoinModal && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="sk-card w-full max-w-md p-6 space-y-4">
            <div>
              <span className="sk-kicker mb-1.5">Kode Gabung</span>
              <h3 className="text-lg font-semibold">Gabung Acara Pernikahan</h3>
              <p className="text-xs font-bold text-dim mt-1">
                Masukkan kode referral yang diberikan oleh pemilik acara.
              </p>
            </div>

            {joinError && (
              <div className="sk-alert sk-alert-error" role="alert">
                <span aria-hidden="true">⚠</span>
                <span>{joinError}</span>
              </div>
            )}

            <form onSubmit={handleJoinEvent} className="space-y-4">
              <div>
                <div className="sk-field-label">Kode Referral</div>
                <Field
                  ref={refCodeRef}
                  type="text"
                  name="referral_code"
                  placeholder="Contoh: P3X8LM"
                />
                <p className="text-[11px] font-bold text-dim mt-2">
                  Huruf besar akan dibaca sama persis oleh sistem.
                </p>
              </div>
              <div className="flex gap-3 justify-end pt-1">
                <button type="button" className="sk-btn sk-btn-secondary" onClick={() => setShowJoinModal(false)}>
                  Batal
                </button>
                <button type="submit" className="sk-btn" disabled={joining}>
                  {joining ? 'Memeriksa Kode...' : 'Gabung'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Konfirmasi Keluar */}
      <ConfirmDialog
        open={showLogout}
        title="Keluar dari akun?"
        message="Apakah Anda yakin ingin keluar?"
        confirmLabel="Ya, Keluar"
        danger
        onConfirm={async () => {
          try {
            await supabase.auth.signOut();
          } catch {
            /* sesi mungkin sudah berakhir — tetap bersihkan lokal */
          }
          localStorage.clear();
          window.location.href = '/login';
        }}
        onCancel={() => setShowLogout(false)}
      />

      <Toast ref={toastRef} />
    </div>
  );
}
