import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useLinks } from '../hooks/useLinks';

export default function LoginPage() {
  const { user, authError, clearAuthError, checkAuth, refreshData } = useLinks();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    if (user) {
      const isAdmin = user.role === 'admin' || user.role === 'PLATFORM_ADMIN';
      navigate(isAdmin ? '/admin/dashboard' : '/dashboard', { replace: true });
    }
  }, [user, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await api.signIn({ identifier: identifier.trim(), password });
      await checkAuth();
      await refreshData('');
      const role = res.user?.role || 'customer';
      navigate(role === 'admin' ? '/admin/dashboard' : '/dashboard', { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAuth = () => {
    setError('');
    clearAuthError();
    setGoogleLoading(true);
    window.location.href = api.getGoogleAuthUrl();
  };

  return (
    <div style={{ maxWidth: '460px', margin: '1rem auto' }}>
      <header className="hero-section" style={{ marginBottom: '1.5rem' }}>
        <h1 className="main-heading" style={{ fontSize: '1.85rem' }}>Customer Sign In</h1>
        <p className="sub-heading">
          Sign in to access your LinkLite dashboard, manage your short links, and view analytics.
        </p>
      </header>

      <section className="card">
        {(error || authError) && (
          <div className="alert-box alert-error" style={{ marginTop: 0, marginBottom: '1rem' }}>
            {error || authError}
          </div>
        )}

        <div style={{ marginBottom: '1.25rem' }}>
          <button
            type="button"
            onClick={handleGoogleAuth}
            disabled={googleLoading || submitting}
            className="btn btn-outline"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.65rem',
              fontWeight: '600',
              padding: '0.75rem',
              borderColor: '#cbd5e1',
              backgroundColor: '#ffffff',
              color: '#1e293b'
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            {googleLoading ? 'Connecting to Google...' : 'Continue with Google'}
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            margin: '1rem 0',
            color: '#94a3b8',
            fontSize: '0.85rem'
          }}
        >
          <div style={{ flex: 1, height: '1px', backgroundColor: '#e2e8f0' }} />
          <span style={{ padding: '0 0.75rem' }}>or sign in with email</span>
          <div style={{ flex: 1, height: '1px', backgroundColor: '#e2e8f0' }} />
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="login-identifier">Username or Email:</label>
            <input
              type="text"
              id="login-identifier"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="e.g. alex@example.com"
              required
              autoComplete="username"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="login-password">Password:</label>
            <input
              type="password"
              id="login-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
              autoComplete="current-password"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '0.5rem' }}
          >
            {submitting ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <div
          style={{
            marginTop: '1.25rem',
            paddingTop: '1rem',
            borderTop: '1px solid #f1f5f9',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
            fontSize: '0.9rem'
          }}
        >
          <span>
            New to LinkLite?{' '}
            <Link to="/register" className="btn-text-link">
              Create an account
            </Link>
          </span>
          <Link to="/admin/login" className="btn-text-link" style={{ color: '#64748b' }}>
            Admin Portal →
          </Link>
        </div>
      </section>
    </div>
  );
}
