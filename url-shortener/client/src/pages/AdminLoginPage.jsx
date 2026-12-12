import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useLinks } from '../hooks/useLinks';

export default function AdminLoginPage() {
  const { user, checkAuth, refreshData } = useLinks();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      if (user.role === 'admin') {
        navigate('/admin/dashboard', { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    }
  }, [user, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.adminSignIn({ identifier: identifier.trim(), password });
      await checkAuth();
      await refreshData('');
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setError(err.message || 'Admin authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: '460px', margin: '1rem auto' }}>
      <header className="hero-section" style={{ marginBottom: '1.5rem' }}>
        <span
          className="badge"
          style={{
            backgroundColor: '#fef2f2',
            color: '#b91c1c',
            border: '1px solid #fecaca',
            marginBottom: '0.65rem'
          }}
        >
          🛡️ Restricted Admin Portal
        </span>
        <h1 className="main-heading" style={{ fontSize: '1.85rem' }}>Admin Sign In</h1>
        <p className="sub-heading">
          Authorized administrators only. Sign in to manage platform users, URLs, and overall analytics.
        </p>
      </header>

      <section className="card" style={{ borderTop: '4px solid #2563eb' }}>
        {error && (
          <div className="alert-box alert-error" style={{ marginTop: 0, marginBottom: '1rem' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="admin-identifier">Admin Email or Username:</label>
            <input
              type="text"
              id="admin-identifier"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="admin@linklite.com"
              required
              autoComplete="username"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="admin-password">Admin Password:</label>
            <input
              type="password"
              id="admin-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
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
            {submitting ? 'Authenticating...' : 'Sign In to Admin Dashboard'}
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
            fontSize: '0.88rem'
          }}
        >
          <Link to="/login" className="btn-text-link">
            ← Customer Sign In
          </Link>
          <Link to="/" className="btn-text-link" style={{ color: '#64748b' }}>
            Back to Home
          </Link>
        </div>
      </section>
    </div>
  );
}
