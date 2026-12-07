import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { AccessControlProvider } from './context/AccessControlContext';
import ProtectedRoute from './components/ProtectedRoute';
import Nav from './components/Nav';
import Catalog from './pages/Catalog';
import AdminUsers from './pages/AdminUsers';
import ViewLogs from './pages/ViewLogs';
import Analytics from './pages/Analytics';
import AccessControl from './pages/AccessControl';
import ProductImages from './pages/ProductImages';
import './App.css';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AccessControlProvider>
          <Nav />
          <Routes>
            {/* Catalog handles its own Google sign-in + profile completion,
                so it isn't wrapped in ProtectedRoute. */}
            <Route path="/" element={<Catalog />} />
            <Route
              path="/admin/users"
              element={
                <ProtectedRoute facet="users">
                  <AdminUsers />
                </ProtectedRoute>
              }
            />
            <Route
              path="/view-logs"
              element={
                <ProtectedRoute facet="viewLogs">
                  <ViewLogs />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics"
              element={
                <ProtectedRoute facet="analytics">
                  <Analytics />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/access-control"
              element={
                <ProtectedRoute facet="accessControl">
                  <AccessControl />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/product-images"
              element={
                <ProtectedRoute facet="productImages">
                  <ProductImages />
                </ProtectedRoute>
              }
            />
          </Routes>
        </AccessControlProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
