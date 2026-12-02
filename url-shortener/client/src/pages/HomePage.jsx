import ShortenForm from '../components/ShortenForm';
import AnalyticsDashboard from '../components/AnalyticsDashboard';
import LinksTable from '../components/LinksTable';

export default function HomePage() {
  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Shorten your links, track your clicks.</h1>
        <p className="sub-heading">
          Clean, secure, and customizable short links with real-time analytics, QR codes, and password protection.
        </p>
      </header>

      <ShortenForm />
      <AnalyticsDashboard />
      <LinksTable showToolbar={true} />
    </div>
  );
}
