import { useLinks } from '../hooks/useLinks';

export default function BackendWakeGate({ children }) {
  const { backendStatus, retryWakeUp } = useLinks();

  if (backendStatus === 'waking') {
    return (
      <div className="card" style={{ maxWidth: '500px', margin: '3rem auto', textAlign: 'center', padding: '2rem 1.5rem' }}>
        <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>⏳</div>
        <h2 className="section-title" style={{ marginBottom: '0.5rem' }}>
          Waking up LinkLite server... This may take a moment.
        </h2>
        <p className="sub-heading" style={{ fontSize: '0.92rem' }}>
          Our cloud backend is starting up from sleep mode. The page will load automatically as soon as it is ready.
        </p>
      </div>
    );
  }

  if (backendStatus === 'unavailable') {
    return (
      <div className="card" style={{ maxWidth: '500px', margin: '3rem auto', textAlign: 'center', padding: '2rem 1.5rem' }}>
        <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>⚠️</div>
        <h2 className="section-title" style={{ marginBottom: '0.5rem' }}>
          LinkLite server is temporarily unavailable
        </h2>
        <p className="sub-heading" style={{ fontSize: '0.92rem', marginBottom: '1.25rem' }}>
          We could not reach the backend server right now. Please click below to try again.
        </p>
        <button type="button" onClick={retryWakeUp} className="btn btn-primary">
          Retry Connection
        </button>
      </div>
    );
  }

  return children;
}
