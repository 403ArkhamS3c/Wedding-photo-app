import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Landing from './pages/Landing';
import Login from './pages/Login';
import PemilikDashboard from './pages/PemilikDashboard';
import FotograferDashboard from './pages/FotograferDashboard';
import AdminDashboard from './pages/AdminDashboard';
import RegistrasiTamu from './pages/RegistrasiTamu';
import GaleriTamu from './pages/GaleriTamu';
import LupaPassword from './pages/LupaPassword';
import ResetPassword from './pages/ResetPassword';
import RequireRole from './components/RequireRole';

function App() {
  return (
    <Router>
      <div className="min-h-screen font-sans">
        <Routes>
          {/* Landing page (pintu masuk) — halaman login pindah ke /login */}
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          {/* Dashboard dijaga sesi + peran */}
          <Route
            path="/pemilik"
            element={
              <RequireRole roles={['pemilik_acara']}>
                <PemilikDashboard />
              </RequireRole>
            }
          />
          <Route
            path="/fotografer"
            element={
              <RequireRole roles={['fotografer']}>
                <FotograferDashboard />
              </RequireRole>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireRole roles={['admin']}>
                <AdminDashboard />
              </RequireRole>
            }
          />
          <Route path="/tamu/:guestCode" element={<RegistrasiTamu />} />
          <Route path="/gallery" element={<GaleriTamu />} />
          {/* Dokumen Aplikasi v1.1 — Fitur Lupa Password (W-07, W-08) */}
          <Route path="/lupa-password" element={<LupaPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
        </Routes>
      </div>
    </Router>
  );
}

export default App;
