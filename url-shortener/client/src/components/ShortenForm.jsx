import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';
import { getShortUrl } from '../services/api';

export default function ShortenForm() {
  const { createShortUrl, openQrModal } = useLinks();

  const [url, setUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [customAlias, setCustomAlias] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [maxClicks, setMaxClicks] = useState('');
  const [password, setPassword] = useState('');
  const [isOneTime, setIsOneTime] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [createdLink, setCreatedLink] = useState(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    const trimmedUrl = url.trim();
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      setError('Please enter a valid URL starting with http:// or https://');
      return;
    }

    if (customAlias.trim()) {
      if (!/^[a-zA-Z0-9-_]{3,30}$/.test(customAlias.trim())) {
        setError('Custom alias must be 3-30 alphanumeric characters, hyphens or underscores.');
        return;
      }
    }

    if (expiryDate) {
      if (new Date(expiryDate).getTime() <= Date.now()) {
        setError('Expiry date must be in the future.');
        return;
      }
    }

    setSubmitting(true);

    try {
      const created = await createShortUrl({
        url: trimmedUrl,
        customAlias: customAlias.trim() || undefined,
        expiryDate: expiryDate || undefined,
        maxClicks: maxClicks ? Number(maxClicks) : undefined,
        password: password || undefined,
        isOneTime
      });

      setCreatedLink(created);
      setSuccess('Short link created successfully!');
      setUrl('');
      setCustomAlias('');
      setExpiryDate('');
      setMaxClicks('');
      setPassword('');
      setIsOneTime(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!createdLink) return;
    try {
      await navigator.clipboard.writeText(getShortUrl(createdLink.code));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy to clipboard.');
    }
  };

  return (
    <section className="card shortener-card">
      <form onSubmit={handleSubmit} className="shorten-form">
        <div className="input-group">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste your long URL here (e.g., https://example.com/very-long-url)"
            required
            autoComplete="off"
          />
          <button type="submit" disabled={submitting} className="btn btn-primary">
            {submitting ? 'Shortening...' : 'Shorten URL'}
          </button>
        </div>

        <div className="advanced-toggle-wrapper">
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="btn-text-link"
          >
            ⚙️ Advanced Options (Custom Alias, Expiry, Limits &amp; Password){' '}
            <span>{showAdvanced ? '▲' : '▼'}</span>
          </button>
        </div>

        {showAdvanced && (
          <div className="advanced-panel">
            <div className="options-grid">
              <div className="form-group">
                <label htmlFor="custom-alias-input">Custom Alias (Optional):</label>
                <div className="prefix-input-wrap">
                  <span className="prefix-label">/</span>
                  <input
                    type="text"
                    id="custom-alias-input"
                    value={customAlias}
                    onChange={(e) => setCustomAlias(e.target.value)}
                    placeholder="e.g. final-project"
                    maxLength={30}
                    autoComplete="off"
                  />
                </div>
                <small className="field-help">Letters, numbers, hyphens &amp; underscores (3-30 chars).</small>
              </div>

              <div className="form-group">
                <label htmlFor="expiry-date-input">Expiry Date (Optional):</label>
                <input
                  type="datetime-local"
                  id="expiry-date-input"
                  value={expiryDate}
                  min={new Date(Date.now() + 60000).toISOString().slice(0, 16)}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
                <small className="field-help">Link will automatically expire after this date.</small>
              </div>

              <div className="form-group">
                <label htmlFor="max-clicks-input">Max Click Limit (Optional):</label>
                <input
                  type="number"
                  id="max-clicks-input"
                  min="1"
                  value={maxClicks}
                  onChange={(e) => setMaxClicks(e.target.value)}
                  placeholder="e.g. 10"
                />
                <small className="field-help">Link becomes inaccessible after reaching this click limit.</small>
              </div>

              <div className="form-group">
                <label htmlFor="link-password-input">Password Protection (Optional):</label>
                <input
                  type="password"
                  id="link-password-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Set a password for access"
                />
                <small className="field-help">Visitors must enter this password to be redirected.</small>
              </div>
            </div>

            <div className="checkbox-group">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={isOneTime}
                  onChange={(e) => setIsOneTime(e.target.checked)}
                />
                <span>
                  <strong>One-Time Link:</strong> Expire immediately after the first successful redirect visit.
                </span>
              </label>
            </div>
          </div>
        )}
      </form>

      {error && <div className="alert-box alert-error">{error}</div>}
      {success && <div className="alert-box alert-success">{success}</div>}

      {createdLink && (
        <div className="result-box">
          <span className="result-label">🎉 Your Shortened Link is Ready:</span>
          <div className="result-content">
            <a
              href={getShortUrl(createdLink.code)}
              target="_blank"
              rel="noopener noreferrer"
              className="short-link-text"
            >
              {getShortUrl(createdLink.code)}
            </a>
            <div className="result-actions">
              <button type="button" onClick={handleCopy} className="btn btn-secondary">
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => openQrModal(createdLink.code)}
                className="btn btn-secondary"
              >
                Get QR Code
              </button>
              {createdLink.isPasswordProtected && (
                <Link to={`/unlock/${createdLink.code}`} className="btn btn-outline">
                  Unlock Page
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
