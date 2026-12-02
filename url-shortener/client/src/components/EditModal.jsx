import { useState, useEffect } from 'react';
import { useLinks } from '../hooks/useLinks';

export default function EditModal() {
  const { editModal, closeEditModal, editShortUrl } = useLinks();
  const [newUrl, setNewUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (editModal.link) {
      setNewUrl(editModal.link.originalUrl || '');
      setError('');
    }
  }, [editModal.link]);

  if (!editModal.open || !editModal.link) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await editShortUrl(editModal.link.code, newUrl.trim());
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box">
        <h3 className="modal-title">Edit Destination URL</h3>
        <p className="modal-subtitle">
          Update where <strong>/{editModal.link.code}</strong> redirects:
        </p>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="edit-url-input">New Destination URL:</label>
            <input
              type="url"
              id="edit-url-input"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              required
              placeholder="https://example.com/updated-link"
              autoFocus
            />
          </div>

          {error && <div className="alert-box alert-error">{error}</div>}

          <div className="modal-actions">
            <button
              type="button"
              onClick={closeEditModal}
              disabled={submitting}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
