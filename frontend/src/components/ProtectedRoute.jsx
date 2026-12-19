import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { LoadingState } from './StateViews';

export function ProtectedRoute({ role, children }) {
  const { loading, isAuthenticated, profile } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-vanilla">
        <LoadingState message="Verifying your CAMPA WALK session..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (role && profile?.role !== role) {
    const redirect = profile?.role === 'institute_admin' ? '/institute' : '/student';
    return <Navigate to={redirect} replace />;
  }

  return children;
}
