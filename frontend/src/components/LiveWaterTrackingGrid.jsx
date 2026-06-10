import React, { useState, useEffect, useCallback } from "react";

const BASE = (
  process.env.REACT_APP_API_BASE ||
  `${window.location.protocol}//${window.location.hostname}:8000`
).replace(/\/$/, "");

// ── Keyframes injected once into the document ─────────────────────────────────
const _KEYFRAMES = `
@keyframes lwt-ping {
  0%   { transform: scale(1);   opacity: 0.7; }
  100% { transform: scale(2.4); opacity: 0; }
}
@keyframes lwt-drip {
  0%, 100% { transform: translateY(0)   scale(1); }
  50%       { transform: translateY(3px) scale(0.96); }
}
@keyframes lwt-shine {
  0%   { transform: translateX(-100%); }
  100% { transform: translateX(500%); }
}
@keyframes lwt-wave {
  0%   { background-position: 0 0; }
  100% { background-position: 40px 40px; }
}
@keyframes lwt-fade-in {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}
`;
let _kfInjected = false;
function injectKeyframes() {
  if (_kfInjected || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.textContent = _KEYFRAMES;
  document.head.appendChild(el);
  _kfInjected = true;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function authHeaders() {
  return { Authorization: `Bearer ${localStorage.getItem("hasad_token") ?? ""}` };
}

function fmt(totalSecs) {
  const m = String(Math.floor(totalSecs / 60)).padStart(2, "0");
  const s = String(totalSecs % 60).padStart(2, "0");
  return `${m}:${s}`;
}

// ── Main component ────────────────────────────────────────────────────────────
export default function LiveWaterTrackingGrid() {
  /**
   * Each session:
   *   { farm_id, farm_name, endTimeMs, totalDurationSeconds, flow_rate_lpm }
   *
   * endTimeMs is computed once from server-supplied time_left_seconds so the
   * local 1-second interval never drifts more than 1 poll-period (10 s) from
   * ground truth.
   */
  const [sessions, setSessions]       = useState([]);
  const [initialized, setInitialized] = useState(false);
  const [nowMs, setNowMs]             = useState(Date.now());

  useEffect(() => { injectKeyframes(); }, []);

  // ── Poll telemetry endpoint every 10 s ──────────────────────────────────────
  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch(`${BASE}/admin/irrigation/telemetry`, {
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      const snap = Date.now();
      setSessions(
        // Skip farms where the countdown timer is unavailable (legacy / server-restart
        // cycles). Those appear in the admin farms table as "Active" instead.
        data
          .filter((item) => item.timer_available !== false && item.time_left_seconds != null)
          .map((item) => ({
            farm_id:              item.farm_id,
            farm_name:            item.farm_name,
            owner_name:           item.owner_name ?? "",
            endTimeMs:            snap + item.time_left_seconds * 1000,
            totalDurationSeconds: item.total_duration_seconds,
            flow_rate_lpm:        item.flow_rate_lpm ?? 50,
          }))
      );
    } catch {
      // silent — dashboard must not crash if telemetry is unreachable
    } finally {
      setInitialized(true);
    }
  }, []);

  useEffect(() => {
    fetchTelemetry();
    const id = setInterval(fetchTelemetry, 10_000);
    return () => clearInterval(id);
  }, [fetchTelemetry]);

  // ── 1-second tick drives all countdowns ──────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Hide the entire section when there is nothing active (or during first load)
  if (!initialized || sessions.length === 0) return null;

  return (
    <div style={S.section}>
      <p style={S.sectionHead}>
        <span style={S.liveIndicator} />
        Live Irrigation Telemetry
      </p>

      <div style={S.grid}>
        {sessions.map((session) => {
          const timeLeft  = Math.max(0, Math.floor((session.endTimeMs - nowMs) / 1000));
          const elapsed   = session.totalDurationSeconds - timeLeft;
          const pct       = Math.min(
            100,
            session.totalDurationSeconds > 0
              ? Math.round((elapsed / session.totalDurationSeconds) * 100)
              : 100
          );
          const waterLeft = Math.max(0, Math.floor((timeLeft / 60) * session.flow_rate_lpm));
          const almostDone = timeLeft > 0 && timeLeft <= 60;
          const done       = timeLeft === 0;

          return (
            <TelemetryCard
              key={session.farm_id}
              farmName={session.farm_name}
              ownerName={session.owner_name}
              timeLeft={timeLeft}
              waterLeft={waterLeft}
              pct={pct}
              flowRate={session.flow_rate_lpm}
              almostDone={almostDone}
              done={done}
            />
          );
        })}
      </div>
    </div>
  );
}

// ── Individual farm card ───────────────────────────────────────────────────────
function TelemetryCard({ farmName, ownerName, timeLeft, waterLeft, pct, flowRate, almostDone, done }) {
  const barBg = done
    ? "#10B981"
    : almostDone
    ? "#F59E0B"
    : undefined; // uses CSS gradient when undefined

  return (
    <div style={{ ...S.card, ...(done ? S.cardDone : {}), animation: "lwt-fade-in 0.35s ease" }}>

      {/* Tiled diagonal grid backdrop — visible only while running */}
      {!done && <div style={S.waveBackdrop} aria-hidden="true" />}

      {/* ── Header ── */}
      <div style={S.cardHeader}>
        <div>
          <p style={{ ...S.liveLabel, color: done ? "#059669" : "#38BDF8" }}>
            {done ? "✓ Cycle Complete" : "● Live Watering"}
          </p>
          <h3 style={{ ...S.farmName, color: done ? "#065F46" : "#FFFFFF" }}>
            {farmName}
          </h3>
          {ownerName && (
            <p style={{
              margin: "4px 0 0", fontSize: 11, fontWeight: 500,
              color: done ? "#6EE7B7" : "rgba(186,230,253,0.6)",
              letterSpacing: "0.02em",
            }}>
              Farmer: {ownerName}
            </p>
          )}
        </div>

        {/* Pulsing water-drop icon */}
        <div style={S.dropOuter}>
          {!done && <span style={S.pingRing} />}
          <div style={{
            ...S.dropCircle,
            background:   done ? "#D1FAE5" : "rgba(59,130,246,0.18)",
            borderColor:  done ? "#A7F3D0" : "rgba(59,130,246,0.45)",
          }}>
            {done ? (
              // Checkmark
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="#059669" strokeWidth="2.5"
                strokeLinecap="round" strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              // Animated water drop
              <svg width="15" height="15" viewBox="0 0 24 24"
                fill="#38BDF8" stroke="#38BDF8" strokeWidth="1.5"
                strokeLinecap="round" strokeLinejoin="round"
                style={{ animation: "lwt-drip 1.6s ease-in-out infinite" }}
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
              </svg>
            )}
          </div>
        </div>
      </div>

      {/* ── Metrics row ── */}
      <div style={S.metricsRow}>
        {/* Countdown */}
        <div>
          <p style={{
            ...S.countdown,
            color: done ? "#065F46" : almostDone ? "#FCD34D" : "#FFFFFF",
          }}>
            {fmt(timeLeft)}
          </p>
          <p style={{ ...S.metaLabel, color: done ? "#6EE7B7" : "rgba(186,230,253,0.65)" }}>
            Time Remaining
          </p>
        </div>

        {/* Volumetric water meter */}
        <div style={{ textAlign: "right" }}>
          <p style={{ ...S.waterNum, color: done ? "#065F46" : "#67E8F9" }}>
            {done ? "0" : waterLeft.toLocaleString()}
          </p>
          <p style={{ ...S.metaLabel, color: done ? "#6EE7B7" : "rgba(186,230,253,0.65)" }}>
            Liters Remaining
          </p>
        </div>
      </div>

      {/* ── Progress track ── */}
      <div style={{ ...S.track, background: done ? "#A7F3D0" : "rgba(255,255,255,0.09)" }}>
        {/* Fill bar */}
        <div style={{
          ...S.fill,
          width: `${pct}%`,
          background: barBg
            ?? "linear-gradient(90deg, #3B82F6 0%, #06B6D4 100%)",
          transition: "width 1s linear",
        }} />
        {/* Shimmer sweep — only while running */}
        {!done && (
          <div style={S.shimmer} />
        )}
      </div>

      {/* ── Footer meta ── */}
      <div style={S.footer}>
        <span style={{ ...S.footerLabel, color: done ? "#6EE7B7" : "rgba(148,163,184,0.55)" }}>
          {pct}% DISCHARGED
        </span>
        <span style={{ ...S.footerLabel, color: done ? "#6EE7B7" : "rgba(148,163,184,0.55)" }}>
          {flowRate} L/min
        </span>
      </div>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const S = {
  section: {},

  sectionHead: {
    margin: "0 0 14px 0",
    fontSize: 11,
    fontWeight: 700,
    color: "#94A3B8",
    letterSpacing: "0.1em",
    textTransform: "uppercase",
    display: "flex",
    alignItems: "center",
    gap: 8,
  },

  liveIndicator: {
    display: "inline-block",
    width: 7,
    height: 7,
    borderRadius: "50%",
    background: "#22D3EE",
    boxShadow: "0 0 0 3px rgba(34,211,238,0.25)",
    animation: "lwt-ping 1.6s ease-out infinite",
  },

  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(274px, 1fr))",
    gap: 16,
  },

  // ── Card ─────────────────────────────────────────────
  card: {
    position: "relative",
    overflow: "hidden",
    borderRadius: 18,
    padding: "20px 22px",
    border: "1px solid rgba(59,130,246,0.28)",
    background: "linear-gradient(140deg, #0C1A3B 0%, #0A0F1E 100%)",
    boxShadow: "0 4px 28px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.04)",
  },
  cardDone: {
    background: "#F0FDF4",
    border: "1px solid #BBF7D0",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },

  waveBackdrop: {
    position: "absolute",
    inset: 0,
    opacity: 0.045,
    backgroundImage:
      "repeating-linear-gradient(45deg, #38bdf8 0px, #38bdf8 1px, transparent 0px, transparent 50%)",
    backgroundSize: "20px 20px",
    animation: "lwt-wave 3s linear infinite",
    pointerEvents: "none",
  },

  // ── Card header ──────────────────────────────────────
  cardHeader: {
    position: "relative",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  liveLabel: {
    margin: "0 0 4px",
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  farmName: {
    margin: 0,
    fontSize: 16,
    fontWeight: 800,
    letterSpacing: "-0.3px",
    lineHeight: 1.2,
  },

  // ── Pulsing drop icon ────────────────────────────────
  dropOuter: { position: "relative", flexShrink: 0 },
  pingRing: {
    position: "absolute",
    inset: 0,
    borderRadius: "50%",
    background: "rgba(59,130,246,0.35)",
    animation: "lwt-ping 1.8s ease-out infinite",
  },
  dropCircle: {
    position: "relative",
    width: 42,
    height: 42,
    borderRadius: "50%",
    border: "1.5px solid",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },

  // ── Metrics row ──────────────────────────────────────
  metricsRow: {
    position: "relative",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginBottom: 18,
  },
  countdown: {
    margin: 0,
    fontSize: 40,
    fontWeight: 900,
    letterSpacing: "-2.5px",
    lineHeight: 1,
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  },
  waterNum: {
    margin: 0,
    fontSize: 22,
    fontWeight: 700,
    letterSpacing: "-0.5px",
    lineHeight: 1,
  },
  metaLabel: {
    margin: "5px 0 0",
    fontSize: 10,
    fontWeight: 500,
    letterSpacing: "0.03em",
  },

  // ── Progress track ───────────────────────────────────
  track: {
    position: "relative",
    height: 8,
    borderRadius: 99,
    overflow: "hidden",
  },
  fill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 99,
  },
  shimmer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "22%",
    background:
      "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.55) 50%, transparent 100%)",
    animation: "lwt-shine 2.6s linear infinite",
    pointerEvents: "none",
  },

  // ── Footer ───────────────────────────────────────────
  footer: {
    position: "relative",
    display: "flex",
    justifyContent: "space-between",
    marginTop: 11,
  },
  footerLabel: {
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
  },
};
