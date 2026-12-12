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

  if (requiredRole) {
    const isAdmin = user.role === 'admin' || user.role === 'PLATFORM_ADMIN';
    if (requiredRole === 'admin' && !isAdmin) {
      return <Navigate to="/dashboard" replace />;
    }
    if (requiredRole === 'customer' && isAdmin) {
      return <Navigate to="/admin/dashboard" replace />;
    }
    if (requiredRole !== 'admin' && requiredRole !== 'customer' && user.role !== requiredRole) {
      return <Navigate to="/" replace />;
    }
  }

  return children;
}
