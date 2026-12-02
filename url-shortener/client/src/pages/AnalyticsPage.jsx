import AnalyticsDashboard from '../components/AnalyticsDashboard';

export default function AnalyticsPage() {
  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Traffic &amp; Click Analytics</h1>
        <p className="sub-heading">
          Visual metrics, 7-day click trend chart, top referrers, device distribution, and browser statistics powered by MongoDB aggregation.
        </p>
      </header>

      <AnalyticsDashboard />
    </div>
  );
}
