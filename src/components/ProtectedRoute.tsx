import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAccessControl } from '../context/AccessControlContext';
import type { Facet } from '../types';

export default function ProtectedRoute({
  children,
  facet,
}: {
  children: ReactNode;
  /** Which part of the app this route is — checked against the
   * role x facet matrix an admin controls from the Access Control page,
   * instead of a role list hardcoded here. */
  facet: Facet;
}) {
  const { firebaseUser, profile, loading: authLoading } = useAuth();
  const { canAccess, loading: acLoading } = useAccessControl();

  if (authLoading || acLoading) return <div className="page-loading">Loading…</div>;
  if (!firebaseUser) return <Navigate to="/" replace />;
  if (!profile || !canAccess(facet, profile.role)) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}
