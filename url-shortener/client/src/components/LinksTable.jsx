import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';
import { getLinkStatus } from '../context/LinksContext';
import { getShortUrl } from '../services/api';

function StatusBadge({ status, link }) {
  if (status === 'disabled') {
    return <span className="badge badge-disabled">Disabled</span>;
  }
  if (status === 'expired') {
    if (link.maxClicks && link.clicks >= link.maxClicks) {
      return <span className="badge badge-limit">Limit Reached</span>;
    }
    if (link.isOneTime && link.isUsed) {
      return <span className="badge badge-expired">Used (1-Time)</span>;
    }
    return <span className="badge badge-expired">Expired</span>;
  }
  return <span className="badge badge-active">Active</span>;
}

export default function LinksTable({ showToolbar = true, limit = null }) {
  const {
    filteredLinks,
    loading,
    error,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    sortBy,
    setSortBy,
    selectedCodes,
    toggleSelectCode,
    selectAllCodes,
    clearSelection,
    openEditModal,
    openQrModal,
    toggleStatus,
    removeUrl,
    removeSelectedUrls
  } = useLinks();

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(limit || 10);

  // Reset to first page when search, filter or sort changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, sortBy]);

  const totalItems = filteredLinks.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const validPage = Math.min(currentPage, totalPages);
  const startIndex = (validPage - 1) * pageSize;
  const displayedLinks = limit
    ? filteredLinks.slice(0, limit)
    : filteredLinks.slice(startIndex, startIndex + pageSize);

  const allDisplayedSelected =
    displayedLinks.length > 0 &&
    displayedLinks.every((l) => selectedCodes.includes(l.code));

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      selectAllCodes(displayedLinks.map((l) => l.code));
    } else {
      clearSelection();
    }
  };

  const handleCopy = async (code) => {
    try {
      await navigator.clipboard.writeText(getShortUrl(code));
      alert('Copied short link to clipboard!');
    } catch {
      alert('Could not copy to clipboard.');
    }
  };

  return (
    <section className="card table-card">
      <div className="card-header table-header-flex">
        <div>
          <h2 className="section-title">Link Management</h2>
          <p className="table-subtitle">Search, filter, paginate, edit, and toggle status.</p>
        </div>

        {showToolbar && (
          <div className="table-toolbar">
            <div className="search-box">
              <input
                type="text"
                placeholder="Search by URL or alias..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoComplete="off"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="btn btn-outline"
                >
                  Clear
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="btn btn-sm btn-outline"
                style={{ padding: '0.5rem' }}
                title="Filter by Link Status"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
                <option value="expired">Expired</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="btn btn-sm btn-outline"
                style={{ padding: '0.5rem' }}
                title="Sort Links"
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="most-clicks">Most Clicks</option>
                <option value="alias-asc">Alias (A-Z)</option>
              </select>

              {!limit && (
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="btn btn-sm btn-outline"
                  style={{ padding: '0.5rem' }}
                  title="Rows per page"
                >
                  <option value={5}>5 per page</option>
                  <option value={10}>10 per page</option>
                  <option value={25}>25 per page</option>
                  <option value={50}>50 per page</option>
                </select>
              )}
            </div>

            {selectedCodes.length > 0 && (
              <button
                type="button"
                onClick={removeSelectedUrls}
                className="btn btn-delete"
              >
                🗑️ Delete Selected ({selectedCodes.length})
              </button>
            )}
          </div>
        )}
      </div>

      {loading && displayedLinks.length === 0 && (
        <p className="text-muted" style={{ padding: '1rem' }}>Loading links...</p>
      )}
      {error && (
        <div className="alert-box alert-error" style={{ margin: '1rem' }}>{error}</div>
      )}

      <div className="table-responsive">
        <table className="links-table">
          <thead>
            <tr>
              <th className="text-center" style={{ width: '40px' }}>
                <input
                  type="checkbox"
                  checked={allDisplayedSelected}
                  onChange={handleSelectAll}
                  title="Select all visible on this page"
                />
              </th>
              <th>Original Destination URL</th>
              <th>Short Link</th>
              <th>Created &amp; Expiry</th>
              <th className="text-center">Clicks</th>
              <th className="text-center">Status</th>
              <th className="text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {displayedLinks.map((link) => {
              const status = getLinkStatus(link);
              const isChecked = selectedCodes.includes(link.code);
              const shortUrl = getShortUrl(link.code);

              return (
                <tr key={link._id || link.code}>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectCode(link.code)}
                    />
                  </td>
                  <td>
                    <a
                      href={link.originalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="table-original-url"
                      title={link.originalUrl}
                    >
                      {link.originalUrl}
                    </a>
                    {link.isPasswordProtected && (
                      <span className="badge-feature" style={{ marginRight: '0.3rem' }}>
                        🔒 Password
                      </span>
                    )}
                    {link.isOneTime && (
                      <span className="badge-feature">⚡ One-Time</span>
                    )}
                  </td>
                  <td>
                    <a
                      href={shortUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="table-short-link"
                    >
                      /{link.code}
                    </a>
                  </td>
                  <td>
                    <div className="date-meta">
                      <div>Created: {new Date(link.createdAt).toLocaleDateString()}</div>
                      {link.expiryDate && (
                        <div>Expires: {new Date(link.expiryDate).toLocaleDateString()}</div>
                      )}
                      {link.maxClicks && <div>Max Clicks: {link.maxClicks}</div>}
                    </div>
                  </td>
                  <td className="text-center">
                    <span className="clicks-badge">{link.clicks || 0}</span>
                  </td>
                  <td className="text-center">
                    <StatusBadge status={status} link={link} />
                  </td>
                  <td className="text-center">
                    <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button
                        type="button"
                        onClick={() => handleCopy(link.code)}
                        className="btn btn-sm btn-outline"
                        title="Copy short link"
                      >
                        📋 Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => openQrModal(link.code)}
                        className="btn btn-sm btn-outline"
                        title="Show QR Code"
                      >
                        📱 QR
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(link)}
                        className="btn btn-sm btn-secondary"
                        title="Edit destination URL"
                      >
                        ✏️ Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleStatus(link.code)}
                        className="btn btn-sm btn-outline"
                        title="Toggle active status"
                      >
                        {link.isActive ? '⏸️ Disable' : '▶️ Enable'}
                      </button>
                      {link.isPasswordProtected && (
                        <Link
                          to={`/unlock/${link.code}`}
                          className="btn btn-sm btn-outline"
                          title="Open unlock page"
                        >
                          🔑 Unlock
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete link /${link.code}?`)) {
                            removeUrl(link.code);
                          }
                        }}
                        className="btn btn-sm btn-delete"
                        title="Delete short link"
                      >
                        🗑️
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {displayedLinks.length === 0 && !loading && (
          <div className="empty-state">
            <p>
              {search || statusFilter !== 'all'
                ? 'No shortened links match your filters.'
                : 'No shortened links found. Create your first link above!'}
            </p>
          </div>
        )}
      </div>

      {/* Pagination Controls */}
      {!limit && totalItems > 0 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '1rem',
            borderTop: '1px solid #f1f5f9',
            flexWrap: 'wrap',
            gap: '0.75rem',
            fontSize: '0.88rem',
            color: '#64748b'
          }}
        >
          <div>
            Showing <strong>{startIndex + 1}</strong> to{' '}
            <strong>{Math.min(startIndex + pageSize, totalItems)}</strong> of{' '}
            <strong>{totalItems}</strong> links
          </div>

          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <button
              type="button"
              disabled={validPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="btn btn-sm btn-outline"
              style={{ opacity: validPage <= 1 ? 0.5 : 1 }}
            >
              ◀ Previous
            </button>

            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter(
                (p) =>
                  p === 1 ||
                  p === totalPages ||
                  Math.abs(p - validPage) <= 1
              )
              .map((p, idx, arr) => {
                const prev = arr[idx - 1];
                const showEllipsis = prev && p - prev > 1;
                return (
                  <span key={p} style={{ display: 'inline-flex', alignItems: 'center' }}>
                    {showEllipsis && <span style={{ padding: '0 0.25rem' }}>...</span>}
                    <button
                      type="button"
                      onClick={() => setCurrentPage(p)}
                      className={`btn btn-sm ${p === validPage ? 'btn-primary' : 'btn-outline'}`}
                      style={{ minWidth: '32px', padding: '0.35rem 0.6rem' }}
                    >
                      {p}
                    </button>
                  </span>
                );
              })}

            <button
              type="button"
              disabled={validPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="btn btn-sm btn-outline"
              style={{ opacity: validPage >= totalPages ? 0.5 : 1 }}
            >
              Next ▶
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
