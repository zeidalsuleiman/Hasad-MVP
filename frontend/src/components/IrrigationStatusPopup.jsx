import React, { useState, useEffect, useRef, useCallback } from "react";
import { Droplets, CheckCircle2, Clock, X, Zap } from "lucide-react";

// ---------------------------------------------------------------------------
// Animated water-droplet icon shown while irrigation is running
// ---------------------------------------------------------------------------
function DropletIcon() {
  return (
    <span className="relative flex items-center justify-center w-12 h-12">
      {/* outer pulse ring */}
      <span className="absolute inset-0 rounded-full bg-blue-400/30 animate-pulse-ring" />
      {/* inner filled circle */}
      <span className="relative flex items-center justify-center w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-cyan-500 shadow-lg shadow-blue-500/40">
        <Droplets
          size={22}
          strokeWidth={2.2}
          className="text-white animate-drip drop-shadow"
        />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Animated check icon shown upon completion
// ---------------------------------------------------------------------------
function CompletedIcon() {
  return (
    <span className="relative flex items-center justify-center w-12 h-12">
      <span className="absolute inset-0 rounded-full bg-emerald-400/25 animate-pulse" />
      <span className="relative flex items-center justify-center w-10 h-10 rounded-full bg-gradient-to-br from-emerald-400 to-green-500 shadow-lg shadow-emerald-500/40">
        {/* Hand-drawn SVG check so we can animate the stroke-dashoffset */}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          width={22}
          height={22}
          className="text-white"
          aria-hidden="true"
        >
          <path
            d="M5 13l4 4L19 7"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="60"
            className="animate-draw-check"
          />
        </svg>
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Progress bar — active state has a shimmer sweep; completed is solid green
// ---------------------------------------------------------------------------
function ProgressBar({ pct, completed }) {
  return (
    <div className="relative h-2.5 w-full rounded-full bg-white/20 overflow-hidden">
      {/* track fill */}
      <div
        className={[
          "absolute inset-y-0 left-0 rounded-full transition-all duration-1000 ease-linear",
          completed
            ? "bg-gradient-to-r from-emerald-400 to-green-400"
            : "bg-gradient-to-r from-blue-300 via-cyan-300 to-blue-400",
        ].join(" ")}
        style={{ width: `${pct}%` }}
      />
      {/* shimmer overlay — only while running */}
      {!completed && (
        <div
          className="absolute inset-0 rounded-full opacity-60"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.55) 50%, transparent 100%)",
            backgroundSize: "200% 100%",
            animation: "progress-shine 2s linear infinite",
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Format seconds → "MM:SS"
// ---------------------------------------------------------------------------
function formatTime(secs) {
  const m = Math.floor(Math.max(secs, 0) / 60)
    .toString()
    .padStart(2, "0");
  const s = (Math.max(secs, 0) % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

// ---------------------------------------------------------------------------
// IrrigationStatusPopup
// Props:
//   farmName        (string)  — farm display name
//   durationInSeconds (number) — total watering cycle length in seconds
//   onClose         (fn)      — called when the farmer dismisses the panel
// ---------------------------------------------------------------------------
export default function IrrigationStatusPopup({
  farmName = "Farm",
  durationInSeconds = 600,
  onClose,
}) {
  const [secondsLeft, setSecondsLeft] = useState(durationInSeconds);
  const [completed, setCompleted] = useState(false);
  const [visible, setVisible] = useState(false);
  const intervalRef = useRef(null);

  // Pop-in entrance on mount
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 30);
    return () => clearTimeout(t);
  }, []);

  // Countdown interval — clears itself on unmount and on completion
  useEffect(() => {
    if (secondsLeft <= 0) {
      setCompleted(true);
      return;
    }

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
  }, []); // intentionally run once on mount

  // Smooth dismiss with a brief fade-out
  const handleDismiss = useCallback(() => {
    setVisible(false);
    const t = setTimeout(() => onClose?.(), 260);
    return () => clearTimeout(t);
  }, [onClose]);

  const elapsed = durationInSeconds - secondsLeft;
  const progressPct = Math.min(
    100,
    Math.round((elapsed / durationInSeconds) * 100)
  );

  // -------------------------------------------------------------------------
  // Derived class tokens — transition active → completed smoothly
  // -------------------------------------------------------------------------
  const card = completed
    ? "border-emerald-400/60 bg-emerald-950/80 shadow-emerald-900/50"
    : "border-blue-400/40 bg-slate-900/80 shadow-blue-900/40";

  const headerText = completed
    ? "text-emerald-300"
    : "text-blue-200";

  const subText = completed
    ? "text-emerald-400/90"
    : "text-slate-300/80";

  const timerGlow = completed
    ? "text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.7)]"
    : "text-cyan-200 drop-shadow-[0_0_8px_rgba(34,211,238,0.65)]";

  return (
    /* ── Full-screen inert backdrop (does NOT block clicks through it) ── */
    <div
      className="fixed inset-0 pointer-events-none z-[9999]"
      aria-live="assertive"
      aria-atomic="true"
    >
      {/* ── Card container — pinned bottom-right, pointer-events re-enabled ── */}
      <div
        className={[
          "absolute bottom-6 right-6 w-[22rem] pointer-events-auto",
          "transition-all duration-300 ease-out",
          visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-5",
        ].join(" ")}
      >
        {/* ── Glassmorphism card ── */}
        <div
          className={[
            "relative rounded-2xl border backdrop-blur-xl",
            "shadow-2xl transition-all duration-700 ease-in-out",
            card,
          ].join(" ")}
        >
          {/* subtle inner gradient overlay */}
          <div
            className="absolute inset-0 rounded-2xl pointer-events-none"
            style={{
              background: completed
                ? "linear-gradient(135deg, rgba(16,185,129,0.08) 0%, rgba(5,150,105,0.04) 100%)"
                : "linear-gradient(135deg, rgba(59,130,246,0.10) 0%, rgba(14,165,233,0.04) 100%)",
            }}
          />

          {/* ── Body ── */}
          <div className="relative z-10 px-5 pt-5 pb-4 space-y-4">

            {/* ── Header row ── */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {completed ? <CompletedIcon /> : <DropletIcon />}

                <div className="min-w-0">
                  <p
                    className={[
                      "font-bold text-sm leading-tight tracking-wide transition-colors duration-700",
                      headerText,
                    ].join(" ")}
                  >
                    {completed ? "Irrigation Complete" : "Smart Irrigation Active"}
                  </p>
                  <p
                    className={[
                      "text-xs mt-0.5 leading-snug truncate transition-colors duration-700",
                      subText,
                    ].join(" ")}
                  >
                    {completed
                      ? `Watering cycle finished for ${farmName} Farm.`
                      : `Watering system engaged for ${farmName} Farm.`}
                  </p>
                </div>
              </div>

              {/* Close (X) — always present but primary CTA shows on complete */}
              {completed && (
                <button
                  onClick={handleDismiss}
                  aria-label="Close notification"
                  className="shrink-0 mt-0.5 p-1 rounded-lg text-emerald-400/70 hover:text-emerald-300 hover:bg-white/10 transition-colors"
                >
                  <X size={16} strokeWidth={2.5} />
                </button>
              )}
            </div>

            {/* ── Divider ── */}
            <div
              className={[
                "h-px transition-colors duration-700",
                completed ? "bg-emerald-400/20" : "bg-blue-400/20",
              ].join(" ")}
            />

            {/* ── Timer / Completed label ── */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {completed ? (
                  <CheckCircle2
                    size={15}
                    strokeWidth={2.2}
                    className="text-emerald-400 shrink-0"
                  />
                ) : (
                  <Clock
                    size={15}
                    strokeWidth={2.2}
                    className="text-blue-400 shrink-0 animate-spin-slow"
                  />
                )}
                <span
                  className={[
                    "text-xs font-medium transition-colors duration-700",
                    completed ? "text-emerald-400/80" : "text-slate-400",
                  ].join(" ")}
                >
                  {completed ? "Completed" : "Time remaining"}
                </span>
              </div>

              {/* Monospaced digital timer */}
              <span
                className={[
                  "font-mono text-2xl font-black tabular-nums tracking-widest transition-all duration-700",
                  completed ? "text-emerald-300 scale-95" : timerGlow,
                ].join(" ")}
                aria-label={
                  completed
                    ? "Irrigation completed"
                    : `${formatTime(secondsLeft)} remaining`
                }
              >
                {completed ? "00:00" : formatTime(secondsLeft)}
              </span>
            </div>

            {/* ── Progress bar + percentage ── */}
            <div className="space-y-1.5">
              <ProgressBar pct={progressPct} completed={completed} />
              <div className="flex justify-between items-center">
                <span className="text-[10px] text-slate-500">
                  {completed ? "Cycle complete" : `${elapsed}s elapsed`}
                </span>
                <span
                  className={[
                    "text-[10px] font-bold tabular-nums transition-colors duration-700",
                    completed ? "text-emerald-400" : "text-cyan-400",
                  ].join(" ")}
                >
                  {progressPct}%
                </span>
              </div>
            </div>

            {/* ── Status pill ── */}
            <div
              className={[
                "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold",
                "transition-all duration-700 w-full justify-center",
                completed
                  ? "bg-emerald-400/15 text-emerald-300 border border-emerald-400/30"
                  : "bg-blue-400/15 text-blue-300 border border-blue-400/25",
              ].join(" ")}
            >
              <Zap
                size={11}
                strokeWidth={2.5}
                className={completed ? "text-emerald-400" : "text-blue-400"}
              />
              {completed
                ? "Irrigation Completed Successfully"
                : "System Running — Do Not Interrupt"}
            </div>

            {/* ── Dismiss button (only after completion) ── */}
            {completed && (
              <button
                onClick={handleDismiss}
                className={[
                  "w-full py-2.5 rounded-xl text-sm font-bold tracking-wide",
                  "bg-gradient-to-r from-emerald-500 to-green-500",
                  "text-white shadow-lg shadow-emerald-900/50",
                  "hover:from-emerald-400 hover:to-green-400",
                  "active:scale-[0.97] transition-all duration-150",
                  "animate-pop-in",
                ].join(" ")}
              >
                Dismiss Control Panel
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
