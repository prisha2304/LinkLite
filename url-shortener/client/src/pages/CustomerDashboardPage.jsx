import ShortenForm from '../components/ShortenForm';
import AnalyticsDashboard from '../components/AnalyticsDashboard';
import LinksTable from '../components/LinksTable';
import { useLinks } from '../hooks/useLinks';

export default function CustomerDashboardPage() {
  const { user } = useLinks();

  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Welcome back, {user?.username || 'Customer'}</h1>
        <p className="sub-heading">
          Create new short links, monitor your click analytics, and manage your saved URLs.
        </p>
      </header>

      <ShortenForm />
      <AnalyticsDashboard />
      <LinksTable showToolbar={true} />
    </div>
  );
}
