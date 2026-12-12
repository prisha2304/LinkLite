import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';
import { api, getAvatarUrl } from '../services/api';

export default function ProfilePage() {
  const { user, checkAuth, refreshData } = useLinks();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [profileStats, setProfileStats] = useState(null);
  const [loadingStats, setLoadingStats] = useState(true);

  // Edit username states
  const [isEditingUsername, setIsEditingUsername] = useState(false);
  const [usernameInput, setUsernameInput] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);

  // Upload avatar states
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Change password states
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Alerts
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Load stats
  useEffect(() => {
    if (!user) return;
    setUsernameInput(user.username || '');

    async function loadStats() {
      try {
        setLoadingStats(true);
        const data = await api.getProfile();
        setProfileStats(data.stats || { totalLinks: 0, totalClicks: 0 });
      } catch (err) {
        console.error('Failed to load profile stats:', err);
      } finally {
        setLoadingStats(false);
      }
    }
    loadStats();
  }, [user]);

  if (!user) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
        <div className="card" style={{ maxWidth: '440px', margin: '0 auto' }}>
          <h2 className="section-title">Sign In Required</h2>
          <p className="content-paragraph" style={{ marginTop: '0.5rem' }}>
            Please sign in to view and manage your profile.
          </p>
          <div style={{ marginTop: '1.25rem' }}>
            <Link to="/" className="btn btn-primary">
              Go to Home Page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const avatarUrl = getAvatarUrl(user.avatar);

  const handleAvatarFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (PNG, JPG, WebP, GIF).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Avatar photo must be smaller than 2MB.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setUploadingAvatar(true);

    try {
      await api.uploadAvatar(file);
      await checkAuth();
      setSuccessMsg('Profile photo updated successfully!');
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to upload profile photo.');
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveUsername = async (e) => {
    e.preventDefault();
    const trimmed = usernameInput.trim();
    if (!trimmed) {
      setErrorMsg('Username cannot be empty.');
      return;
    }
    if (trimmed.length < 3 || trimmed.length > 30) {
      setErrorMsg('Username must be between 3 and 30 characters.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setSavingUsername(true);

    try {
      await api.updateProfile({ username: trimmed });
      await checkAuth();
      await refreshData();
      setIsEditingUsername(false);
      setSuccessMsg('Username updated successfully!');
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update username.');
    } finally {
      setSavingUsername(false);
    }
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (newPassword.length < 6) {
      setErrorMsg('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg('New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      await api.changePassword({
        currentPassword: user.hasPasswordAuth ? currentPassword : '',
        newPassword
      });
      await checkAuth();
      setIsChangingPassword(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setSuccessMsg('Password updated successfully!');
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const formattedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      })
    : 'Recently';

  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">User Profile</h1>
        <p className="sub-heading">
          Manage your account details, profile picture, and inspect your link activity.
        </p>
      </header>

      <section className="card" style={{ maxWidth: '640px', margin: '0 auto 2rem' }}>
        {errorMsg && <div className="alert-box alert-error">{errorMsg}</div>}
        {successMsg && <div className="alert-box alert-success">{successMsg}</div>}

        {/* Profile Header & Avatar Card */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '1.5rem',
            paddingBottom: '1.5rem',
            borderBottom: '1px solid #e2e8f0',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ position: 'relative' }}>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleAvatarFile}
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
            />
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={user.username}
                style={{
                  width: '90px',
                  height: '90px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '3px solid #2563eb',
                  boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)'
                }}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <div
                style={{
                  width: '90px',
                  height: '90px',
                  borderRadius: '50%',
                  backgroundColor: '#eff6ff',
                  color: '#2563eb',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '2.5rem',
                  border: '2px dashed #93c5fd'
                }}
              >
                👤
              </div>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingAvatar}
              className="btn btn-sm btn-secondary"
              style={{
                position: 'absolute',
                bottom: '-6px',
                right: '-6px',
                borderRadius: '50%',
                width: '32px',
                height: '32px',
                padding: 0,
                boxShadow: '0 2px 4px rgba(0,0,0,0.15)'
              }}
              title="Change profile photo (Max 2MB)"
            >
              📷
            </button>
          </div>

          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: '1.4rem', color: '#0f172a', margin: 0 }}>
                {user.username}
              </h2>
              <span
                className={`badge ${user.role === 'admin' ? 'badge-disabled' : 'badge-active'}`}
              >
                {user.role === 'admin' ? 'Admin' : 'Customer'}
              </span>
              {user.hasGoogleAuth ? (
                <span className="badge badge-active" title="Google OAuth Linked">
                  Google Account
                </span>
              ) : (
                <span className="badge badge-feature">Email / Password</span>
              )}
            </div>
            <p style={{ color: '#64748b', fontSize: '0.95rem', margin: '0.35rem 0' }}>
              {user.email}
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingAvatar}
              className="btn-text-link"
              style={{ fontSize: '0.85rem' }}
            >
              {uploadingAvatar ? 'Uploading photo...' : 'Change profile picture'}
            </button>
          </div>
        </div>

        {/* Profile Information List */}
        <div style={{ marginTop: '1.5rem' }}>
          <h3 className="sub-section-title">Account Details</h3>

          {/* Username Row */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '0.75rem 0',
              borderBottom: '1px solid #f1f5f9'
            }}
          >
            <div>
              <span style={{ fontSize: '0.85rem', color: '#64748b', display: 'block' }}>
                Username
              </span>
              {!isEditingUsername ? (
                <strong style={{ fontSize: '1rem', color: '#1e293b' }}>{user.username}</strong>
              ) : (
                <form
                  onSubmit={handleSaveUsername}
                  style={{ display: 'flex', gap: '0.5rem', marginTop: '0.35rem' }}
                >
                  <input
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    minLength={3}
                    maxLength={30}
                    required
                    style={{
                      padding: '0.4rem 0.65rem',
                      fontSize: '0.95rem',
                      border: '1.5px solid #2563eb',
                      borderRadius: '6px'
                    }}
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={savingUsername}
                    className="btn btn-sm btn-primary"
                  >
                    {savingUsername ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingUsername(false);
                      setUsernameInput(user.username);
                    }}
                    className="btn btn-sm btn-secondary"
                  >
                    Cancel
                  </button>
                </form>
              )}
            </div>

            {!isEditingUsername && (
              <button
                type="button"
                onClick={() => setIsEditingUsername(true)}
                className="btn btn-sm btn-outline"
              >
                ✏️ Edit
              </button>
            )}
          </div>

          {/* Email Row */}
          <div
            style={{
              padding: '0.75rem 0',
              borderBottom: '1px solid #f1f5f9'
            }}
          >
            <span style={{ fontSize: '0.85rem', color: '#64748b', display: 'block' }}>
              Email Address
            </span>
            <span style={{ fontSize: '1rem', color: '#1e293b', fontWeight: '500' }}>
              {user.email}
            </span>
          </div>

          {/* Member Since Row */}
          <div
            style={{
              padding: '0.75rem 0',
              borderBottom: '1px solid #f1f5f9'
            }}
          >
            <span style={{ fontSize: '0.85rem', color: '#64748b', display: 'block' }}>
              Member Since
            </span>
            <span style={{ fontSize: '1rem', color: '#1e293b', fontWeight: '500' }}>
              {formattedDate}
            </span>
          </div>

          {/* Account Authentication Method */}
          <div
            style={{
              padding: '0.75rem 0',
              borderBottom: '1px solid #f1f5f9'
            }}
          >
            <span style={{ fontSize: '0.85rem', color: '#64748b', display: 'block' }}>
              Authentication Provider
            </span>
            <span style={{ fontSize: '0.95rem', color: '#1e293b', fontWeight: '500' }}>
              {user.hasGoogleAuth
                ? '🌐 Google Sign-In (OAuth 2.0)'
                : '🔑 LinkLite Direct Authentication'}
            </span>
          </div>

          {/* Security / Password Row */}
          <div
            style={{
              padding: '0.75rem 0',
              borderBottom: '1px solid #f1f5f9'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '0.85rem', color: '#64748b', display: 'block' }}>
                  Password
                </span>
                <span style={{ fontSize: '0.95rem', color: '#1e293b', fontWeight: '500' }}>
                  {user.hasPasswordAuth ? '••••••••••••' : 'Not configured (Google OAuth)'}
                </span>
              </div>
              {!isChangingPassword && (
                <button
                  type="button"
                  onClick={() => setIsChangingPassword(true)}
                  className="btn btn-sm btn-outline"
                >
                  🔒 Change Password
                </button>
              )}
            </div>

            {isChangingPassword && (
              <form onSubmit={handleSavePassword} style={{ marginTop: '0.75rem' }}>
                {user.hasPasswordAuth && (
                  <div className="form-group">
                    <label htmlFor="current-password">Current Password:</label>
                    <input
                      type="password"
                      id="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                )}
                <div className="form-group">
                  <label htmlFor="new-password">New Password:</label>
                  <input
                    type="password"
                    id="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="confirm-new-password">Confirm New Password:</label>
                  <input
                    type="password"
                    id="confirm-new-password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="btn btn-sm btn-primary"
                  >
                    {savingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsChangingPassword(false);
                      setCurrentPassword('');
                      setNewPassword('');
                      setConfirmNewPassword('');
                    }}
                    className="btn btn-sm btn-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Link Activity Stats Summary */}
        <div style={{ marginTop: '1.5rem' }}>
          <h3 className="sub-section-title">Your Activity Summary</h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '1rem',
              marginTop: '0.75rem'
            }}
          >
            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '1rem',
                textAlign: 'center'
              }}
            >
              <span style={{ fontSize: '1.5rem', display: 'block' }}>🔗</span>
              <strong style={{ fontSize: '1.4rem', color: '#0f172a' }}>
                {loadingStats ? '...' : profileStats?.totalLinks ?? 0}
              </strong>
              <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.2rem' }}>
                Total Short Links
              </div>
            </div>

            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '1rem',
                textAlign: 'center'
              }}
            >
              <span style={{ fontSize: '1.5rem', display: 'block' }}>🖱️</span>
              <strong style={{ fontSize: '1.4rem', color: '#0f172a' }}>
                {loadingStats ? '...' : profileStats?.totalClicks ?? 0}
              </strong>
              <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.2rem' }}>
                Total Clicks Tracked
              </div>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div
          style={{
            marginTop: '2rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <Link
              to={user.role === 'admin' ? '/admin/dashboard' : '/manage'}
              className="btn btn-primary"
            >
              {user.role === 'admin' ? 'Go to Admin Dashboard' : 'Manage My Links'}
            </Link>
            <Link to="/" className="btn btn-outline">
              Back to Home
            </Link>
          </div>

          <button
            type="button"
            onClick={async () => {
              await api.signOut();
              await checkAuth();
              await refreshData();
              navigate('/');
            }}
            className="btn btn-outline"
            style={{ color: '#dc2626', borderColor: '#fca5a5' }}
          >
            Sign Out
          </button>
        </div>
      </section>
    </div>
  );
}
