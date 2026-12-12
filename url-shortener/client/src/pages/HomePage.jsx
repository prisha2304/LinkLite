import { Link, Navigate } from 'react-router-dom';
import ShortenForm from '../components/ShortenForm';
import { useLinks } from '../hooks/useLinks';

export default function HomePage() {
  const { user, authLoading, authError, clearAuthError } = useLinks();

  if (authLoading) {
    return (
      <div className="card" style={{ maxWidth: '480px', margin: '3rem auto', textAlign: 'center' }}>
        <p className="text-muted">Loading LinkLite...</p>
      </div>
    );
  }

  if (user) {
    const isAdmin = user.role === 'admin' || user.role === 'PLATFORM_ADMIN';
    return (
      <Navigate
        to={isAdmin ? '/admin/dashboard' : '/dashboard'}
        replace
      />
    );
  }

  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Shorten your links, track your clicks.</h1>
        <p className="sub-heading">
          Clean, secure, and customizable short links with real-time analytics, QR codes, and password protection.
        </p>
      </header>

      {authError && (
        <div
          className="alert-box alert-error"
          style={{
            marginBottom: '1.25rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem'
          }}
        >
          <span>{authError}</span>
          <button
            type="button"
            onClick={clearAuthError}
            className="btn btn-sm btn-outline"
            style={{ padding: '0.2rem 0.5rem' }}
          >
            Dismiss
          </button>
        </div>
      )}

      <ShortenForm />

      <section className="card" style={{ textAlign: 'center', padding: '2rem 1.5rem' }}>
        <h2 className="section-title" style={{ marginBottom: '0.5rem' }}>
          Manage Your Links &amp; View Detailed Analytics
        </h2>
        <p className="sub-heading" style={{ marginBottom: '1.25rem' }}>
          Sign in or create a free customer account to save your shortened URLs, track 7-day click trends, edit destinations, and generate QR codes anytime.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Link to="/register" className="btn btn-primary">
            Create Free Account
          </Link>
          <Link to="/login" className="btn btn-secondary">
            Customer Sign In
          </Link>
          <Link to="/admin/login" className="btn btn-outline">
            Admin Portal
          </Link>
        </div>
      </section>
    </div>
  );
}
