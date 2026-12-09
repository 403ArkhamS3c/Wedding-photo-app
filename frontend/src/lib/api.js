// Base URL backend API (Express).
// Diatur lewat variabel lingkungan VITE_API_URL; bila kosong, jatuh ke
// server lokal agar pengembangan tetap jalan tanpa konfigurasi.
export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
