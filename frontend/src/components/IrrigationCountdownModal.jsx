import React, { useState, useEffect, useRef } from "react";

// ── Keyframes injected once ───────────────────────────────────────────────────
const _KF = `
@keyframes icm-fade-in    { from { opacity:0; transform:scale(.94) translateY(12px); } to { opacity:1; transform:scale(1) translateY(0); } }
@keyframes icm-ping       { 0% { transform:scale(1); opacity:.65; } 80%,100% { transform:scale(2.6); opacity:0; } }
@keyframes icm-drip       { 0%,100% { transform:translateY(0) scale(1); } 50% { transform:translateY(4px) scale(.94); } }
@keyframes icm-shine      { 0% { transform:translateX(-100%); } 100% { transform:translateX(600%); } }
@keyframes icm-check-pop  { 0% { transform:scale(0) rotate(-15deg); opacity:0; } 65% { transform:scale(1.2) rotate(3deg); opacity:1; } 100% { transform:scale(1) rotate(0); opacity:1; } }
@keyframes icm-complete-in { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
@keyframes icm-colon-blink { 0%,49% { opacity:1; } 50%,100% { opacity:.25; } }
`;
let _kfInjected = false;
function injectKeyframes() {
  if (_kfInjected || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.textContent = _KF;
  document.head.appendChild(el);
  _kfInjected = true;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtMM(secs) { return String(Math.floor(Math.max(0, secs) / 60)).padStart(2, "0"); }
function fmtSS(secs) { return String(Math.max(0, secs) % 60).padStart(2, "0"); }

// ── Component ─────────────────────────────────────────────────────────────────
/**
 * IrrigationCountdownModal
 *
 * Props
 * ─────
 * isOpen              boolean   — controls visibility
 * farmName            string    — farm currently irrigating
 * initialSecondsLeft  number    — remaining seconds fetched from the backend
 * onClose             function  — callback to hide the modal
 */
export default function IrrigationCountdownModal({
  isOpen,
  farmName = "Farm",
  initialSecondsLeft = 0,
  onClose,
}) {
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [completed,   setCompleted]   = useState(false);
  const intervalRef = useRef(null);

  // ── Re-seed and start countdown whenever the modal opens ─────────────────
  useEffect(() => {
    injectKeyframes();
    if (!isOpen) return;

    const seed = Math.max(0, Math.floor(initialSecondsLeft ?? 0));
    setSecondsLeft(seed);
    setCompleted(seed === 0);
    clearInterval(intervalRef.current);
    if (seed === 0) return;

    intervalRef.current = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(intervalRef.current);
          setCompleted(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(intervalRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialSecondsLeft]);

  // ── Escape key to dismiss ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e) => { if (e.key === "Escape") onClose?.(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const total      = Math.max(1, Math.floor(initialSecondsLeft ?? 1));
  const pct        = Math.min(100, Math.round((secondsLeft / total) * 100)); // % remaining
  const discharged = 100 - pct;                                              // % done
  const almostDone = !completed && secondsLeft > 0 && secondsLeft <= 60;
  const flowRate   = 50; // default L/min
  const waterLeft  = Math.max(0, Math.round((secondsLeft / 60) * flowRate));

  return (
    /* ── Backdrop ── */
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.65)", backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      {/* ── Card ── */}
      <div
        className="relative w-full max-w-md overflow-hidden"
        style={{
          borderRadius: 24,
          animation: "icm-fade-in 0.32s cubic-bezier(.22,1,.36,1)",
          ...(completed
            ? { background: "#ffffff", border: "1px solid #BBF7D0", boxShadow: "0 24px 64px rgba(16,185,129,0.15)" }
            : { background: "linear-gradient(160deg, #0D1B3E 0%, #0A0F1E 100%)", border: "1px solid rgba(59,130,246,0.25)", boxShadow: "0 24px 64px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)" }
          ),
        }}
      >

        {/* Animated diagonal grid — running state */}
        {!completed && (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: 0.04,
              backgroundImage: "repeating-linear-gradient(45deg,#38bdf8 0,#38bdf8 1px,transparent 0,transparent 50%)",
              backgroundSize: "18px 18px",
            }}
          />
        )}

        {/* ── Close (×) top-right ── */}
        <button
          onClick={onClose}
          aria-label="Close modal"
          style={{
            position: "absolute", top: 16, right: 16, zIndex: 10,
            width: 30, height: 30, borderRadius: "50%",
            border: "none", cursor: "pointer", fontSize: 13, fontWeight: 700,
            display: "flex", alignItems: "center", justifyContent: "center",
            transition: "all 0.15s",
            ...(completed
              ? { background: "#F1F5F9", color: "#94A3B8" }
              : { background: "rgba(255,255,255,0.1)", color: "rgba(147,197,253,0.8)" }
            ),
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = completed ? "#E2E8F0" : "rgba(255,255,255,0.18)";
            e.currentTarget.style.color = completed ? "#475569" : "#fff";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = completed ? "#F1F5F9" : "rgba(255,255,255,0.1)";
            e.currentTarget.style.color = completed ? "#94A3B8" : "rgba(147,197,253,0.8)";
          }}
        >
          ✕
        </button>

        <div style={{ padding: "32px 32px 28px" }}>

          {/* ── Header ── */}
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 28 }}>
            {/* Pulsing icon */}
            <div style={{ position: "relative", width: 46, height: 46, flexShrink: 0 }}>
              {!completed && (
                <span style={{
                  position: "absolute", inset: 0, borderRadius: "50%",
                  background: "rgba(59,130,246,0.32)",
                  animation: "icm-ping 1.9s ease-out infinite",
                }} />
              )}
              <div style={{
                position: "relative", width: 46, height: 46, borderRadius: "50%",
                border: "1.5px solid",
                display: "flex", alignItems: "center", justifyContent: "center",
                ...(completed
                  ? { background: "#ECFDF5", borderColor: "#A7F3D0" }
                  : { background: "rgba(59,130,246,0.15)", borderColor: "rgba(59,130,246,0.45)" }
                ),
              }}>
                {completed ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                    stroke="#059669" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                    style={{ animation: "icm-check-pop 0.5s cubic-bezier(.34,1.56,.64,1) both" }}
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24"
                    fill="#38BDF8" stroke="#38BDF8" strokeWidth="1.5"
                    strokeLinecap="round" strokeLinejoin="round"
                    style={{ animation: "icm-drip 1.7s ease-in-out infinite" }}
                  >
                    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                  </svg>
                )}
              </div>
            </div>

            <div>
              <p style={{
                margin: 0, marginBottom: 3,
                fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase",
                color: completed ? "#059669" : "#38BDF8",
              }}>
                {completed ? "Cycle Complete" : "Live Irrigation Tracking"}
              </p>
              <h2 style={{
                margin: 0,
                fontSize: 18, fontWeight: 900, letterSpacing: "-0.4px", lineHeight: 1.2,
                color: completed ? "#0F172A" : "#FFFFFF",
              }}>
                {farmName}
              </h2>
            </div>
          </div>

          {/* ════════════════════════════════════════════
              RUNNING STATE — countdown clock
          ════════════════════════════════════════════ */}
          {!completed && (
            <>
              {/* Clock face */}
              <div style={{ textAlign: "center", marginBottom: 8 }}>
                <div style={{
                  display: "inline-flex", alignItems: "center", gap: 4,
                  padding: "18px 28px", borderRadius: 18, marginBottom: 10,
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.07)",
                  boxShadow: "inset 0 2px 10px rgba(0,0,0,0.35)",
                }}>
                  {/* Minutes */}
                  <span style={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                    fontSize: 68, fontWeight: 900, lineHeight: 1, letterSpacing: "-4px",
                    color: almostDone ? "#FCD34D" : "#FFFFFF",
                    transition: "color 0.3s",
                  }}>
                    {fmtMM(secondsLeft)}
                  </span>
                  {/* Colon */}
                  <span style={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                    fontSize: 56, fontWeight: 900, lineHeight: 1, letterSpacing: 0,
                    paddingBottom: 6,
                    color: almostDone ? "rgba(252,211,77,0.5)" : "rgba(255,255,255,0.3)",
                    animation: "icm-colon-blink 1s step-start infinite",
                  }}>
                    :
                  </span>
                  {/* Seconds */}
                  <span style={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                    fontSize: 68, fontWeight: 900, lineHeight: 1, letterSpacing: "-4px",
                    color: almostDone ? "#FCD34D" : "#FFFFFF",
                    transition: "color 0.3s",
                  }}>
                    {fmtSS(secondsLeft)}
                  </span>
                </div>

                <p style={{
                  margin: 0,
                  fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase",
                  color: almostDone ? "rgba(252,211,77,0.75)" : "rgba(147,197,253,0.55)",
                }}>
                  {almostDone ? "⚠  Final minute — closing soon" : "Time remaining in this cycle"}
                </p>
              </div>

              {/* Water volume stat */}
              <div style={{
                display: "flex", justifyContent: "center", gap: 24,
                padding: "12px 0", marginBottom: 24,
                borderTop: "1px solid rgba(255,255,255,0.06)",
                borderBottom: "1px solid rgba(255,255,255,0.06)",
              }}>
                <div style={{ textAlign: "center" }}>
                  <p style={{ margin: 0, fontSize: 20, fontWeight: 800, color: "#67E8F9", letterSpacing: "-0.5px" }}>
                    ~{waterLeft.toLocaleString()}
                  </p>
                  <p style={{ margin: "2px 0 0", fontSize: 10, fontWeight: 600, color: "rgba(147,197,253,0.5)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                    Liters remaining
                  </p>
                </div>
                <div style={{ width: 1, background: "rgba(255,255,255,0.08)" }} />
                <div style={{ textAlign: "center" }}>
                  <p style={{ margin: 0, fontSize: 20, fontWeight: 800, color: almostDone ? "#FCD34D" : "#A5F3FC", letterSpacing: "-0.5px" }}>
                    {flowRate}
                  </p>
                  <p style={{ margin: "2px 0 0", fontSize: 10, fontWeight: 600, color: "rgba(147,197,253,0.5)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                    Liters / min
                  </p>
                </div>
              </div>

              {/* Progress bar */}
              <div style={{ marginBottom: 28 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "rgba(147,197,253,0.5)" }}>
                    Cycle Progress
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 800, color: almostDone ? "#FCD34D" : "#38BDF8" }}>
                    {discharged}% discharged
                  </span>
                </div>

                {/* Track */}
                <div style={{ position: "relative", height: 10, borderRadius: 99, overflow: "hidden", background: "rgba(255,255,255,0.08)" }}>
                  {/* Fill — shrinks as time passes */}
                  <div style={{
                    position: "absolute", left: 0, top: 0, bottom: 0,
                    borderRadius: 99,
                    width: `${pct}%`,
                    transition: "width 1s linear",
                    background: almostDone
                      ? "linear-gradient(90deg, #F59E0B, #FBBF24)"
                      : "linear-gradient(90deg, #3B82F6 0%, #06B6D4 100%)",
                  }} />
                  {/* Shimmer sweep */}
                  <div style={{
                    position: "absolute", top: 0, bottom: 0, width: "22%",
                    background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.5), transparent)",
                    animation: "icm-shine 2.8s linear infinite",
                    pointerEvents: "none",
                  }} />
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
                  <span style={{ fontSize: 10, color: "rgba(147,197,253,0.35)", fontWeight: 500 }}>
                    {pct}% remaining
                  </span>
                  <span style={{ fontSize: 10, color: "rgba(147,197,253,0.35)", fontWeight: 500 }}>
                    of {Math.round(total / 60)} min cycle
                  </span>
                </div>
              </div>
            </>
          )}

          {/* ════════════════════════════════════════════
              COMPLETED STATE
          ════════════════════════════════════════════ */}
          {completed && (
            <div style={{ textAlign: "center", marginBottom: 28, animation: "icm-complete-in 0.4s ease" }}>
              <div style={{
                display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 14,
                padding: "28px 36px", borderRadius: 18, marginBottom: 6,
                background: "linear-gradient(135deg, #ECFDF5 0%, #F0FFF4 100%)",
                border: "1px solid #BBF7D0",
              }}>
                <div style={{
                  width: 60, height: 60, borderRadius: "50%",
                  background: "#D1FAE5", border: "2px solid #6EE7B7",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  animation: "icm-check-pop 0.55s cubic-bezier(.34,1.56,.64,1) both",
                }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none"
                    stroke="#059669" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </div>
                <div>
                  <p style={{ margin: 0, marginBottom: 4, fontSize: 20, fontWeight: 900, color: "#065F46", letterSpacing: "-0.4px" }}>
                    Irrigation Cycle Complete
                  </p>
                  <p style={{ margin: 0, fontSize: 13, color: "#6EE7B7", fontWeight: 500 }}>
                    Valves have been automatically closed.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ── Footer button ── */}
          <button
            onClick={onClose}
            style={{
              width: "100%", padding: "13px 0", borderRadius: 12,
              fontSize: 13, fontWeight: 800, letterSpacing: "0.04em",
              cursor: "pointer", transition: "all 0.15s",
              ...(completed
                ? { background: "#059669", border: "none", color: "#fff", boxShadow: "0 4px 16px rgba(5,150,105,0.3)" }
                : { background: "transparent", border: "1.5px solid rgba(255,255,255,0.18)", color: "rgba(147,197,253,0.8)" }
              ),
            }}
            onMouseEnter={(e) => {
              if (completed) {
                e.currentTarget.style.background = "#047857";
              } else {
                e.currentTarget.style.background = "rgba(255,255,255,0.08)";
                e.currentTarget.style.color = "#fff";
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.35)";
              }
            }}
            onMouseLeave={(e) => {
              if (completed) {
                e.currentTarget.style.background = "#059669";
              } else {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = "rgba(147,197,253,0.8)";
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.18)";
              }
            }}
          >
            {completed ? "Close" : "Close View"}
          </button>

        </div>
      </div>
    </div>
  );
}
