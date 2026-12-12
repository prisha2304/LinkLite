import { useState, useEffect, useCallback } from 'react';
import { api, getShortUrl } from '../services/api';
import { useLinks } from '../hooks/useLinks';
import { getLinkStatus } from '../context/LinksContext';
import ClicksChart from '../components/ClicksChart';

function AdminStatusBadge({ link }) {
  const status = getLinkStatus(link);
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

export default function AdminDashboardPage() {
  const { openQrModal } = useLinks();

  const [activeTab, setActiveTab] = useState('urls');
  const [analytics, setAnalytics] = useState(null);
  const [urls, setUrls] = useState([]);
  const [users, setUsers] = useState([]);

  const [urlSearch, setUrlSearch] = useState('');
  const [urlStatus, setUrlStatus] = useState('all');
  const [urlSort, setUrlSort] = useState('newest');

  const [userSearch, setUserSearch] = useState('');
  const [userRole, setUserRole] = useState('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsRes, urlsRes, usersRes] = await Promise.all([
        api.fetchAdminAnalytics(),
        api.fetchAdminUrls({ search: urlSearch, status: urlStatus, sort: urlSort }),
        api.fetchAdminUsers({ search: userSearch, role: userRole })
      ]);
      setAnalytics(statsRes);
      setUrls(urlsRes.urls || []);
      setUsers(usersRes.users || []);
    } catch (err) {
      setError(err.message || 'Failed to load admin dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [urlSearch, urlStatus, urlSort, userSearch, userRole]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const handleToggleUrl = async (code) => {
    setError('');
    try {
      const res = await api.adminToggleUrlStatus(code);
      setActionMsg(res.message);
      setTimeout(() => setActionMsg(''), 3000);
      await loadAdminData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteUrl = async (code) => {
    if (!window.confirm(`Permanently delete link /${code}? This will also remove its click logs.`)) {
      return;
    }
    setError('');
    try {
      const res = await api.adminDeleteUrl(code);
      setActionMsg(res.message);
      setTimeout(() => setActionMsg(''), 3000);
      await loadAdminData();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <header className="hero-section">
        <span
          className="badge"
          style={{
            backgroundColor: '#eff6ff',
            color: '#1d4ed8',
            border: '1px solid #bfdbfe',
            marginBottom: '0.5rem'
          }}
        >
          🛡️ LinkLite Admin Control Center
        </span>
        <h1 className="main-heading">Admin Dashboard</h1>
        <p className="sub-heading">
          Platform-wide visibility across all customers, shortened URLs, ownership, and click analytics.
        </p>
      </header>

      {error && <div className="alert-box alert-error" style={{ marginBottom: '1rem' }}>{error}</div>}
      {actionMsg && <div className="alert-box alert-success" style={{ marginBottom: '1rem' }}>{actionMsg}</div>}

      {/* Platform KPI Cards */}
      <section className="card">
        <div className="card-header">
          <h2 className="section-title">📊 Platform Overview</h2>
          <span className="analytics-badge">All Users &amp; Links</span>
        </div>

        <div className="analytics-stats-grid">
          <div className="stat-card">
            <span className="stat-icon">👥</span>
            <div className="stat-details">
              <h3 className="stat-value">{analytics?.totalUsers ?? 0}</h3>
              <p className="stat-label">
                Total Users ({analytics?.totalCustomers ?? 0} Customers)
              </p>
            </div>
          </div>

          <div className="stat-card">
            <span className="stat-icon">🔗</span>
            <div className="stat-details">
              <h3 className="stat-value">{analytics?.totalLinks ?? 0}</h3>
              <p className="stat-label">Total Short URLs</p>
            </div>
          </div>

          <div className="stat-card">
            <span className="stat-icon">🖱️</span>
            <div className="stat-details">
              <h3 className="stat-value">{analytics?.totalClicks ?? 0}</h3>
              <p className="stat-label">Overall Platform Clicks</p>
            </div>
          </div>

          <div className="stat-card">
            <span className="stat-icon">✅</span>
            <div className="stat-details">
              <h3 className="stat-value">{analytics?.activeLinksCount ?? 0}</h3>
              <p className="stat-label">
                Active ({analytics?.disabledLinksCount ?? 0} Disabled)
              </p>
            </div>
          </div>
        </div>

        <div className="analytics-details-grid">
          <div className="chart-container-box">
            <h4 className="sub-section-title">Platform Clicks Over Time (Last 7 Days)</h4>
            <ClicksChart clicksByDate={analytics?.clicksByDate || []} />
          </div>

          <div className="insights-container-box">
            <h4 className="sub-section-title">Platform Traffic Breakdown</h4>
            <div className="breakdown-group">
              <strong>Top Referrers:</strong>
              <ul className="insights-list">
                {!analytics?.topReferrers || analytics.topReferrers.length === 0 ? (
                  <li><span className="text-muted">No click data yet</span></li>
                ) : (
                  analytics.topReferrers.map((r) => (
                    <li key={r.referrer}>
                      <span>{r.referrer}</span>
                      <strong>{r.count}</strong>
                    </li>
                  ))
                )}
              </ul>
            </div>

            <div className="breakdown-group">
              <strong>Devices:</strong>
              <div className="tags-container">
                {Object.entries(analytics?.devices || { Desktop: 0, Mobile: 0, Tablet: 0 }).map(
                  ([device, count]) => (
                    <span key={device} className="tag">{device}: {count}</span>
                  )
                )}
              </div>
            </div>

            <div className="breakdown-group">
              <strong>Browsers:</strong>
              <div className="tags-container">
                {Object.keys(analytics?.browsers || {}).length === 0 ? (
                  <span className="tag">No browser data yet</span>
                ) : (
                  Object.entries(analytics.browsers).map(([browser, count]) => (
                    <span key={browser} className="tag">{browser}: {count}</span>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Management Tabs */}
      <section className="card">
        <div className="auth-tabs" style={{ marginBottom: '1.25rem' }}>
          <button
            type="button"
            className={`auth-tab ${activeTab === 'urls' ? 'active' : ''}`}
            onClick={() => setActiveTab('urls')}
          >
            🔗 All Shortened URLs ({urls.length})
          </button>
          <button
            type="button"
            className={`auth-tab ${activeTab === 'users' ? 'active' : ''}`}
            onClick={() => setActiveTab('users')}
          >
            👥 Registered Users ({users.length})
          </button>
        </div>

        {activeTab === 'urls' ? (
          <div>
            <div className="card-header table-header-flex">
              <div>
                <h3 className="section-title">All Platform URLs</h3>
                <p className="table-subtitle">Inspect URL ownership, disable problematic links, or delete records.</p>
              </div>
              <div className="table-toolbar">
                <div className="search-box">
                  <input
                    type="text"
                    placeholder="Search URL or code..."
                    value={urlSearch}
                    onChange={(e) => setUrlSearch(e.target.value)}
                  />
                </div>
                <select
                  value={urlStatus}
                  onChange={(e) => setUrlStatus(e.target.value)}
                  className="btn btn-sm btn-outline"
                  style={{ padding: '0.5rem' }}
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                  <option value="expired">Expired</option>
                </select>
                <select
                  value={urlSort}
                  onChange={(e) => setUrlSort(e.target.value)}
                  className="btn btn-sm btn-outline"
                  style={{ padding: '0.5rem' }}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="most-clicks">Most Clicks</option>
                  <option value="alias-asc">Alias (A-Z)</option>
                </select>
              </div>
            </div>

            <div className="table-responsive">
              <table className="links-table">
                <thead>
                  <tr>
                    <th>Short Link</th>
                    <th>Destination URL</th>
                    <th>Owner</th>
                    <th className="text-center">Clicks</th>
                    <th className="text-center">Status</th>
                    <th className="text-center">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {urls.map((link) => (
                    <tr key={link._id || link.code}>
                      <td>
                        <a
                          href={getShortUrl(link.code)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="table-short-link"
                        >
                          /{link.code}
                        </a>
                        <div className="date-meta">
                          {new Date(link.createdAt).toLocaleDateString()}
                        </div>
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
                      </td>
                      <td>
                        {link.userId ? (
                          <div>
                            <strong style={{ fontSize: '0.88rem' }}>{link.userId.username}</strong>
                            <div className="date-meta">{link.userId.email}</div>
                          </div>
                        ) : (
                          <span className="badge-feature">Anonymous</span>
                        )}
                      </td>
                      <td className="text-center">
                        <span className="clicks-badge">{link.clicks || 0}</span>
                      </td>
                      <td className="text-center">
                        <AdminStatusBadge link={link} />
                      </td>
                      <td className="text-center">
                        <div className="action-buttons">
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
                            onClick={() => handleToggleUrl(link.code)}
                            className="btn btn-sm btn-secondary"
                            title={link.isActive ? 'Disable link' : 'Reactivate link'}
                          >
                            {link.isActive ? '⏸️ Disable' : '▶️ Reactivate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteUrl(link.code)}
                            className="btn btn-sm btn-delete"
                            title="Delete link"
                          >
                            🗑️
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && urls.length === 0 && (
                <div className="empty-state">No URLs match the current filters.</div>
              )}
            </div>
          </div>
        ) : (
          <div>
            <div className="card-header table-header-flex">
              <div>
                <h3 className="section-title">Registered Accounts</h3>
                <p className="table-subtitle">Search and filter customers and administrators.</p>
              </div>
              <div className="table-toolbar">
                <div className="search-box">
                  <input
                    type="text"
                    placeholder="Search username or email..."
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                  />
                </div>
                <select
                  value={userRole}
                  onChange={(e) => setUserRole(e.target.value)}
                  className="btn btn-sm btn-outline"
                  style={{ padding: '0.5rem' }}
                >
                  <option value="all">All Roles</option>
                  <option value="customer">Customers</option>
                  <option value="admin">Admins</option>
                </select>
              </div>
            </div>

            <div className="table-responsive">
              <table className="links-table">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Email</th>
                    <th className="text-center">Role</th>
                    <th className="text-center">Links</th>
                    <th className="text-center">Total Clicks</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u._id}>
                      <td><strong>{u.username}</strong></td>
                      <td>{u.email}</td>
                      <td className="text-center">
                        <span
                          className={`badge ${
                            u.role === 'admin' ? 'badge-disabled' : 'badge-active'
                          }`}
                        >
                          {u.role === 'admin' ? 'Admin' : 'Customer'}
                        </span>
                      </td>
                      <td className="text-center">
                        <span className="clicks-badge">{u.linkCount || 0}</span>
                      </td>
                      <td className="text-center">{u.totalClicks || 0}</td>
                      <td>
                        <span className="date-meta">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : 'N/A'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && users.length === 0 && (
                <div className="empty-state">No users match your search.</div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
