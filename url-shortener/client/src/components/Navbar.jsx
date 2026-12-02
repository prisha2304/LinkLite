import { useRef, useState } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';
import { api, getAvatarUrl } from '../services/api';

export default function Navbar({ onOpenAuth }) {
  const { user, checkAuth, refreshData } = useLinks();
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const handleSignOut = async () => {
    try {
      await api.signOut();
      await checkAuth();
      await refreshData();
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      alert('Please select an image file (PNG, JPG, WebP, GIF).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      alert('Avatar image must be smaller than 2MB.');
      return;
    }

    setUploading(true);
    try {
      await api.uploadAvatar(file);
      await checkAuth();
    } catch (err) {
      alert(err.message || 'Avatar upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <nav className="navbar">
      <div className="nav-container">
        <div className="brand">
          <NavLink to="/" className="brand-link">
            <span className="brand-icon">🔗</span>
            <span className="brand-name">LinkLite</span>
          </NavLink>
        </div>

        <ul className="nav-links">
          <li>
            <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Home
            </NavLink>
          </li>
          <li>
            <NavLink to="/manage" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Manage Links
            </NavLink>
          </li>
          <li>
            <NavLink to="/analytics" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Analytics
            </NavLink>
          </li>
          <li>
            <NavLink to="/about" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              About Us
            </NavLink>
          </li>
          <li>
            <NavLink to="/contact" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Contact Us
            </NavLink>
          </li>
          {user && (
            <li>
              <NavLink to="/profile" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                Profile
              </NavLink>
            </li>
          )}
        </ul>

        <div className="nav-auth">
          {user ? (
            <div className="auth-user" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleAvatarChange}
                accept="image/png,image/jpeg,image/webp,image/gif"
                style={{ display: 'none' }}
              />

              {/* Clickable Profile Avatar & Username */}
              <Link
                to="/profile"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  textDecoration: 'none',
                  color: 'inherit',
                  padding: '0.2rem 0.4rem',
                  borderRadius: '6px',
                  transition: 'background 0.2s ease'
                }}
                title="View & Edit Profile"
              >
                {getAvatarUrl(user.avatar) ? (
                  <img
                    src={getAvatarUrl(user.avatar)}
                    alt={user.username}
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '50%',
                      objectFit: 'cover',
                      border: '2px solid #2563eb'
                    }}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  <span style={{ fontSize: '1.2rem' }}>👤</span>
                )}
                <span className="user-greeting" style={{ margin: 0 }}>
                  <strong>{user.username}</strong>
                </span>
              </Link>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="btn btn-sm btn-outline"
                title="Upload or change profile avatar photo (Max 2MB)"
                style={{ padding: '0.3rem 0.5rem', fontSize: '0.78rem' }}
              >
                {uploading ? '⏳' : '📷 Photo'}
              </button>
              <button type="button" onClick={handleSignOut} className="btn btn-sm btn-outline">
                Sign Out
              </button>
            </div>
          ) : (
            <div className="auth-buttons">
              <button
                type="button"
                onClick={() => onOpenAuth('signin')}
                className="btn btn-sm btn-secondary"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="btn btn-sm btn-primary"
              >
                Sign Up
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
