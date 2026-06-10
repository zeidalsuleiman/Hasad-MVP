import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../contexts/AuthContext";

export default function AdminLogin() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPass, setShowPass] = useState(false);

  useEffect(() => {
    const user = api.getUser();
    if (user?.role === "admin") {
      // Already have a valid admin session — go straight to dashboard
      navigate("/admin", { replace: true });
    } else if (user && user.role !== "admin") {
      // Non-admin token found (e.g. farmer who navigated here directly)
      // Wipe it so the login form starts completely clean
      api.logout();
      try { sessionStorage.clear(); } catch { /* ignore */ }
    }
  }, [navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const data = await login(email.trim(), password);

      const user = data.user || api.getUser();
      if (!user) {
        throw new Error("Could not retrieve user profile after login.");
      }

      // Role gate — only admins may enter the dashboard
      if (user.role !== "admin") {
        // Clear any tokens that were stored by api.login()
        api.logout();
        setError("Access denied. This portal is restricted to system administrators.");
        setLoading(false);
        return;
      }

      navigate("/admin", { replace: true });
    } catch (err) {
      // Don't overwrite our custom role-denial message
      if (!error) setError(err.message || "Login failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={S.page}>
      {/* Subtle grid backdrop */}
      <div style={S.backdrop} aria-hidden="true" />

      <div style={S.card}>
        {/* Header */}
        <div style={S.header}>
          <div style={S.logoWrap}>
            <span style={S.logoH}>H</span>
          </div>
          <h1 style={S.title}>Administration Portal</h1>
          <p style={S.subtitle}>HASAD Smart Farming — Secure Admin Access</p>
        </div>

        {/* Error message */}
        {error && (
          <div style={S.errorBox} role="alert">
            <span style={S.errorIcon}>⚠</span>
            {error}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} noValidate style={S.form}>
          <div style={S.fieldGroup}>
            <label htmlFor="adm-email" style={S.label}>Email Address</label>
            <input
              id="adm-email"
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(""); }}
              placeholder="admin@hasad.io"
              autoComplete="username"
              required
              disabled={loading}
              style={S.input}
            />
          </div>

          <div style={S.fieldGroup}>
            <label htmlFor="adm-pass" style={S.label}>Password</label>
            <div style={S.passWrap}>
              <input
                id="adm-pass"
                type={showPass ? "text" : "password"}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(""); }}
                placeholder="••••••••••"
                autoComplete="current-password"
                required
                disabled={loading}
                style={{ ...S.input, paddingRight: 44, marginBottom: 0 }}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                style={S.eyeBtn}
                aria-label={showPass ? "Hide password" : "Show password"}
                tabIndex={-1}
              >
                {showPass ? "🙈" : "👁"}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !email || !password}
            style={{
              ...S.submitBtn,
              opacity: loading || !email || !password ? 0.55 : 1,
              cursor: loading || !email || !password ? "not-allowed" : "pointer",
            }}
          >
            {loading ? (
              <span style={S.spinnerRow}>
                <span style={S.spinner} />
                Verifying credentials…
              </span>
            ) : (
              "Sign In to Dashboard"
            )}
          </button>
        </form>

        {/* Footer */}
        <p style={S.footerText}>
          Not an administrator?{" "}
          <a href="/auth" style={S.footerLink}>Return to farmer login →</a>
        </p>
      </div>

      {/* Security notice */}
      <p style={S.securityNote}>
        🔒 All sessions are JWT-secured and role-validated server-side.
      </p>
    </div>
  );
}

const S = {
  page: {
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    background: "#F0F9FF",
    fontFamily: "'Inter', system-ui, sans-serif",
    padding: "24px 16px",
    position: "relative",
  },

  backdrop: {
    position: "fixed",
    inset: 0,
    backgroundImage:
      "radial-gradient(circle at 20% 20%, rgba(15,118,110,0.08) 0%, transparent 60%)," +
      "radial-gradient(circle at 80% 80%, rgba(14,165,233,0.07) 0%, transparent 60%)",
    pointerEvents: "none",
    zIndex: 0,
  },

  card: {
    position: "relative",
    zIndex: 1,
    background: "#ffffff",
    borderRadius: 20,
    border: "1px solid #E2E8F0",
    boxShadow: "0 20px 60px rgba(15,23,42,0.10), 0 4px 16px rgba(15,23,42,0.06)",
    padding: "40px 44px",
    width: "100%",
    maxWidth: 420,
  },

  header: { textAlign: "center", marginBottom: 28 },
  logoWrap: {
    width: 56,
    height: 56,
    borderRadius: 16,
    background: "linear-gradient(135deg, #0F766E 0%, #0EA5E9 100%)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    margin: "0 auto 16px",
    boxShadow: "0 8px 24px rgba(15,118,110,0.30)",
  },
  logoH: {
    color: "#fff",
    fontSize: 26,
    fontWeight: 900,
    letterSpacing: "-1px",
  },
  title: {
    margin: "0 0 6px",
    fontSize: 22,
    fontWeight: 800,
    color: "#0F172A",
    letterSpacing: "-0.4px",
  },
  subtitle: {
    margin: 0,
    fontSize: 13,
    color: "#94A3B8",
  },

  errorBox: {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    background: "#FEF2F2",
    border: "1px solid #FECACA",
    color: "#B91C1C",
    padding: "12px 16px",
    borderRadius: 10,
    fontSize: 13,
    lineHeight: 1.5,
    marginBottom: 20,
  },
  errorIcon: { fontSize: 14, marginTop: 1, flexShrink: 0 },

  form: { display: "flex", flexDirection: "column", gap: 18 },
  fieldGroup: { display: "flex", flexDirection: "column", gap: 6 },
  label: { fontSize: 12, fontWeight: 700, color: "#374151", letterSpacing: "0.02em" },
  input: {
    width: "100%",
    padding: "11px 14px",
    borderRadius: 10,
    border: "1.5px solid #E2E8F0",
    fontSize: 14,
    color: "#0F172A",
    outline: "none",
    background: "#FAFAFA",
    boxSizing: "border-box",
    transition: "border-color 0.15s, box-shadow 0.15s",
  },
  passWrap: { position: "relative" },
  eyeBtn: {
    position: "absolute",
    right: 12,
    top: "50%",
    transform: "translateY(-50%)",
    background: "none",
    border: "none",
    cursor: "pointer",
    fontSize: 15,
    padding: 0,
    lineHeight: 1,
  },

  submitBtn: {
    width: "100%",
    padding: "13px",
    borderRadius: 12,
    border: "none",
    background: "linear-gradient(135deg, #0F766E 0%, #0EA5E9 100%)",
    color: "#ffffff",
    fontSize: 14,
    fontWeight: 800,
    letterSpacing: "0.02em",
    boxShadow: "0 4px 14px rgba(15,118,110,0.35)",
    transition: "opacity 0.15s, transform 0.1s",
    marginTop: 4,
  },
  spinnerRow: { display: "flex", alignItems: "center", justifyContent: "center", gap: 8 },
  spinner: {
    width: 15,
    height: 15,
    borderRadius: "50%",
    border: "2.5px solid rgba(255,255,255,0.4)",
    borderTopColor: "#fff",
    animation: "spin 0.7s linear infinite",
    display: "inline-block",
  },

  footerText: {
    marginTop: 24,
    textAlign: "center",
    fontSize: 13,
    color: "#94A3B8",
  },
  footerLink: { color: "#0F766E", fontWeight: 600, textDecoration: "none" },

  securityNote: {
    position: "relative",
    zIndex: 1,
    marginTop: 20,
    fontSize: 11,
    color: "#94A3B8",
    textAlign: "center",
  },
};
