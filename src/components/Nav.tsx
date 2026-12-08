import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useAccessControl } from '../context/AccessControlContext';

function navLinkClass({ isActive }: { isActive: boolean }) {
  return isActive ? 'active' : undefined;
}

export default function Nav() {
  const { firebaseUser, profile } = useAuth();
  const { canAccess } = useAccessControl();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  async function handleLogout() {
    await signOut(auth);
    navigate('/');
  }

  const role = profile?.role;

  return (
    <header className="nav">
      <Link to="/" className="nav-brand" aria-label="KK Umbrellas home">
        <img src="/kk-logo-white.png" alt="KK Umbrellas" className="nav-logo" />
      </Link>
      <nav className="nav-links">
        <NavLink to="/" end className={navLinkClass}>
          Catalog
        </NavLink>
        {firebaseUser && (
          <NavLink to="/starred" className={navLinkClass}>
            ★ Starred
          </NavLink>
        )}
        {/* "Logs" covers two separately-toggleable facets (View Logs,
            Starred Register) presented as sub-tabs on one page — link to
            whichever of the two this role can actually open (View Logs by
            default), and stay highlighted on either of those two routes
            rather than just the one this link happens to point at. */}
        {(canAccess('viewLogs', role) || canAccess('starredRegister', role)) && (
          <Link
            to={canAccess('viewLogs', role) ? '/view-logs' : '/admin/starred-register'}
            className={pathname === '/view-logs' || pathname === '/admin/starred-register' ? 'active' : undefined}
          >
            Logs
          </Link>
        )}
        {canAccess('analytics', role) && (
          <NavLink to="/analytics" className={navLinkClass}>
            Analytics
          </NavLink>
        )}
        {canAccess('users', role) && (
          <NavLink to="/admin/users" className={navLinkClass}>
            Users
          </NavLink>
        )}
        {canAccess('accessControl', role) && (
          <NavLink to="/admin/access-control" className={navLinkClass}>
            Access Control
          </NavLink>
        )}
        {canAccess('productImages', role) && (
          <NavLink to="/admin/product-images" className={navLinkClass}>
            Product Images
          </NavLink>
        )}
      </nav>
      <div className="nav-user">
        {firebaseUser && (
          <>
            <span className="nav-email">{firebaseUser.email}</span>
            <button onClick={handleLogout}>Log out</button>
          </>
        )}
      </div>
    </header>
  );
}
