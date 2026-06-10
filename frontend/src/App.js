import "./styles/globals.css";
import "./styles/theme.css";

import React, { Suspense, lazy } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import AdminDashboard from "./components/AdminDashboard";

const Welcome        = lazy(() => import("./pages/Welcome"));
const Auth           = lazy(() => import("./pages/Auth"));
const Dashboard      = lazy(() => import("./pages/Dashboard"));
const Farms          = lazy(() => import("./pages/Farms"));
const CreateFarm     = lazy(() => import("./pages/CreateFarm"));
const IrrigationDetail = lazy(() => import("./pages/IrrigationDetail"));
const DiseaseDetail  = lazy(() => import("./pages/DiseaseDetail"));
const AdminLogin     = lazy(() => import("./pages/AdminLogin"));

// ── Route guards ──────────────────────────────────────────────────────────────

/** Redirects unauthenticated visitors to /auth. */
function PrivateRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div style={loadingStyle}>Loading…</div>;
  return isAuthenticated ? children : <Navigate to="/auth" replace />;
}

/**
 * Admin-only guard.
 * - Unauthenticated  → /admin/login
 * - Authenticated but role !== 'admin' → /admin/login (403 path)
 * - Admin  → render children
 */
function AdminRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div style={loadingStyle}>Loading…</div>;
  if (!user || user.role !== "admin") return <Navigate to="/admin/login" replace />;
  return children;
}

// ── App shell ─────────────────────────────────────────────────────────────────

function AppContent() {
  const { loading } = useAuth();
  if (loading) return <div style={loadingStyle}>Loading…</div>;

  return (
    <Router>
      <Routes>
        {/* Public routes */}
        <Route path="/"     element={<Welcome />} />
        <Route path="/auth" element={<Auth />} />

        {/* Admin auth */}
        <Route path="/admin/login" element={<AdminLogin />} />

        {/* Admin dashboard — admin role required */}
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminDashboard />
            </AdminRoute>
          }
        />

        {/* Farmer protected routes */}
        <Route
          path="/dashboard"
          element={<PrivateRoute><Dashboard /></PrivateRoute>}
        />
        <Route
          path="/farms"
          element={<PrivateRoute><Farms /></PrivateRoute>}
        />
        <Route
          path="/farms/new"
          element={<PrivateRoute><CreateFarm /></PrivateRoute>}
        />
        <Route
          path="/farms/:farmId"
          element={<PrivateRoute><Farms /></PrivateRoute>}
        />
        <Route
          path="/farms/:farmId/irrigation"
          element={<PrivateRoute><IrrigationDetail /></PrivateRoute>}
        />
        <Route
          path="/farms/:farmId/disease"
          element={<PrivateRoute><DiseaseDetail /></PrivateRoute>}
        />

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}

export default function App() {
  return (
    <Suspense fallback={<div style={loadingStyle}>Loading…</div>}>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </Suspense>
  );
}

const loadingStyle = {
  minHeight: "100vh",
  display: "grid",
  placeItems: "center",
  fontSize: 18,
  color: "var(--muted)",
};
