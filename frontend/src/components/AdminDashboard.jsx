import React, { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import LiveWaterTrackingGrid from "./LiveWaterTrackingGrid";
import IrrigationCountdownModal from "./IrrigationCountdownModal";

const BASE =
  (process.env.REACT_APP_API_BASE || `${window.location.protocol}//${window.location.hostname}:8000`).replace(/\/$/, "");

const TABS = ["users", "farms", "crops", "weather_logs", "recommendations", "chat_logs"];
const TAB_LABELS = {
  users: "Users",
  farms: "Farms",
  crops: "Crops",
  weather_logs: "Weather Logs",
  recommendations: "Recommendations",
  chat_logs: "Chat Logs",
};

const EMPTY_DATA = {
  users: [], farms: [], crops: [],
  weather_logs: [], recommendations: [], chat_logs: [],
};
const EMPTY_ANALYTICS = { overview: {}, irrigation: {}, disease: {}, assistant: {} };

// ── Utility ──────────────────────────────────────────────────────────────────
function authHeaders() {
  const token = localStorage.getItem("hasad_token") ?? "";
  return { Authorization: `Bearer ${token}` };
}

// ── Full session teardown ─────────────────────────────────────────────────────
function clearAllAuthStorage() {
  ["hasad_token", "hasad_user", "hasad_active_farm", "token", "user"].forEach((k) =>
    localStorage.removeItem(k)
  );
  try { sessionStorage.clear(); } catch { /* cross-origin sandboxes */ }
}

export default function AdminDashboard() {
  const navigate = useNavigate();

  const [masterData, setMasterData]     = useState(EMPTY_DATA);
  const [analytics, setAnalytics]       = useState(EMPTY_ANALYTICS);
  // telemetryIndex: { [farm_id]: { endTimeMs, totalDurationSeconds, flow_rate_lpm } }
  const [telemetryIndex, setTelemetryIndex] = useState({});
  const [modalState, setModalState] = useState({ isOpen: false, farmName: "", secondsLeft: 0 });
  const [nowMs, setNowMs]               = useState(Date.now());
  const [activeSubTab, setActiveSubTab] = useState("users");
  const [loadingData, setLoadingData]   = useState(true);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);
  const [deleteError, setDeleteError]   = useState("");
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const reconnectTimerRef = useRef(null);

  // ── Data fetchers ────────────────────────────────────────────────────────────
  const fetchMasterData = useCallback(async () => {
    setLoadingData(true);
    setDeleteError("");
    try {
      const res = await fetch(`${BASE}/admin/master-data`, { headers: authHeaders() });
      if (res.status === 401 || res.status === 403) { navigate("/admin/login", { replace: true }); return; }
      if (res.ok) setMasterData(await res.json());
    } catch (err) {
      console.error("Admin data fetch failed:", err);
    } finally {
      setLoadingData(false);
    }
  }, [navigate]);

  const fetchAnalytics = useCallback(async () => {
    setLoadingAnalytics(true);
    try {
      const res = await fetch(`${BASE}/admin/analytics`, { headers: authHeaders() });
      if (res.status === 401 || res.status === 403) { navigate("/admin/login", { replace: true }); return; }
      if (res.ok) {
        setAnalytics(await res.json());
        setLastRefreshed(new Date());
      }
    } catch (err) {
      console.error("Analytics fetch failed:", err);
    } finally {
      setLoadingAnalytics(false);
    }
  }, [navigate]);

  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch(`${BASE}/admin/irrigation/telemetry`, { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      const snap = Date.now();
      const idx = {};
      data.forEach((item) => {
        idx[item.farm_id] = {
          // null when the timer is unavailable (server restart / legacy cycle)
          endTimeMs:            item.time_left_seconds != null
            ? snap + item.time_left_seconds * 1000
            : null,
          totalDurationSeconds: item.total_duration_seconds,
          flow_rate_lpm:        item.flow_rate_lpm ?? 50,
          timerAvailable:       item.timer_available ?? true,
        };
      });
      setTelemetryIndex(idx);
    } catch { /* silent */ }
  }, []);

  // ── 10-second telemetry poll ─────────────────────────────────────────────────
  useEffect(() => {
    fetchTelemetry();
    const id = setInterval(fetchTelemetry, 10_000);
    return () => clearInterval(id);
  }, [fetchTelemetry]);

  // ── 1-second nowMs tick — drives all countdown cells ─────────────────────────
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([fetchMasterData(), fetchAnalytics(), fetchTelemetry()]);
  }, [fetchMasterData, fetchAnalytics, fetchTelemetry]);

  // ── Logout — tears down all auth state before navigating ─────────────────────
  const handleLogout = useCallback(() => {
    // 1. Kill any pending reconnect timer (WebSocket was removed but keep as guard)
    clearTimeout(reconnectTimerRef.current);

    // 2. Purge every auth key from both storages
    clearAllAuthStorage();

    // 3. Reset component state so nothing refires on unmount cleanup
    setMasterData(EMPTY_DATA);
    setAnalytics(EMPTY_ANALYTICS);
    setDeleteError("");

    // 4. Hard-navigate with replace so the back button doesn't return to dashboard
    navigate("/admin/login", { replace: true });
  }, [navigate]);

  // ── User deletion — optimistic state update ─────────────────────────────────
  const handleDeleteUser = useCallback(async (userId, username) => {
    if (!window.confirm(`Permanently delete "${username}" and all their data?\nThis cannot be undone.`)) return;
    setDeleteError("");
    try {
      const res = await fetch(`${BASE}/admin/users/${userId}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (res.ok) {
        setMasterData((prev) => ({
          ...prev,
          users: prev.users.filter((u) => u.id !== userId),
        }));
        // Refresh analytics so user count decrements
        fetchAnalytics();
      } else {
        const body = await res.json().catch(() => ({}));
        setDeleteError(body.detail || "Deletion failed — check server logs.");
      }
    } catch {
      setDeleteError("Network error: could not reach the administration endpoint.");
    }
  }, [fetchAnalytics]);

  useEffect(() => { handleRefreshAll(); }, [handleRefreshAll]);

  // ── Render ───────────────────────────────────────────────────────────────────
  const ov  = analytics.overview   || {};
  const irr = analytics.irrigation  || {};
  const dis = analytics.disease     || {};
  const ast = analytics.assistant   || {};

  return (
    <div style={S.page}>

      {/* ── Sticky Top Bar ── */}
      <div style={S.topBar}>
        <div style={S.topLeft}>
          <div style={S.logoMark}>H</div>
          <div>
            <h1 style={S.title}>HASAD Management Center</h1>
            <p style={S.subtitle}>
              System Administration Dashboard
              {lastRefreshed && (
                <span style={{ color: "#CBD5E1", marginLeft: 8 }}>
                  · Last synced {lastRefreshed.toLocaleTimeString()}
                </span>
              )}
            </p>
          </div>
        </div>
        <div style={S.topRight}>
          <button onClick={handleRefreshAll} style={S.ghostBtn} disabled={loadingData && loadingAnalytics}>
            ⟳ Refresh
          </button>
          <button onClick={handleLogout} style={S.logoutBtn}>Sign Out</button>
        </div>
      </div>

      <div style={S.body}>

        {/* ══════════════════════════════════════════════════════
            SECTION 1 — PLATFORM OVERVIEW (4 KPI cards)
        ══════════════════════════════════════════════════════ */}
        <div>
          <SectionHeading>Platform Overview</SectionHeading>
          <div style={S.kpiGrid}>
            <KpiCard
              loading={loadingAnalytics}
              accent="#0EA5E9"
              icon={<UserIcon />}
              label="Registered Users"
              value={ov.total_users}
              sub={`${ov.admin_count ?? "—"} admin · ${ov.verified_users ?? "—"} verified`}
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#10B981"
              icon={<FarmIcon />}
              label="Active Farms"
              value={ov.total_farms}
              sub={`${ov.active_irrigations ?? "—"} currently irrigating`}
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#8B5CF6"
              icon={<BotIcon />}
              label="AI Chat Sessions"
              value={ov.total_ai_sessions}
              sub={`${ast.user_prompts ?? "—"} farmer prompts sent`}
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#F59E0B"
              icon={<AlertIcon />}
              label="High-Risk Alerts"
              value={dis.high_risk_count}
              sub="Disease ML detections"
              alert={dis.high_risk_count > 0}
            />
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════
            SECTION 2 — AI/ML ENGINE ANALYTICS (4 KPI cards)
        ══════════════════════════════════════════════════════ */}
        <div>
          <SectionHeading>AI / ML Engine Analytics</SectionHeading>
          <div style={S.kpiGrid}>
            <KpiCard
              loading={loadingAnalytics}
              accent="#0F766E"
              icon={<DropIcon />}
              label="Irrigation Runs"
              value={irr.total_recommendations}
              sub={
                irr.avg_et0 != null
                  ? `Avg ET₀ ${irr.avg_et0} mm/day (FAO-56 PM)`
                  : "No runs recorded yet"
              }
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#0EA5E9"
              icon={<WaterIcon />}
              label="Avg Net Irrigation"
              value={irr.avg_net_irrigation_mm != null ? `${irr.avg_net_irrigation_mm} mm` : "—"}
              sub={
                irr.total_water_applied_mm != null
                  ? `${irr.total_water_applied_mm} mm total applied`
                  : "Cumulative water applied"
              }
              numeric={false}
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#EF4444"
              icon={<ShieldIcon />}
              label="Disease Assessments"
              value={dis.total_assessments}
              sub={
                dis.avg_risk_score != null
                  ? `Avg risk score ${dis.avg_risk_score}/100 · ${dis.medium_risk_count ?? 0} medium`
                  : "ML Random Forest model"
              }
            />
            <KpiCard
              loading={loadingAnalytics}
              accent="#6366F1"
              icon={<ChatIcon />}
              label="AI Responses"
              value={ast.ai_responses}
              sub={`${ast.total_messages ?? "—"} total messages exchanged`}
            />
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════
            SECTION 3 — LIVE IRRIGATION TELEMETRY (self-hiding)
        ══════════════════════════════════════════════════════ */}
        <LiveWaterTrackingGrid />

        {/* ══════════════════════════════════════════════════════
            SECTION 4 — FLEET RELATIONAL MATRIX (full width)
        ══════════════════════════════════════════════════════ */}
        <div style={S.matrixCard}>
          <div style={S.matrixHeader}>
            <h2 style={S.matrixTitle}>System Fleet Relational Matrix</h2>
            <span style={S.recordCount}>
              {masterData[activeSubTab]?.length ?? 0} records
            </span>
          </div>

          {deleteError && <div style={S.errorBanner}>{deleteError}</div>}

          {/* Tab row */}
          <div style={S.tabRow}>
            {TABS.map((tab) => {
              const active = activeSubTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveSubTab(tab)}
                  style={{
                    ...S.tabBtn,
                    background:   active ? "#0F766E" : "transparent",
                    color:        active ? "#fff"    : "#64748B",
                    borderBottom: active ? "2px solid #0F766E" : "2px solid transparent",
                  }}
                >
                  {TAB_LABELS[tab]}
                  <span style={{
                    ...S.tabCount,
                    background: active ? "rgba(255,255,255,0.2)" : "#F1F5F9",
                    color:      active ? "#fff" : "#64748B",
                  }}>
                    {masterData[tab]?.length ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Table content */}
          {loadingData ? (
            <div style={S.loadingRow}>
              <span style={S.loadingDot} />
              Querying PostgreSQL…
            </div>
          ) : (
            <div style={S.tableWrapper}>

              {/* ── USERS ── */}
              {activeSubTab === "users" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>User ID</Th>
                      <Th>Full Name</Th>
                      <Th>Email Address</Th>
                      <Th>Role</Th>
                      <Th right>Remove</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.users.length === 0 && <EmptyRow cols={5} label="No users found." />}
                    {masterData.users.map((u) => (
                      <tr key={u.id} style={S.tr}>
                        <Td mono dim>{u.id}</Td>
                        <Td bold>{u.username}</Td>
                        <Td>{u.email}</Td>
                        <Td>
                          <span style={{
                            ...S.rolePill,
                            background: u.role === "admin" ? "#FEF3C7" : "#ECFDF5",
                            color:      u.role === "admin" ? "#92400E" : "#065F46",
                          }}>
                            {u.role.toUpperCase()}
                          </span>
                        </Td>
                        <td style={{ ...S.td, textAlign: "right", paddingRight: 20 }}>
                          <DeleteButton onClick={() => handleDeleteUser(u.id, u.username)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/* ── FARMS ── */}
              {activeSubTab === "farms" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>Farm ID</Th>
                      <Th>Farm Name</Th>
                      <Th>Username</Th>
                      <Th>Valve State</Th>
                      <Th>Time Remaining</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.farms.length === 0 && <EmptyRow cols={5} label="No farms registered." />}
                    {masterData.farms.map((f) => {
                      const tele     = telemetryIndex[f.id];
                      const hasTimer = tele?.timerAvailable && tele?.endTimeMs != null;
                      const timeLeft = hasTimer
                        ? Math.max(0, Math.floor((tele.endTimeMs - nowMs) / 1000))
                        : null;
                      const mm         = timeLeft != null ? String(Math.floor(timeLeft / 60)).padStart(2, "0") : null;
                      const ss         = timeLeft != null ? String(timeLeft % 60).padStart(2, "0") : null;
                      const almostDone = timeLeft != null && timeLeft > 0 && timeLeft <= 60;

                      // Seed for RowCountdownTimer: V(L) = net_mm × area × 1000, T(s) = V / (50 L/min × 1/60)
                      const estSeconds =
                        f.is_irrigating && !hasTimer && f.latest_net_mm && f.area_dunum
                          ? Math.round((f.latest_net_mm * f.area_dunum * 1000) / 50) * 60
                          : null;

                      return (
                        <tr key={f.id} style={S.tr}>
                          <Td mono dim>{f.id}</Td>
                          <Td bold teal>{f.name}</Td>
                          <Td>{f.owner_username}</Td>
                          <Td>
                            <span style={{
                              ...S.valvePill,
                              background: f.is_irrigating ? "#D1FAE5" : "#F1F5F9",
                              color:      f.is_irrigating ? "#065F46" : "#475569",
                            }}>
                              {f.is_irrigating ? "💧 IRRIGATING" : "💤 IDLE"}
                            </span>
                          </Td>

                          {/* ── Time Remaining ── */}
                          <td style={S.td}>
                            {hasTimer && timeLeft > 0 ? (
                              // Server-tracked live countdown — driven by parent 1-second tick
                              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                                <span style={{
                                  display: "inline-flex", alignItems: "center", gap: 5,
                                  fontFamily: "ui-monospace, SFMono-Regular, monospace",
                                  fontSize: 13, fontWeight: 700,
                                  color:      almostDone ? "#D97706" : "#0F766E",
                                  background: almostDone ? "#FEF3C7" : "#F0FDF4",
                                  border: `1px solid ${almostDone ? "#FDE68A" : "#BBF7D0"}`,
                                  borderRadius: 6, padding: "3px 9px",
                                }}>
                                  {almostDone && "⚠ "}{mm}:{ss}
                                </span>
                                <button
                                  onClick={() => setModalState({ isOpen: true, farmName: f.name, secondsLeft: timeLeft })}
                                  style={{
                                    padding: "3px 9px", borderRadius: 6, border: "none",
                                    background: "#EFF6FF", color: "#2563EB",
                                    fontSize: 11, fontWeight: 700, cursor: "pointer",
                                    letterSpacing: "0.02em", whiteSpace: "nowrap",
                                    transition: "background 0.12s",
                                  }}
                                  onMouseEnter={(e) => e.currentTarget.style.background = "#DBEAFE"}
                                  onMouseLeave={(e) => e.currentTarget.style.background = "#EFF6FF"}
                                >
                                  View Live
                                </button>
                              </div>
                            ) : f.is_irrigating ? (
                              // Self-contained countdown per row — seeded by crop equation or 15-min default
                              <RowCountdownTimer farmId={f.id} initialSecondsLeft={estSeconds ?? 900} />
                            ) : (
                              <span style={{ color: "#CBD5E1", fontSize: 13 }}>—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {/* ── CROPS ── */}
              {activeSubTab === "crops" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>Crop ID</Th>
                      <Th>Farm Name</Th>
                      <Th>Crop Type</Th>
                      <Th>Planted On</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.crops.length === 0 && <EmptyRow cols={4} label="No crop records found." />}
                    {masterData.crops.map((c) => (
                      <tr key={c.id} style={S.tr}>
                        <Td mono dim>{c.id}</Td>
                        <Td bold>{c.farm_name}</Td>
                        <Td>{c.crop_type}</Td>
                        <Td dim>{c.planting_date}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/* ── WEATHER LOGS ── */}
              {activeSubTab === "weather_logs" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>Log ID</Th>
                      <Th>Temperature</Th>
                      <Th>Relative Humidity</Th>
                      <Th>Observed At</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.weather_logs.length === 0 && <EmptyRow cols={4} label="No weather logs found." />}
                    {masterData.weather_logs.map((w) => (
                      <tr key={w.id} style={S.tr}>
                        <Td mono dim>{w.id}</Td>
                        <Td>{w.temperature !== "—" ? `${w.temperature} °C` : "—"}</Td>
                        <Td>{w.humidity !== "—" ? `${w.humidity}%` : "—"}</Td>
                        <Td dim>{w.created_at}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/* ── RECOMMENDATIONS ── */}
              {activeSubTab === "recommendations" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>ID</Th>
                      <Th>Farm ID</Th>
                      <Th>Recommendation</Th>
                      <Th>Generated At</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.recommendations.length === 0 && <EmptyRow cols={4} label="No recommendations generated yet." />}
                    {masterData.recommendations.map((r) => (
                      <tr key={r.id} style={S.tr}>
                        <Td mono dim>{r.id}</Td>
                        <Td mono dim>{r.farm_id}</Td>
                        <Td italic>{r.text}</Td>
                        <Td dim>{r.created_at}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/* ── CHAT LOGS ── */}
              {activeSubTab === "chat_logs" && (
                <table style={S.table}>
                  <thead>
                    <tr>
                      <Th>Message ID</Th>
                      <Th>User ID</Th>
                      <Th>Role</Th>
                      <Th>Content</Th>
                      <Th>Sent At</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {masterData.chat_logs.length === 0 && <EmptyRow cols={5} label="No chat messages found." />}
                    {masterData.chat_logs.map((c) => (
                      <tr key={c.id} style={S.tr}>
                        <Td mono dim>{c.id}</Td>
                        <Td mono dim>{c.user_id}</Td>
                        <Td>
                          <span style={{
                            ...S.rolePill,
                            background: c.role === "assistant" ? "#EFF6FF" : "#F0FDF4",
                            color:      c.role === "assistant" ? "#1D4ED8" : "#15803D",
                          }}>
                            {c.role}
                          </span>
                        </Td>
                        <td style={{ ...S.td, maxWidth: 340, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {c.message !== "—" ? c.message : c.response}
                        </td>
                        <Td dim>{c.created_at}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

            </div>
          )}
        </div>

      </div>

      {/* ── Irrigation countdown modal ── */}
      <IrrigationCountdownModal
        isOpen={modalState.isOpen}
        farmName={modalState.farmName}
        initialSecondsLeft={modalState.secondsLeft}
        onClose={() => setModalState((s) => ({ ...s, isOpen: false }))}
      />
    </div>
  );
}

// ── KPI card ───────────────────────────────────────────────────────────────────

function KpiCard({ accent, icon, label, value, sub, loading, alert, numeric = true }) {
  const displayValue = loading
    ? "—"
    : value == null || value === undefined
    ? "—"
    : numeric
    ? Number(value).toLocaleString()
    : value;

  return (
    <div style={{
      ...S.kpiCard,
      borderTop: `3px solid ${accent}`,
      boxShadow: alert ? `0 0 0 2px ${accent}30, 0 2px 8px rgba(0,0,0,0.06)` : S.kpiCard.boxShadow,
    }}>
      <div style={S.kpiTop}>
        <span style={{ ...S.kpiIcon, color: accent, background: `${accent}15` }}>
          {icon}
        </span>
        {alert && (
          <span style={{ ...S.alertDot, background: accent }}>!</span>
        )}
      </div>
      <div style={{ ...S.kpiValue, color: loading ? "#CBD5E1" : "#0F172A" }}>
        {displayValue}
      </div>
      <div style={S.kpiLabel}>{label}</div>
      {sub && <div style={S.kpiSub}>{sub}</div>}
    </div>
  );
}

function SectionHeading({ children }) {
  return (
    <p style={{
      margin: "0 0 14px 0",
      fontSize: 11,
      fontWeight: 700,
      color: "#94A3B8",
      letterSpacing: "0.1em",
      textTransform: "uppercase",
    }}>
      {children}
    </p>
  );
}

// ── Inline SVG icons (zero external deps) ─────────────────────────────────────

const SvgWrap = ({ children, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const UserIcon  = () => <SvgWrap><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></SvgWrap>;
const FarmIcon  = () => <SvgWrap><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></SvgWrap>;
const BotIcon   = () => <SvgWrap><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" y1="15" x2="8" y2="15"/><line x1="16" y1="15" x2="16" y2="15"/></SvgWrap>;
const AlertIcon = () => <SvgWrap><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></SvgWrap>;
const DropIcon  = () => <SvgWrap><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></SvgWrap>;
const WaterIcon = () => <SvgWrap><path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.09 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/></SvgWrap>;
const ShieldIcon= () => <SvgWrap><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></SvgWrap>;
const ChatIcon  = () => <SvgWrap><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></SvgWrap>;

// ── Table helpers ─────────────────────────────────────────────────────────────

function Th({ children, right }) {
  return (
    <th style={{ ...S.th, textAlign: right ? "right" : "left", paddingRight: right ? 20 : undefined }}>
      {children}
    </th>
  );
}

function Td({ children, mono, dim, bold, teal, italic }) {
  return (
    <td style={{
      ...S.td,
      fontFamily:  mono   ? "monospace" : "inherit",
      fontSize:    mono   ? 11 : 13,
      color:       dim    ? "#94A3B8" : teal ? "#0F766E" : "#1E293B",
      fontWeight:  bold   ? 700 : 400,
      fontStyle:   italic ? "italic" : "normal",
    }}>
      {children}
    </td>
  );
}

function DeleteButton({ onClick }) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title="Delete user and all linked data"
      style={{
        background:  hovered ? "#FEE2E2" : "transparent",
        border:      "none",
        color:       hovered ? "#DC2626" : "#CBD5E1",
        width: 28, height: 28,
        borderRadius: 6,
        cursor: "pointer",
        fontSize: 14, fontWeight: "bold",
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        transition: "all 0.15s",
      }}
    >
      ✕
    </button>
  );
}

// ── Persistent per-row countdown — survives parent re-renders and page refreshes
// localStorage key: hasad_end_time_<farmId> → absolute epoch ms of end time
function RowCountdownTimer({ farmId, initialSecondsLeft = 900 }) {
  const timerRef    = useRef(null);
  const isUnloadRef = useRef(false);
  // Captured once at mount — used inside the interval so no reactive dep is needed
  const farmIdRef   = useRef(farmId);

  // Runs EXACTLY ONCE on mount — parent re-renders never re-execute this
  const [secondsLeft, setSecondsLeft] = useState(() => {
    const savedEnd = localStorage.getItem(`hasad_end_time_${farmId}`);
    const now      = Date.now();
    if (savedEnd) {
      const remaining = Math.max(0, Math.floor((parseInt(savedEnd, 10) - now) / 1000));
      if (remaining > 0) return remaining;
    }
    const newEnd = now + initialSecondsLeft * 1000;
    localStorage.setItem(`hasad_end_time_${farmId}`, newEnd.toString());
    return initialSecondsLeft;
  });

  const [completed, setCompleted] = useState(false);

  // Mark page unload so unmount cleanup doesn't wipe localStorage on refresh
  useEffect(() => {
    const markUnload = () => { isUnloadRef.current = true; };
    window.addEventListener("beforeunload", markUnload);
    return () => window.removeEventListener("beforeunload", markUnload);
  }, []);

  // On unmount due to manual stop (is_irrigating → false): purge key so next
  // irrigation cycle always starts fresh. Skipped on page refresh/navigation.
  useEffect(() => {
    return () => {
      if (!isUnloadRef.current) {
        localStorage.removeItem(`hasad_end_time_${farmId}`);
      }
    };
  }, [farmId]);

  // Mount-only interval.
  // Only refs (farmIdRef, timerRef) and stable setters (setSecondsLeft, setCompleted)
  // are referenced inside — ESLint exhaustive-deps is fully satisfied, no disable needed.
  useEffect(() => {
    timerRef.current = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current);
          localStorage.removeItem(`hasad_end_time_${farmIdRef.current}`);
          setCompleted(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, []); 

  if (completed) {
    return (
      <span style={{
        display: "inline-flex", alignItems: "center", gap: 5,
        fontFamily: "ui-monospace, SFMono-Regular, monospace",
        fontSize: 12, fontWeight: 700, letterSpacing: "0.04em",
        color: "#059669", background: "#ECFDF5",
        border: "1px solid #A7F3D0", borderRadius: 6, padding: "3px 10px",
      }}>
        ✓ Completed
      </span>
    );
  }

  const mm         = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss         = String(secondsLeft % 60).padStart(2, "0");
  const almostDone = secondsLeft > 0 && secondsLeft <= 60;

  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      fontSize: 13, fontWeight: 700, letterSpacing: "0.08em",
      color:      almostDone ? "#D97706" : "#2563EB",
      background: almostDone ? "#FEF3C7" : "#EFF6FF",
      border:     `1px solid ${almostDone ? "#FDE68A" : "rgba(191,219,254,0.7)"}`,
      borderRadius: 6, padding: "3px 10px",
    }}>
      {almostDone && "⚠ "}{mm}:{ss}
    </span>
  );
}

function EmptyRow({ cols, label }) {
  return (
    <tr>
      <td colSpan={cols} style={{ ...S.td, color: "#94A3B8", fontStyle: "italic", textAlign: "center", padding: "32px 0" }}>
        {label}
      </td>
    </tr>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const S = {
  page: {
    minHeight: "100vh",
    background: "#F8FAFC",
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
  },

  // Top bar
  topBar: {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    padding: "15px 32px",
    background: "#ffffff",
    borderBottom: "1px solid #E2E8F0",
    boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
    position: "sticky", top: 0, zIndex: 10,
  },
  topLeft: { display: "flex", alignItems: "center", gap: 14 },
  logoMark: {
    width: 38, height: 38, borderRadius: 10,
    background: "linear-gradient(135deg, #0F766E, #0EA5E9)",
    color: "#fff", fontWeight: 900, fontSize: 18,
    display: "flex", alignItems: "center", justifyContent: "center",
    letterSpacing: "-1px", flexShrink: 0,
  },
  title:    { margin: 0, fontSize: 17, fontWeight: 800, color: "#0F172A", letterSpacing: "-0.3px" },
  subtitle: { margin: 0, fontSize: 11, color: "#94A3B8", marginTop: 2 },
  topRight: { display: "flex", alignItems: "center", gap: 10 },
  ghostBtn: {
    background: "transparent", border: "1px solid #E2E8F0",
    color: "#475569", padding: "7px 14px",
    borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600,
  },
  logoutBtn: {
    background: "#FEF2F2", border: "1px solid #FECACA",
    color: "#DC2626", padding: "7px 14px",
    borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600,
  },

  // Body
  body: { padding: "28px 32px", display: "flex", flexDirection: "column", gap: 28 },

  // KPI grid
  kpiGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: 16,
  },
  kpiCard: {
    background: "#ffffff",
    borderRadius: 14,
    border: "1px solid #E2E8F0",
    padding: "20px 20px 18px",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
    display: "flex", flexDirection: "column", gap: 4,
    transition: "box-shadow 0.2s",
  },
  kpiTop: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 },
  kpiIcon: {
    width: 36, height: 36, borderRadius: 10,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  alertDot: {
    width: 20, height: 20, borderRadius: "50%",
    color: "#fff", fontSize: 11, fontWeight: 900,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  kpiValue: {
    fontSize: 30, fontWeight: 800, letterSpacing: "-1px",
    lineHeight: 1, color: "#0F172A",
  },
  kpiLabel: { fontSize: 13, fontWeight: 600, color: "#475569", marginTop: 2 },
  kpiSub:   { fontSize: 11, color: "#94A3B8", lineHeight: 1.4 },

  // Error banner
  errorBanner: {
    background: "#FEF2F2", border: "1px solid #FECACA",
    color: "#B91C1C", borderRadius: 8,
    padding: "10px 16px", fontSize: 13, marginBottom: 16,
  },

  // Fleet matrix
  matrixCard: {
    background: "#ffffff",
    border: "1px solid #E2E8F0",
    borderRadius: 14,
    padding: "24px",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
  },
  matrixHeader: {
    display: "flex", justifyContent: "space-between",
    alignItems: "center", marginBottom: 20,
  },
  matrixTitle: { margin: 0, fontSize: 16, fontWeight: 800, color: "#0F172A" },
  recordCount: {
    fontSize: 12, color: "#94A3B8",
    background: "#F1F5F9",
    padding: "4px 10px", borderRadius: 20, fontWeight: 600,
  },

  // Tabs
  tabRow: {
    display: "flex", gap: 4, marginBottom: 20,
    borderBottom: "1px solid #E2E8F0",
    paddingBottom: 0, overflowX: "auto",
  },
  tabBtn: {
    border: "none",
    padding: "9px 14px",
    borderRadius: "8px 8px 0 0",
    cursor: "pointer", fontSize: 12, fontWeight: 600,
    display: "flex", alignItems: "center", gap: 6,
    transition: "all 0.15s", whiteSpace: "nowrap",
  },
  tabCount: {
    fontSize: 10, fontWeight: 700,
    padding: "1px 6px", borderRadius: 10,
  },

  // Loading
  loadingRow: {
    display: "flex", alignItems: "center", gap: 10,
    color: "#94A3B8", fontSize: 13,
    padding: "40px 0", justifyContent: "center",
  },
  loadingDot: {
    width: 8, height: 8, borderRadius: "50%",
    background: "#0F766E",
    display: "inline-block",
  },

  // Table
  tableWrapper: {
    overflowX: "auto", overflowY: "auto",
    maxHeight: 520, borderRadius: 10,
    border: "1px solid #E2E8F0",
  },
  table: { width: "100%", borderCollapse: "collapse" },
  th: {
    padding: "10px 14px", fontSize: 11, fontWeight: 700,
    color: "#64748B", textTransform: "uppercase",
    letterSpacing: "0.06em", background: "#F8FAFC",
    borderBottom: "2px solid #E2E8F0", whiteSpace: "nowrap",
  },
  tr: { borderBottom: "1px solid #F1F5F9" },
  td: { padding: "12px 14px", fontSize: 13, color: "#334155", verticalAlign: "middle" },

  // Pills
  rolePill: {
    display: "inline-block", padding: "3px 9px",
    borderRadius: 20, fontSize: 10, fontWeight: 700,
    letterSpacing: "0.05em",
  },
  valvePill: {
    display: "inline-block", padding: "4px 10px",
    borderRadius: 6, fontSize: 11, fontWeight: 700,
  },
};