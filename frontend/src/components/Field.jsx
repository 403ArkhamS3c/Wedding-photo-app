import { forwardRef } from 'react';

/**
 * Input teks berlabel — pengganti <sakuga-input> (tanpa skrip kustom).
 *
 *   <Field ref={emailRef} label="Email" type="email" name="email" ... />
 *
 * ref menunjuk ke <input> langsung, jadi readSakugaValue(ref) tetap bekerja.
 */
const Field = forwardRef(function Field({ label, className = '', ...props }, ref) {
  return (
    <label className="block">
      {label && <span className="sk-field-label">{label}</span>}
      <input ref={ref} className={`sk-input ${className}`.trim()} {...props} />
    </label>
  );
});

export default Field;
