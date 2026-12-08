import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAccessControl } from '../context/AccessControlContext';

function navLinkClass({ isActive }: { isActive: boolean }) {
  return isActive ? 'active' : undefined;
}

// Shared sub-tab row for the two pages that live under the main nav's
// single "Logs" entry — View Logs and Starred Register stay separately
// toggleable in Access Control, so each tab only renders if this account
// can actually open it (same facet check ProtectedRoute uses for the
// route itself).
export default function LogsTabs() {
  const { profile } = useAuth();
  const { canAccess } = useAccessControl();
  const role = profile?.role;

  return (
    <div className="sub-tabs">
      {canAccess('viewLogs', role) && (
        <NavLink to="/view-logs" className={navLinkClass}>
          View Logs
        </NavLink>
      )}
      {canAccess('starredRegister', role) && (
        <NavLink to="/admin/starred-register" className={navLinkClass}>
          Starred Register
        </NavLink>
      )}
    </div>
  );
}
