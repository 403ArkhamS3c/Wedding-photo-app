import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

/**
 * Notifikasi pesan (toast) sederhana tanpa kanvas/animasi dekoratif.
 *
 * API sama dengan elemen sakuga yang lama: pasang ref lalu panggil
 * ref.current.show('pesan'). Pesan hilang sendiri ±3 detik.
 */
const Toast = forwardRef(function Toast(_props, ref) {
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  const timerRef = useRef(null);

  useImperativeHandle(ref, () => ({
    show(msg) {
      setMessage(String(msg ?? ''));
      setVisible(true);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setVisible(false), 3200);
    },
  }));

  useEffect(() => () => clearTimeout(timerRef.current), []);

  if (!visible) return null;

  return (
    <div className="sk-toast" role="status" aria-live="polite">
      <span className="sk-toast-text">{message}</span>
      <button
        type="button"
        className="sk-toast-close"
        aria-label="Tutup pesan"
        onClick={() => setVisible(false)}
      >
        ✕
      </button>
    </div>
  );
});

export default Toast;
