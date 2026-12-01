import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// Palet efek kanvas komponen kontrol (sparkle fokus, kristal checkbox,
// baji saat klik) diarahkan ke warna tema — bawaan sakuga violet/pink terang.
const fx = window.SakugaFX
if (fx && fx.P) {
  Object.assign(fx.P, {
    fill: '#fafafa',
    shade: '#a1a1aa',
    line: '#18181b',
    accent: '#e11d48',
    ink: '#18181b',
    sfx: ['#18181b', '#fafafa'],
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
