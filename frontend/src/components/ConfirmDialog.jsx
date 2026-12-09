/**
 * Dialog konfirmasi minimalis — dipakai untuk:
 *   - konfirmasi keluar (logout) di dashboard pemilik & fotografer
 *   - konfirmasi menghapus acara di dashboard pemilik
 *
 * Pola & gaya mengikuti modal "Buat Acara" yang sudah ada
 * (overlay gelap + sk-card).
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  danger = false,
  onConfirm,
  onCancel,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 z-50"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="sk-card w-full max-w-sm p-6 space-y-4">
        <div>
          <span className="sk-kicker mb-1.5">Konfirmasi</span>
          <h3 className="text-lg font-semibold">{title}</h3>
        </div>
        <p className="text-sm text-dim font-medium leading-relaxed">{message}</p>
        <div className="flex gap-3 justify-end pt-1">
          <button type="button" onClick={onCancel} className="sk-btn-ghost sk-btn-soft">
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={danger ? 'sk-btn-ghost sk-btn-danger' : 'sk-btn-ghost'}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
