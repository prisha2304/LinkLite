import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, getShortUrl } from '../services/api';

export default function UnlockPage() {
  const { code } = useParams();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const data = await api.verifyLinkPassword(code, password);
      if (data.unlocked || data.maskedUrl) {
        window.location.href = getShortUrl(code);
      } else {
        setError('Unexpected response from server.');
        setSubmitting(false);
      }
    } catch (err) {
      setError(err.message || 'Incorrect password.');
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
      <div className="card" style={{ maxWidth: '440px', width: '100%', textAlign: 'center' }}>
        <h2 className="section-title">🔐 Password Protected Link</h2>
        <p className="modal-subtitle" style={{ marginTop: '0.5rem' }}>
          Link <strong>/{code}</strong> is protected. Enter the password below to unlock and visit:
        </p>

        {error && <div className="alert-box alert-error" style={{ textAlign: 'left' }}>{error}</div>}

        <form onSubmit={handleSubmit} style={{ textAlign: 'left', marginTop: '1rem' }}>
          <div className="form-group">
            <label htmlFor="unlock-password">Password:</label>
            <input
              type="password"
              id="unlock-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password..."
              required
              autoFocus
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '0.5rem' }}
          >
            {submitting ? 'Verifying...' : 'Unlock & Visit'}
          </button>
        </form>

        <div style={{ marginTop: '1.25rem' }}>
          <Link to="/" className="btn-text-link">
            ← Return to LinkLite
          </Link>
        </div>
      </div>
    </div>
  );
}
