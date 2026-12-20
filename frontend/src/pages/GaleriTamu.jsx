import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createClient } from '@supabase/supabase-js';
import { Download, ImageIcon, Info, Trash2, Check, X } from 'lucide-react';
import { useToast } from '../lib/controls';
import Toast from '../components/Toast';
import Brand from '../components/Brand';
import { API_URL } from '../lib/api';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

// URL publik untuk file di bucket event-photos (foto utuh & thumbnail crop)
function publicUrl(path) {
  return supabase.storage.from('event-photos').getPublicUrl(path).data.publicUrl;
}

export default function GaleriTamu() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [guest, setGuest] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [loading, setLoading] = useState(true);

  const [claimed, setClaimed] = useState([]);   // foto yang sudah dipilih tamu
  const [tiles, setTiles] = useState([]);      // kandidat foto untuk dipilih
  const [photoUrls, setPhotoUrls] = useState({}); // photo_id -> URL foto utuh
  const [busyId, setBusyId] = useState(null);

  const { ref: toastRef, show } = useToast();

  // Cegah dua pemeriksaan berjalan bersamaan (muat awal + penyegaran otomatis)
  const inFlight = useRef(false);

  // quiet=true → penyegaran latar belakang: tanpa layar "Menyiapkan galeri"
  // dan tanpa mengubah halaman bila sekali jalan gagal (lihat catatan di bawah)
  const fetchGallery = async (quiet = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!quiet) setLoading(true);

    try {
      // 1. Ambil data tamu berdasarkan token unik
      const { data: guestData, error: guestErr } = await supabase
        .from('guests')
        .select('id, name, event_id')
        .eq('access_token', token)
        .single();

      if (guestErr || !guestData) {
        // Saat penyegaran otomatis, kegagalan sesaat (jaringan) jangan
        // mengubah halaman menjadi "Tautan Tidak Valid" — biarkan tampilan
        // lama tetap ada dan coba lagi pada siklus berikutnya.
        if (!quiet) setInvalid(true);
        return;
      }
      setGuest(guestData);

      // 2. Foto yang sudah dipilih tamu (photo_matches join photos)
      const { data: matches } = await supabase
        .from('photo_matches')
        .select('photo_id, photos(photo_path)')
        .eq('guest_id', guestData.id);

      const claimedList = (matches || [])
        .filter((m) => m.photos) // foto sudah terhapus → lewati
        .map((m) => ({
          id: m.photo_id,
          url: publicUrl(m.photos.photo_path),
        }));
      setClaimed(claimedList);

      // 3. Seluruh foto acara + thumbnail wajahnya untuk dipilih tamu
      const urls = {};
      let tileList = [];

      const { data: photos, error: photosErr } = await supabase
        .from('photos')
        .select('id, photo_path, photo_faces(id, image_path, kind)')
        .eq('event_id', guestData.event_id);

      if (!photosErr && photos) {
        photos.forEach((p) => {
          urls[p.id] = publicUrl(p.photo_path);
        });
        tileList = photos.flatMap((p) =>
          p.photo_faces && p.photo_faces.length > 0
            ? p.photo_faces.map((f) => ({
                key: f.id,
                photoId: p.id,
                kind: f.kind,
                url: publicUrl(f.image_path),
              }))
            : // foto belum selesai diproses (thumbnail belum ada) → pakai foto utuh
              [{ key: `${p.id}-utuh`, photoId: p.id, kind: 'photo', url: publicUrl(p.photo_path) }]
        );
      } else {
        // Migrasi SQL belum dijalankan (tabel photo_faces belum ada):
        // tampilkan foto utuh sebagai cadangan agar tetap bisa dipilih.
        const { data: fallback } = await supabase
          .from('photos')
          .select('id, photo_path')
          .eq('event_id', guestData.event_id);
        (fallback || []).forEach((p) => {
          urls[p.id] = publicUrl(p.photo_path);
          tileList.push({ key: p.id, photoId: p.id, kind: 'photo', url: publicUrl(p.photo_path) });
        });
      }

      setPhotoUrls(urls);
      setTiles(tileList);
    } finally {
      inFlight.current = false;
      if (!quiet) setLoading(false);
    }
  };

  // Muat galeri saat token berubah, lalu segarkan otomatis: backend mencatat
  // foto di latar belakang setelah unggahan dijawab "berhasil", jadi halaman
  // yang sudah terbuka perlu ikut memperbarui diri tanpa diminta.
  useEffect(() => {
    if (!token) {
      setInvalid(true);
      setLoading(false);
      return undefined;
    }

    fetchGallery();

    const refresh = () => {
      if (document.visibilityState === 'visible') fetchGallery(true);
    };
    const intervalId = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Tamu memilih satu foto (dari crop wajah atau foto utuh)
  const handlePick = async (tile) => {
    if (busyId || claimed.some((c) => c.id === tile.photoId)) return;
    setBusyId(tile.photoId);
    try {
      const response = await fetch(`${API_URL}/gallery/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, photo_id: tile.photoId }),
      });
      const result = await response.json();
      if (!response.ok) {
        show(result.error || 'Gagal menambahkan foto.');
        return;
      }
      setClaimed((prev) => [
        ...prev,
        { id: tile.photoId, url: photoUrls[tile.photoId] || tile.url },
      ]);
      show('Foto ditambahkan ke galeri Anda!');
    } catch (err) {
      show('Kesalahan jaringan: ' + err.message);
    } finally {
      setBusyId(null);
    }
  };

  // Tamu mengeluarkan foto dari galerinya (bisa dipilih lagi nanti)
  const handleUnpick = async (photoId) => {
    if (busyId) return;
    setBusyId(photoId);
    try {
      const response = await fetch(`${API_URL}/gallery/claim`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, photo_id: photoId }),
      });
      const result = await response.json();
      if (!response.ok) {
        show(result.error || 'Gagal mengeluarkan foto.');
        return;
      }
      setClaimed((prev) => prev.filter((c) => c.id !== photoId));
      show('Foto dikeluarkan dari galeri Anda.');
    } catch (err) {
      show('Kesalahan jaringan: ' + err.message);
    } finally {
      setBusyId(null);
    }
  };

  // Fitur penghapusan data tamu (baris guests + semua pilihannya ikut terhapus)
  const handleDeleteMyData = async () => {
    if (!window.confirm('Hapus akun tamu ini beserta semua foto yang Anda pilih? Tautan galeri tidak akan bisa dipakai lagi.')) return;

    const { error } = await supabase
      .from('guests')
      .delete()
      .eq('access_token', token);

    if (!error) {
      show('Data Anda berhasil dihapus.');
      setTimeout(() => { window.location.href = '/'; }, 1200);
    } else {
      show('Gagal menghapus data. Coba lagi.');
    }
  };

  if (loading) {
    return (
      <div className="sk-loading">
        <div className="sk-spinner" />
        <p>Menyiapkan galeri Anda...</p>
      </div>
    );
  }

  if (invalid || !guest) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="sk-card max-w-md w-full p-8 text-center space-y-3">
          <span className="sk-kicker justify-center">Galeri Pribadi</span>
          <h2 className="text-xl font-semibold">Tautan Tidak Valid</h2>
          <p className="text-sm font-bold text-dim">
            Tautan pribadi Anda salah atau telah kedaluwarsa.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header Galeri Tamu (W-05) */}
        <div className="sk-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <Brand className="mb-3" />
            <span className="sk-kicker mb-2">Galeri Anda</span>
            <h1 className="text-2xl font-semibold">Foto Anda</h1>
            <p className="text-sm font-medium text-dim mt-1">
              Halo <span className="text-acc font-semibold">{guest.name}</span>, pilih foto yang
              memuat wajah Anda — hasilnya tampil di bagian atas halaman ini.
            </p>
          </div>
          <button
            onClick={handleDeleteMyData}
            className="sk-btn-ghost sk-btn-danger self-start md:self-auto"
          >
            <Trash2 size={14} />
            <span>Hapus Data Saya</span>
          </button>
        </div>

        {/* Foto yang sudah dipilih tamu (W-05) */}
        {claimed.length > 0 && (
          <>
            <div className="flex items-center gap-3">
              <span className="sk-kicker">{claimed.length} foto terpilih</span>
              <div className="flex-1 h-[3px] bg-soft/60 rounded-full" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5">
              {claimed.map((photo) => (
                <div key={photo.id}>
                  <div className="sk-photo aspect-square">
                    <img src={photo.url} alt="Foto Saya" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                    {/* Aksi desktop: muncul saat kursor hover */}
                    <div className="hidden sm:flex absolute inset-0 bg-black/55 opacity-0 hover:opacity-100 transition items-center justify-center gap-2">
                      <a
                        href={photo.url}
                        download
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Unduh foto"
                        className="w-11 h-11 grid place-items-center bg-card text-ink rounded-full border border-line"
                      >
                        <Download size={18} />
                      </a>
                      <button
                        onClick={() => handleUnpick(photo.id)}
                        aria-label="Keluarkan dari galeri saya"
                        className="w-11 h-11 grid place-items-center bg-card text-ink rounded-full border border-line"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  </div>
                  {/* Aksi layar sentuh: selalu terlihat (hover tidak ada di HP) */}
                  <div className="flex justify-center gap-2 mt-2 sm:hidden">
                    <a
                      href={photo.url}
                      download
                      target="_blank"
                      rel="noreferrer"
                      className="sk-btn-ghost"
                    >
                      <Download size={14} />
                      <span>Unduh</span>
                    </a>
                    <button
                      onClick={() => handleUnpick(photo.id)}
                      className="sk-btn-ghost sk-btn-danger"
                    >
                      <X size={14} />
                      <span>Keluarkan</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Kandidat foto: crop wajah dari seluruh foto acara (W-05) */}
        {tiles.length > 0 ? (
          <>
            <div className="flex items-center gap-3">
              <span className="sk-kicker">Pilih Foto Anda</span>
              <div className="flex-1 h-[3px] bg-soft/60 rounded-full" />
            </div>

            {claimed.length === 0 && (
              <div className="sk-alert sk-alert-ok">
                <Check size={16} className="shrink-0 mt-0.5" />
                <span>
                  Klik wajah Anda pada salah satu foto di bawah — foto akan langsung
                  masuk ke galeri Anda.
                </span>
              </div>
            )}

            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
              {tiles.map((tile) => {
                const isClaimed = claimed.some((c) => c.id === tile.photoId);
                return (
                  <button
                    key={tile.key}
                    onClick={() => handlePick(tile)}
                    disabled={isClaimed || !!busyId}
                    aria-label={isClaimed ? 'Foto sudah dipilih' : 'Pilih foto ini'}
                    className={`group relative aspect-square overflow-hidden rounded-xl border transition ${
                      isClaimed
                        ? 'border-ok ring-2 ring-ok/40 opacity-90'
                        : 'border-line hover:border-pri'
                    } ${busyId ? 'cursor-wait' : 'cursor-pointer'}`}
                  >
                    <img
                      src={tile.url}
                      alt=""
                      className="w-full h-full object-cover"
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        // Thumbnail gagal dimuat (file belum ada / jaringan)
                        // → tampilkan foto utuh sebagai cadangan.
                        const full = photoUrls[tile.photoId];
                        if (full && e.currentTarget.src !== full) {
                          e.currentTarget.src = full;
                        }
                      }}
                    />
                    {isClaimed ? (
                      <span className="absolute top-1.5 right-1.5 w-6 h-6 grid place-items-center rounded-full bg-ok text-white">
                        <Check size={14} strokeWidth={3} />
                      </span>
                    ) : (
                      /* Petunjuk selalu terlihat di layar sentuh (hover tidak ada) */
                      <span className="absolute inset-x-0 bottom-0 px-2 py-1 text-[10px] font-bold text-white bg-black/60 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition">
                        {tile.kind === 'face' ? 'Ini wajah saya' : 'Pilih foto ini'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          claimed.length === 0 && (
            /* Tampilan bila acara belum punya foto sama sekali (W-05) */
            <div className="sk-card p-10 text-center space-y-4">
              <div
                className="w-16 h-16 mx-auto grid place-items-center rounded-2xl bg-soft text-pri border border-line"
              >
                <ImageIcon size={30} />
              </div>
              <h3 className="font-semibold text-lg">Belum ada foto</h3>
              <div className="sk-alert sk-alert-warn max-w-md mx-auto text-left">
                <Info size={16} className="shrink-0 mt-0.5" />
                <span>
                  Foto acara mungkin belum selesai diproses fotografer. Halaman ini
                  menyegarkan diri otomatis — silakan tunggu sebentar, atau muat
                  ulang halaman bila belum juga muncul.
                </span>
              </div>
            </div>
          )
        )}
      </div>

      <Toast ref={toastRef} />
    </div>
  );
}
