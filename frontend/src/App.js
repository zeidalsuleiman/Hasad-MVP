import "./styles/globals.css";
import "./styles/theme.css";

import React, { Suspense, lazy } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import AdminDashboard from './components/AdminDashboard'; 

const Welcome = lazy(() => import("./pages/Welcome"));
const Auth = lazy(() => import("./pages/Auth"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Farms = lazy(() => import("./pages/Farms"));
const CreateFarm = lazy(() => import("./pages/CreateFarm"));
const IrrigationDetail = lazy(() => import("./pages/IrrigationDetail"));
const DiseaseDetail = lazy(() => import("./pages/DiseaseDetail"));

function AppContent() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <div style={loadingStyle}>Loading...</div>;
  }

  return (
    <Router>
      <Routes>
        {/* Public landing page — redirects to /dashboard if already logged in */}
        <Route path="/" element={<Welcome />} />
        <Route path="/auth" element={<Auth />} />

        {/* Protected routes */}
        <Route
          path="/dashboard"
          element={isAuthenticated ? <Dashboard /> : <Navigate to="/auth" replace />}
        />
        <Route
          path="/farms"
          element={isAuthenticated ? <Farms /> : <Navigate to="/auth" replace />}
        />
        <Route
          path="/farms/new"
          element={isAuthenticated ? <CreateFarm /> : <Navigate to="/auth" replace />}
        />
        <Route
          path="/farms/:farmId"
          element={isAuthenticated ? <Farms /> : <Navigate to="/auth" replace />}
        />
        <Route
          path="/farms/:farmId/irrigation"
          element={isAuthenticated ? <IrrigationDetail /> : <Navigate to="/auth" replace />}
        />
        <Route
          path="/farms/:farmId/disease"
          element={isAuthenticated ? <DiseaseDetail /> : <Navigate to="/auth" replace />}
        />

        <Route path="/admin" element={isAuthenticated ? <AdminDashboard /> : <Navigate to="/auth" replace />} />
      </Routes>
    </Router>
  );
}

export default function App() {
  return (
    <Suspense fallback={<div style={loadingStyle}>Loading...</div>}>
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
