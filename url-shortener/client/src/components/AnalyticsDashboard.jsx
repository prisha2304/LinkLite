import { useLinks } from '../hooks/useLinks';
import ClicksChart from './ClicksChart';

export default function AnalyticsDashboard() {
  const { analytics, user, loading, error } = useLinks();

  const scopeLabel = user ? `${user.username}'s Links` : 'Anonymous Overview';
  const inactiveCount = analytics
    ? (analytics.expiredLinksCount || 0) + (analytics.disabledLinksCount || 0)
    : 0;

  return (
    <section className="card analytics-dashboard">
      <div className="card-header">
        <h2 className="section-title">📊 Click Analytics Dashboard</h2>
        <span className="analytics-badge">{scopeLabel}</span>
      </div>

      {loading && !analytics && (
        <p className="text-muted">Loading analytics...</p>
      )}
      {error && !analytics && (
        <div className="alert-box alert-error">{error}</div>
      )}

      <div className="analytics-stats-grid">
        <div className="stat-card">
          <span className="stat-icon">🔗</span>
          <div className="stat-details">
            <h3 className="stat-value">{analytics?.totalLinks ?? 0}</h3>
            <p className="stat-label">Total Short Links</p>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-icon">🖱️</span>
          <div className="stat-details">
            <h3 className="stat-value">{analytics?.totalClicks ?? 0}</h3>
            <p className="stat-label">Total Clicks Tracked</p>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-icon">✅</span>
          <div className="stat-details">
            <h3 className="stat-value">{analytics?.activeLinksCount ?? 0}</h3>
            <p className="stat-label">Active Links</p>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-icon">⏳</span>
          <div className="stat-details">
            <h3 className="stat-value">{inactiveCount}</h3>
            <p className="stat-label">Expired / Disabled</p>
          </div>
        </div>
      </div>

      <div className="analytics-details-grid">
        <div className="chart-container-box">
          <h4 className="sub-section-title">Clicks Over Time (Last 7 Days)</h4>
          <ClicksChart clicksByDate={analytics?.clicksByDate || []} />
        </div>

        <div className="insights-container-box">
          <h4 className="sub-section-title">Traffic Breakdown</h4>

          <div className="breakdown-group">
            <strong>Top Referrers:</strong>
            <ul className="insights-list">
              {!analytics?.topReferrers || analytics.topReferrers.length === 0 ? (
                <li>
                  <span className="text-muted">No click data yet</span>
                </li>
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
                  <span key={device} className="tag">
                    {device}: {count}
                  </span>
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
                  <span key={browser} className="tag">
                    {browser}: {count}
                  </span>
                ))
              )}
            </div>
          </div>

          <div className="location-notice">
            <small>
              📍 <em>{analytics?.locationNote || 'Geographic location tracking is unavailable for local / private network requests.'}</em>
            </small>
          </div>
        </div>
      </div>
    </section>
  );
}
