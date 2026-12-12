import { useRef, useState } from 'react';
import { NavLink, Link, useNavigate } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';
import { api, getAvatarUrl } from '../services/api';

export default function Navbar() {
  const { user, checkAuth } = useLinks();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const isAdmin = user?.role === 'admin' || user?.role === 'PLATFORM_ADMIN';

  const handleSignOut = async () => {
    try {
      await api.signOut();
      await checkAuth();
      navigate('/');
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
          {!user && (
            <>
              <li>
                <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  Home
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
            </>
          )}

          {user && !isAdmin && (
            <>
              <li>
                <NavLink to="/dashboard" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  Dashboard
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
                <NavLink to="/profile" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  Profile
                </NavLink>
              </li>
            </>
          )}

          {user && isAdmin && (
            <>
              <li>
                <NavLink to="/admin/dashboard" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  Admin Dashboard
                </NavLink>
              </li>
              <li>
                <NavLink to="/profile" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  Profile
                </NavLink>
              </li>
            </>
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

              <Link
                to="/profile"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  textDecoration: 'none',
                  color: 'inherit',
                  padding: '0.2rem 0.4rem',
                  borderRadius: '6px'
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
                {isAdmin && (
                  <span
                    className="badge badge-disabled"
                    style={{ fontSize: '0.68rem', padding: '0.15rem 0.4rem' }}
                  >
                    ADMIN
                  </span>
                )}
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
                Logout
              </button>
            </div>
          ) : (
            <div className="auth-buttons">
              <Link to="/login" className="btn btn-sm btn-secondary">
                Login
              </Link>
              <Link to="/register" className="btn btn-sm btn-primary">
                Register
              </Link>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
