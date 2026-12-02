import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LinksProvider } from './context/LinksContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import EditModal from './components/EditModal';
import QrModal from './components/QrModal';
import AuthModal from './components/AuthModal';

import HomePage from './pages/HomePage';
import ManageLinksPage from './pages/ManageLinksPage';
import AnalyticsPage from './pages/AnalyticsPage';
import AboutPage from './pages/AboutPage';
import ContactPage from './pages/ContactPage';
import UnlockPage from './pages/UnlockPage';
import ProfilePage from './pages/ProfilePage';

export default function App() {
  const [authModal, setAuthModal] = useState({ open: false, mode: 'signin' });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth')) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const handleOpenAuth = (mode = 'signin') => {
    setAuthModal({ open: true, mode });
  };

  const handleCloseAuth = () => {
    setAuthModal((prev) => ({ ...prev, open: false }));
  };

  return (
    <LinksProvider>
      <BrowserRouter>
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
          <Navbar onOpenAuth={handleOpenAuth} />

          <main className="main-container">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/manage" element={<ManageLinksPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/unlock/:code" element={<UnlockPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>

          <Footer />

          {/* Reusable Modals */}
          <EditModal />
          <QrModal />
          <AuthModal
            isOpen={authModal.open}
            initialMode={authModal.mode}
            onClose={handleCloseAuth}
          />
        </div>
      </BrowserRouter>
    </LinksProvider>
  );
}
