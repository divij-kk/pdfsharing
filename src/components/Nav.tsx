import { Link, NavLink, useNavigate } from 'react-router-dom';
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
        {canAccess('viewLogs', role) && (
          <NavLink to="/view-logs" className={navLinkClass}>
            View Logs
          </NavLink>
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
        {canAccess('starredRegister', role) && (
          <NavLink to="/admin/starred-register" className={navLinkClass}>
            Starred Register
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
