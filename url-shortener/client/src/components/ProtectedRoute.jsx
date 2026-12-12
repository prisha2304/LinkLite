import { Navigate } from 'react-router-dom';
import { useLinks } from '../hooks/useLinks';

export default function ProtectedRoute({ children, requiredRole = null, redirectTo = '/login' }) {
  const { user, authLoading } = useLinks();

  if (authLoading) {
    return (
      <div className="card" style={{ maxWidth: '480px', margin: '3rem auto', textAlign: 'center' }}>
        <p className="text-muted">Verifying authentication...</p>
      </div>
    );
  }

  if (!user) {
    return <Navigate to={redirectTo} replace />;
  }

  if (requiredRole && user.role !== requiredRole) {
    if (requiredRole === 'admin') {
      return <Navigate to="/dashboard" replace />;
    }
    if (user.role === 'admin') {
      return <Navigate to="/admin/dashboard" replace />;
    }
    return <Navigate to="/" replace />;
  }

  return children;
}
