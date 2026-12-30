import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { createClient } from '@supabase/supabase-js';
import { Copy, Check, QrCode, Image as ImageIcon, Users, RefreshCw, LogOut, Download, Trash2 } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { useToast, readSakugaValue } from '../lib/controls';
import Toast from '../components/Toast';
import Field from '../components/Field';
import Brand from '../components/Brand';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL } from '../lib/api';
import { getAuthUser } from '../lib/auth';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

export default function PemilikDashboard() {
  const [events, setEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [stats, setStats] = useState({ guests: 0, photos: 0, processed: 0 });
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState('');
  const [showQR, setShowQR] = useState(false);

  // Cegah dua pengambilan detail berjalan bersamaan (penyegaran otomatis)
  const detailInFlight = useRef(false);
  const pendingDetailRefresh = useRef(false);
  const requestedDetailEvent = useRef(null);

  // Konfirmasi: keluar, hapus acara & hapus foto
  const [showLogout, setShowLogout] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [photoToDelete, setPhotoToDelete] = useState(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const qrCanvasRef = useRef(null);

  // Form Buat Acara Baru
  const [showForm, setShowForm] = useState(false);
  const [eventDate, setEventDate] = useState('');

  const eventNameRef = useRef(null);
  const { ref: toastRef, show } = useToast();

  // Pesan dari guard rute: sesi ternyata berperan lain (satu browser, dua tab)
  const location = useLocation();
  const [roleNotice, setRoleNotice] = useState(location.state?.roleNotice || null);

  // Progres pemrosesan (persentase)
  const progressPercentage = stats.photos > 0 ? Math.round((stats.processed / stats.photos) * 100) : 0;

  // Fetch daftar acara milik pengguna
  const fetchEvents = async () => {
    setLoading(true);
    // Identitas dari sesi Supabase yang hidup (bukan cache localStorage)
    const user = await getAuthUser();

    if (!user) {
      window.location.href = '/login';
      return;
    }

    const { data, error } = await supabase
      .from('events')
      .select('*')
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false });

    if (!error && data.length > 0) {
      setEvents(data);
      setSelectedEvent(data[0]);
    }
    setLoading(false);
  };

  // Fetch statistik dan galeri foto acara
  // inFlight → cegah pemanggilan berjalan bersamaan (siklus penyegaran
  // otomatis / realtime); permintaan yang datang saat sibuk dijalankan
  // sekali lagi setelah selesai agar perubahan terbaru tidak terlewat.
  const fetchEventDetails = useCallback(async function load(eventId) {
    requestedDetailEvent.current = eventId;
    if (detailInFlight.current) {
      pendingDetailRefresh.current = true;
      return;
    }
    detailInFlight.current = true;
    try {
      // 1. Hitung Tamu Terdaftar
      const { count: guestCount } = await supabase
        .from('guests')
        .select('*', { count: 'exact', head: true })
        .eq('event_id', eventId);

      // 2. Hitung Total Foto & Foto Diproses
      const { data: photoData } = await supabase
        .from('photos')
        .select('id, photo_path, processed')
        .eq('event_id', eventId);

      // Acara lain sudah dipilih saat query berjalan — jangan timpa tampilan
      if (requestedDetailEvent.current !== eventId) return;

      const totalPhotos = photoData ? photoData.length : 0;
      const processedPhotos = photoData ? photoData.filter(p => p.processed).length : 0;

      setStats({
        guests: guestCount || 0,
        photos: totalPhotos,
        processed: processedPhotos
      });

      // 3. Ambil URL Foto dari Supabase Storage
      if (photoData && photoData.length > 0) {
        const photoUrls = photoData.map(p => {
          const { data } = supabase.storage.from('event-photos').getPublicUrl(p.photo_path);
          return { id: p.id, url: data.publicUrl, processed: p.processed };
        });
        setPhotos(photoUrls);
      } else {
        setPhotos([]);
      }
    } finally {
      detailInFlight.current = false;
      if (pendingDetailRefresh.current) {
        pendingDetailRefresh.current = false;
        const nextId = requestedDetailEvent.current;
        if (nextId) load(nextId);
      }
    }
  }, []);

  // Buat Acara Baru via Backend API
  const handleCreateEvent = async (e) => {
    e.preventDefault();
    const eventName = readSakugaValue(eventNameRef).trim();

    if (!eventName) {
      show('Nama acara masih kosong.');
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`${API_URL}/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          name: eventName,
          event_date: eventDate
        })
      });

      const result = await response.json();
      if (response.ok) {
        setEventDate('');
        setShowForm(false);
        show('Acara berhasil dibuat! Kode undangan sudah siap.');
        fetchEvents();
      } else {
        show(result.error || 'Gagal membuat acara.');
      }
    } catch (err) {
      const offline = err?.message === 'Failed to fetch' || err?.name === 'TypeError';
      show(
        offline
          ? 'Backend tidak terhubung. Jalankan dulu backend: cd backend && npm run dev (lalu coba lagi).'
          : 'Gagal membuat acara: ' + err.message
      );
    }
  };

  const copyToClipboard = (text, type) => {
    navigator.clipboard.writeText(text);
    setCopiedCode(type);
    show('Kode disalin!');
    setTimeout(() => setCopiedCode(''), 2000);
  };

  // Keluar dari akun (dengan konfirmasi)
  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      /* sesi mungkin sudah berakhir — tetap bersihkan lokal */
    }
    localStorage.clear();
    window.location.href = '/login';
  };

  // Hapus acara milik pemilik (via backend; data turunan ikut terhapus)
  const handleDeleteEvent = async () => {
    if (!selectedEvent) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(
        `${API_URL}/events/${selectedEvent.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${session?.access_token || ''}` },
        }
      );
      const result = await response.json();
      setShowDelete(false);

      if (response.ok) {
        show(result.message || 'Acara berhasil dihapus.');
        setSelectedEvent(null);
        fetchEvents();
      } else {
        show(result.error || 'Gagal menghapus acara.');
      }
    } catch (err) {
      setShowDelete(false);
      const offline = err?.message === 'Failed to fetch' || err?.name === 'TypeError';
      show(
        offline
          ? 'Backend tidak terhubung. Jalankan dulu backend: cd backend && npm run dev.'
          : 'Gagal menghapus acara: ' + err.message
      );
    }
  };

  // Hapus satu foto milik acara terpilih (foto + thumbnail + embedding)
  const handleDeletePhoto = async () => {
    if (!photoToDelete || !selectedEvent || deletingPhoto) return;
    setDeletingPhoto(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`${API_URL}/photos/${photoToDelete.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session?.access_token || ''}` },
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) {
        show(result.message || 'Foto berhasil dihapus.');
        setPhotos((prev) => prev.filter((p) => p.id !== photoToDelete.id));
        setStats((prev) => ({ ...prev, photos: Math.max(0, prev.photos - 1) }));
        setPhotoToDelete(null);
        fetchEventDetails(selectedEvent.id);
      } else {
        show(result.error || 'Gagal menghapus foto.');
      }
    } catch (err) {
      show('Kesalahan koneksi server: ' + err.message);
    } finally {
      setDeletingPhoto(false);
    }
  };

  // Unduh QR undangan sebagai file PNG
  const downloadQR = () => {
    const canvas = qrCanvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = `qr-undangan-${selectedEvent.guest_code}.png`;
    link.click();
  };

  // Muat daftar acara saat halaman dibuka, lalu detail acara terpilih
  useEffect(() => {
    fetchEvents();

  }, []);

  useEffect(() => {
    if (selectedEvent) {
      fetchEventDetails(selectedEvent.id);

      const refresh = () => {
        if (document.visibilityState === 'visible') {
          fetchEventDetails(selectedEvent.id);
        }
      };

      // Realtime: foto baru/berubah dari fotografer langsung memicu muat ulang
      const channel = supabase
        .channel(`photos-event-${selectedEvent.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'photos', filter: `event_id=eq.${selectedEvent.id}` },
          refresh
        )
        .subscribe();

      // Cadangan bila realtime belum aktif di project Supabase: polling 5 dtk
      // selama tab terlihat, plus saat tab kembali fokus.
      const intervalId = setInterval(refresh, 5000);
      document.addEventListener('visibilitychange', refresh);
      window.addEventListener('focus', refresh);
      return () => {
        clearInterval(intervalId);
        document.removeEventListener('visibilitychange', refresh);
        window.removeEventListener('focus', refresh);
        supabase.removeChannel(channel);
      };
    }
    return undefined;
  }, [selectedEvent, fetchEventDetails]);

  if (loading) {
    return (
      <div className="sk-loading">
        <div className="sk-spinner" />
        <p>Memuat data...</p>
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

      {/* Header Dashboard */}
      <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <Brand className="mb-3" />
          <h1 className="text-2xl md:text-3xl font-semibold">Dashboard Pemilik Acara</h1>
          <p className="text-dim text-sm font-medium mt-1">
            Kelola acara dan pantau pencocokan foto tamu
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="sk-btn" onClick={() => setShowForm(!showForm)}>
            + Buat Acara Baru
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
        {/* Sidebar Daftar Acara */}
        <div className="lg:col-span-1 sk-card p-4 h-fit">
          <div className="sk-field-label">Daftar Acara Saya</div>
          <div className="space-y-1.5">
            {events.map((evt) => (
              <button
                key={evt.id}
                onClick={() => setSelectedEvent(evt)}
                className={`sk-item ${selectedEvent?.id === evt.id ? 'sk-item-active' : ''}`}
              >
                <div className="font-semibold truncate">{evt.name}</div>
                <div className="text-xs text-dim font-semibold mt-1">
                  {evt.event_date || 'Tanggal belum diatur'}
                </div>
              </button>
            ))}
            {events.length === 0 && (
              <p className="text-xs text-dim font-semibold p-2">
                Belum ada acara. Klik “+ Buat Acara Baru” untuk memulai.
              </p>
            )}
          </div>
        </div>

        {/* Konten Utama Detail Acara (W-02) */}
        {selectedEvent ? (
          <div className="lg:col-span-3 space-y-6">
            {/* Card Kode Acara */}
            <div className="sk-card p-6 space-y-4">
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="text-xl font-semibold">{selectedEvent.name}</h2>
                  <p className="text-sm text-dim font-semibold">{selectedEvent.event_date}</p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => fetchEventDetails(selectedEvent.id)}
                    aria-label="Segarkan data"
                    className="sk-btn-ghost"
                    style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}
                  >
                    <RefreshCw size={17} />
                  </button>
                  <button
                    onClick={() => setShowDelete(true)}
                    aria-label="Hapus acara"
                    title="Hapus acara"
                    className="sk-btn-ghost sk-btn-danger"
                    style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>

              {/* Grid Kode Tamu & Kode Fotografer (W-02) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Kode Tamu */}
                <div className="sk-card-soft p-4">
                  <div className="sk-field-label mb-2">Kode Tamu (Undangan)</div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="sk-code text-lg">{selectedEvent.guest_code}</span>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => copyToClipboard(selectedEvent.guest_code, 'guest')}
                        className="sk-btn-ghost"
                      >
                        {copiedCode === 'guest' ? <Check size={14} /> : <Copy size={14} />}
                        <span>Salin</span>
                      </button>
                      <button
                        onClick={() => setShowQR(!showQR)}
                        className="sk-btn-ghost sk-btn-soft"
                      >
                        <QrCode size={14} />
                        <span>QR</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Kode Fotografer */}
                <div className="sk-card-soft p-4">
                  <div className="sk-field-label mb-2">Kode Referral Fotografer</div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="sk-code text-lg">{selectedEvent.photographer_code}</span>
                    <button
                      onClick={() => copyToClipboard(selectedEvent.photographer_code, 'photo')}
                      className="sk-btn-ghost"
                    >
                      {copiedCode === 'photo' ? <Check size={14} /> : <Copy size={14} />}
                      <span>Salin</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Statistik & Progress Bar (W-02) */}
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
                  <div className="text-xs font-bold text-dim">Total Foto Acara</div>
                </div>
              </div>

              <div className="sk-stat flex-col items-stretch justify-center gap-1">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span>Progres Pemrosesan</span>
                  <span className="text-acc">{progressPercentage}%</span>
                </div>
                <div
                  className="h-2 rounded-full bg-soft overflow-hidden"
                  role="progressbar"
                  aria-label="Progres pemrosesan foto"
                  aria-valuenow={progressPercentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-pri transition-[width] duration-500"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>
                <div className="text-[10px] font-bold text-dim mt-1 text-right">
                  {stats.processed} dari {stats.photos} foto diproses
                </div>
              </div>
            </div>

            {/* Galeri Seluruh Foto Acara (W-02) */}
            <div className="sk-card p-6 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-semibold flex items-center gap-2">
                  <ImageIcon size={18} className="text-acc" />
                  Galeri Seluruh Foto Acara
                </h3>
                <span className="text-xs font-bold text-dim">{photos.length} foto tersedia</span>
              </div>

              {photos.length === 0 ? (
                <div className="sk-card-soft py-12 px-6 text-center">
                  <ImageIcon size={40} className="mx-auto text-soft mb-3" />
                  <p className="text-sm font-bold text-dim">
                    Belum ada foto yang diunggah oleh fotografer.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                  {photos.map((photo) => (
                    <div key={photo.id}>
                      <div className="sk-photo aspect-square">
                        <img
                          src={photo.url}
                          alt="Foto Acara"
                          className="w-full h-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                        {/* Aksi desktop: muncul saat kursor hover */}
                        <div className="hidden sm:flex absolute inset-0 bg-black/55 opacity-0 hover:opacity-100 transition items-center justify-center gap-2">
                          <a
                            href={photo.url}
                            download
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Unduh foto"
                            className="w-10 h-10 grid place-items-center bg-card text-ink rounded-full border-2 border-ink"
                          >
                            <Download size={16} />
                          </a>
                          <button
                            type="button"
                            onClick={() => setPhotoToDelete(photo)}
                            aria-label="Hapus foto"
                            className="w-10 h-10 grid place-items-center bg-card text-err rounded-full border-2 border-ink"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                      {/* Aksi layar sentuh: tombol selalu terlihat */}
                      <div className="flex justify-center gap-2 mt-2 sm:hidden">
                        <a href={photo.url} download target="_blank" rel="noreferrer" className="sk-btn-ghost">
                          <Download size={14} />
                          <span>Unduh</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => setPhotoToDelete(photo)}
                          aria-label="Hapus foto"
                          className="sk-btn-ghost sk-btn-danger"
                        >
                          <Trash2 size={14} />
                          <span>Hapus</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="lg:col-span-3 sk-card p-12 text-center">
            <p className="font-bold text-dim">Pilih atau buat acara untuk melihat detail.</p>
          </div>
        )}
      </div>

      {/* Modal Buat Acara Baru */}
      {showForm && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="sk-card w-full max-w-md p-6 space-y-4">
            <div>
              <span className="sk-kicker mb-1.5">Acara Baru</span>
              <h3 className="text-lg font-semibold">Buat Acara Pernikahan Baru</h3>
            </div>
            <form onSubmit={handleCreateEvent} className="space-y-4">
              <div>
                <div className="sk-field-label">Nama Acara</div>
                <Field
                  ref={eventNameRef}
                  type="text"
                  name="event_name"
                  placeholder="Contoh: Pernikahan Budi & Ani"
                />
              </div>
              <div>
                <div className="sk-field-label">Tanggal Acara</div>
                <input
                  type="date"
                  required
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="sk-input"
                />
              </div>
              <div className="flex gap-3 justify-end pt-1">
                <button type="button" className="sk-btn sk-btn-secondary" onClick={() => setShowForm(false)}>
                  Batal
                </button>
                <button type="submit" className="sk-btn">Simpan Acara</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal QR Undangan Tamu */}
      {showQR && selectedEvent && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="sk-card w-full max-w-sm p-6 space-y-4 text-center">
            <div>
              <span className="sk-kicker justify-center mb-1.5">QR Undangan</span>
              <h3 className="text-lg font-semibold">QR Kode Tamu</h3>
            </div>

            {/* Latar putih agar QR terbaca di mode gelap */}
            <div className="inline-flex bg-white p-3 rounded-xl border border-line mx-auto">
              <QRCodeCanvas
                ref={qrCanvasRef}
                value={`${window.location.origin}/tamu/${selectedEvent.guest_code}`}
                size={208}
                level="M"
                marginSize={1}
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-sm text-dim font-medium leading-relaxed">
                Scan QR untuk membuka halaman registrasi tamu
              </p>
              <div className="sk-code text-xs break-all">
                {window.location.origin}/tamu/{selectedEvent.guest_code}
              </div>
            </div>

            <div className="flex gap-3 justify-end pt-1">
              <button type="button" onClick={() => setShowQR(false)} className="sk-btn-ghost sk-btn-soft">
                Tutup
              </button>
              <button type="button" onClick={downloadQR} className="sk-btn-ghost">
                <Download size={14} />
                <span>Unduh PNG</span>
              </button>
            </div>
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
        onConfirm={handleLogout}
        onCancel={() => setShowLogout(false)}
      />

      {/* Konfirmasi Hapus Acara */}
      <ConfirmDialog
        open={showDelete}
        title={`Hapus acara "${selectedEvent?.name || ''}"?`}
        message="Semua tamu, foto, dan hasil pencocokan pada acara ini ikut terhapus permanen. Tindakan ini tidak bisa dibatalkan."
        confirmLabel="Ya, Hapus"
        danger
        onConfirm={handleDeleteEvent}
        onCancel={() => setShowDelete(false)}
      />

      {/* Konfirmasi Hapus Foto */}
      <ConfirmDialog
        open={!!photoToDelete}
        title="Hapus foto ini?"
        message="Foto beserta thumbnail dan data pencocokan wajahnya akan dihapus permanen dari acara ini. Tindakan ini tidak bisa dibatalkan."
        confirmLabel={deletingPhoto ? 'Menghapus...' : 'Ya, Hapus'}
        danger
        onConfirm={handleDeletePhoto}
        onCancel={() => { if (!deletingPhoto) setPhotoToDelete(null); }}
      />

      <Toast ref={toastRef} />
    </div>
  );
}
