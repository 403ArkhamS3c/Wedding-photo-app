import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  LogOut, RefreshCw, Trash2, Users, Calendar, Image as ImageIcon,
  ShieldCheck, Search, Check,
} from 'lucide-react';
import { useToast } from '../lib/controls';
import Toast from '../components/Toast';
import Brand from '../components/Brand';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL } from '../lib/api';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

const ROLE_OPTIONS = [
  { value: 'pemilik_acara', label: 'Pemilik Acara' },
  { value: 'fotografer', label: 'Fotografer' },
  { value: 'admin', label: 'Admin' },
];

const ROLE_LABEL = Object.fromEntries(ROLE_OPTIONS.map((r) => [r.value, r.label]));

async function apiFetch(path, options = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${session?.access_token || ''}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
}

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function AdminDashboard() {
  const [overview, setOverview] = useState(null);
  const [events, setEvents] = useState([]);
  const [users, setUsers] = useState([]);
  const [tab, setTab] = useState('events');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [eventToDelete, setEventToDelete] = useState(null);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [roleDraft, setRoleDraft] = useState({});
  const [savingRoleId, setSavingRoleId] = useState(null);
  const [showLogout, setShowLogout] = useState(false);

  const { ref: toastRef, show } = useToast();

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [ovRes, evRes, usRes] = await Promise.all([
        apiFetch('/admin/overview'),
        apiFetch('/admin/events'),
        apiFetch('/admin/users'),
      ]);
      const [ov, ev, us] = await Promise.all([
        ovRes.json().catch(() => ({})),
        evRes.json().catch(() => ({})),
        usRes.json().catch(() => ({})),
      ]);
      if (!ovRes.ok) throw new Error(ov.error || 'Gagal memuat ringkasan.');
      if (!evRes.ok) throw new Error(ev.error || 'Gagal memuat daftar acara.');
      if (!usRes.ok) throw new Error(us.error || 'Gagal memuat daftar pengguna.');
      setOverview(ov);
      setEvents(Array.isArray(ev.events) ? ev.events : []);
      setUsers(Array.isArray(us.users) ? us.users : []);
      setRoleDraft({});
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memuat data admin.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      /* sesi mungkin sudah berakhir — tetap bersihkan lokal */
    }
    localStorage.clear();
    window.location.href = '/login';
  };

  const handleDeleteEvent = async () => {
    if (!eventToDelete || deletingEvent) return;
    setDeletingEvent(true);
    try {
      const res = await apiFetch(`/admin/events/${eventToDelete.id}`, { method: 'DELETE' });
      const result = await res.json().catch(() => ({}));
      if (res.ok) {
        show(result.message || 'Acara berhasil dihapus.');
        setEventToDelete(null);
        await loadAll();
      } else {
        show(result.error || 'Gagal menghapus acara.');
      }
    } catch (err) {
      show('Kesalahan koneksi server: ' + err.message);
    } finally {
      setDeletingEvent(false);
    }
  };

  const handleSaveRole = async (user) => {
    const nextRole = roleDraft[user.id];
    if (!nextRole || nextRole === user.role || savingRoleId) return;
    setSavingRoleId(user.id);
    try {
      const res = await apiFetch(`/admin/users/${user.id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        show(result.error || 'Gagal mengubah peran.');
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, role: nextRole } : u)));
      setRoleDraft((prev) => {
        const next = { ...prev };
        delete next[user.id];
        return next;
      });
      show(result.message || 'Peran berhasil diubah.');
      // Perbarui ringkasan jumlah peran
      const ovRes = await apiFetch('/admin/overview');
      if (ovRes.ok) setOverview(await ovRes.json().catch(() => null));
    } catch (err) {
      show('Kesalahan koneksi server: ' + err.message);
    } finally {
      setSavingRoleId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredEvents = q
    ? events.filter((ev) => [ev.name, ev.guest_code, ev.photographer_code, ev.owner_email, ev.owner_name]
        .some((v) => String(v || '').toLowerCase().includes(q)))
    : events;
  const filteredUsers = q
    ? users.filter((u) => [u.email, u.full_name, ROLE_LABEL[u.role] || u.role]
        .some((v) => String(v || '').toLowerCase().includes(q)))
    : users;

  const stats = [
    { label: 'Total Acara', value: overview?.events ?? '-', icon: Calendar },
    { label: 'Total Pengguna', value: overview?.users ?? '-', icon: Users },
    { label: 'Tamu Terdaftar', value: overview?.guests ?? '-', icon: Users },
    { label: 'Total Foto', value: overview?.photos ?? '-', icon: ImageIcon },
    { label: 'Foto Diproses', value: overview?.processed ?? '-', icon: Check },
    { label: 'Hasil Cocok', value: overview?.matches ?? '-', icon: ShieldCheck },
  ];

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <Brand className="mb-3" />
            <span className="sk-kicker mb-2">Admin</span>
            <h1 className="text-2xl md:text-3xl font-semibold">Dashboard Admin</h1>
            <p className="text-dim text-sm font-medium mt-1">
              Pantau statistik, kelola acara, dan atur peran pengguna
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="sk-btn-ghost" onClick={loadAll} disabled={loading}>
              <RefreshCw size={16} />
              <span>Muat Ulang</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLogout(true)}
              aria-label="Keluar"
              className="sk-btn-ghost sk-btn-danger"
              style={{ width: 44, height: 44, borderRadius: 12, padding: 0, justifyContent: 'center' }}
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="sk-alert sk-alert-error mb-6" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Ringkasan statistik */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
          {stats.map((s) => (
            <div key={s.label} className="sk-card p-4">
              <div className="sk-iconbox sk-iconbox-soft mb-2">
                <s.icon size={16} />
              </div>
              <div className="text-2xl font-semibold">{loading && overview === null ? '…' : s.value}</div>
              <div className="text-xs font-bold text-dim mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>

        {overview?.roles && (
          <div className="sk-card-soft p-4 mb-6 flex flex-wrap gap-x-6 gap-y-1 text-xs font-bold text-dim">
            <span>Admin: <span className="text-ink">{overview.roles.admin}</span></span>
            <span>Pemilik Acara: <span className="text-ink">{overview.roles.pemilik_acara}</span></span>
            <span>Fotografer: <span className="text-ink">{overview.roles.fotografer}</span></span>
          </div>
        )}

        {/* Tab & pencarian */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-[10px] bg-soft border border-line w-full sm:w-72">
            {[
              { value: 'events', label: `Acara (${events.length})` },
              { value: 'users', label: `Pengguna (${users.length})` },
            ].map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => { setTab(t.value); setSearch(''); }}
                aria-pressed={tab === t.value}
                className={`py-2 px-3 rounded-lg text-sm ${
                  tab === t.value ? 'bg-card text-ink font-medium' : 'text-dim hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'events' ? 'Cari acara, kode, pemilik...' : 'Cari nama atau email...'}
              className="sk-input"
              style={{ paddingLeft: 36 }}
              aria-label="Cari"
            />
          </div>
        </div>

        {loading ? (
          <div className="sk-loading">
            <div className="sk-spinner" />
            <p>Memuat data admin...</p>
          </div>
        ) : tab === 'events' ? (
          <div className="sk-card p-4 md:p-6 space-y-4">
            <h2 className="font-semibold flex items-center gap-2">
              <Calendar size={18} className="text-acc" />
              Daftar Acara
            </h2>
            {filteredEvents.length === 0 ? (
              <p className="text-sm font-bold text-dim py-6 text-center">
                {events.length === 0 ? 'Belum ada acara.' : 'Tidak ada acara yang cocok dengan pencarian.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="text-xs text-dim font-bold uppercase tracking-wide border-b border-line">
                      <th className="py-2 pr-3">Acara</th>
                      <th className="py-2 pr-3">Pemilik</th>
                      <th className="py-2 pr-3">Kode</th>
                      <th className="py-2 pr-3">Isi</th>
                      <th className="py-2 pr-3">Dibuat</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEvents.map((ev) => (
                      <tr key={ev.id} className="border-b border-line last:border-0 align-top">
                        <td className="py-3 pr-3">
                          <div className="font-semibold">{ev.name}</div>
                          <div className="text-xs text-dim font-medium">
                            {formatDate(ev.event_date)}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium">{ev.owner_name || '-'}</div>
                          <div className="text-xs text-dim font-medium break-all">{ev.owner_email}</div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="text-xs font-bold text-dim">Tamu</div>
                          <div className="sk-code text-xs">{ev.guest_code}</div>
                          <div className="text-xs font-bold text-dim mt-1">Fotografer</div>
                          <div className="sk-code text-xs">{ev.photographer_code}</div>
                        </td>
                        <td className="py-3 pr-3 text-xs font-bold text-dim whitespace-nowrap">
                          <div>{ev.photo_count} foto</div>
                          <div>{ev.guest_count} tamu</div>
                          <div>{ev.match_count} cocok</div>
                        </td>
                        <td className="py-3 pr-3 text-xs font-medium text-dim whitespace-nowrap">
                          {formatDate(ev.created_at)}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setEventToDelete(ev)}
                            className="sk-btn-ghost sk-btn-danger"
                            aria-label={`Hapus acara ${ev.name}`}
                          >
                            <Trash2 size={14} />
                            <span>Hapus</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="sk-card p-4 md:p-6 space-y-4">
            <h2 className="font-semibold flex items-center gap-2">
              <Users size={18} className="text-acc" />
              Daftar Pengguna
            </h2>
            {filteredUsers.length === 0 ? (
              <p className="text-sm font-bold text-dim py-6 text-center">
                {users.length === 0 ? 'Belum ada pengguna.' : 'Tidak ada pengguna yang cocok dengan pencarian.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="text-xs text-dim font-bold uppercase tracking-wide border-b border-line">
                      <th className="py-2 pr-3">Nama</th>
                      <th className="py-2 pr-3">Email</th>
                      <th className="py-2 pr-3">Peran</th>
                      <th className="py-2 pr-3">Daftar</th>
                      <th className="py-2 text-right">Ubah Peran</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => {
                      const currentRole = u.role || 'pemilik_acara';
                      const draftRole = roleDraft[u.id] ?? currentRole;
                      const busy = savingRoleId === u.id;
                      const changed = draftRole !== currentRole;
                      return (
                        <tr key={u.id} className="border-b border-line last:border-0 align-middle">
                          <td className="py-3 pr-3 font-medium">{u.full_name || '-'}</td>
                          <td className="py-3 pr-3 text-xs font-medium text-dim break-all">{u.email}</td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span className="sk-code text-xs">{ROLE_LABEL[currentRole] || currentRole}</span>
                          </td>
                          <td className="py-3 pr-3 text-xs font-medium text-dim whitespace-nowrap">
                            {formatDate(u.created_at)}
                          </td>
                          <td className="py-3">
                            <div className="flex items-center justify-end gap-2">
                              <select
                                value={draftRole}
                                disabled={busy}
                                onChange={(e) => setRoleDraft((prev) => ({ ...prev, [u.id]: e.target.value }))}
                                aria-label={`Peran ${u.email}`}
                                className="sk-input"
                                style={{ width: 'auto', padding: '6px 10px' }}
                              >
                                {ROLE_OPTIONS.map((r) => (
                                  <option key={r.value} value={r.value}>{r.label}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleSaveRole(u)}
                                disabled={!changed || busy}
                                className="sk-btn-ghost"
                              >
                                {busy ? 'Menyimpan...' : 'Simpan'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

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
        open={!!eventToDelete}
        title={`Hapus acara "${eventToDelete?.name || ''}"?`}
        message="Semua tamu, foto, dan hasil pencocokan pada acara ini ikut terhapus permanen. Tindakan ini tidak bisa dibatalkan."
        confirmLabel={deletingEvent ? 'Menghapus...' : 'Ya, Hapus'}
        danger
        onConfirm={handleDeleteEvent}
        onCancel={() => { if (!deletingEvent) setEventToDelete(null); }}
      />

      <Toast ref={toastRef} />
    </div>
  );
}
