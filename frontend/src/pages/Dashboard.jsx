import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../contexts/AuthContext";
import { PageHeader, BrandLogo, HBtn } from "../components/PageHeader";

const _DASH_KEYFRAMES = `
@keyframes irr-ping  { 0% { transform:scale(1); opacity:.7; } 100% { transform:scale(2.2); opacity:0; } }
@keyframes irr-shine { 0% { transform:translateX(-100%); } 100% { transform:translateX(500%); } }
@keyframes irr-drip  { 0%,100% { transform:translateY(0); } 50% { transform:translateY(2px) scale(.97); } }
@keyframes valve-on-pulse  { 0%,100% { box-shadow: 0 0 0 0 rgba(15,118,110,0.45); } 60% { box-shadow: 0 0 0 9px rgba(15,118,110,0); } }
@keyframes valve-dot-blink { 0%,100% { opacity:1; } 50% { opacity:.35; } }
@keyframes chat-dot-wave { 0%,60%,100% { transform:translateY(0); opacity:.4; } 30% { transform:translateY(-6px); opacity:1; } }
@keyframes chat-bubble-in { 0% { opacity:0; transform:translateY(8px) scale(.97); } 100% { opacity:1; transform:translateY(0) scale(1); } }
@keyframes avatar-glow { 0%,100% { box-shadow:0 0 0 0 rgba(15,118,110,0.35); } 50% { box-shadow:0 0 0 6px rgba(15,118,110,0); } }
@keyframes badge-pop { 0% { opacity:0; transform:scale(.7); } 100% { opacity:1; transform:scale(1); } }
`;
let _irrKfInjected = false;
function injectIrrKeyframes() {
  if (_irrKfInjected || typeof document === "undefined") return;
  const el = document.createElement("style"); el.textContent = _DASH_KEYFRAMES;
  document.head.appendChild(el); _irrKfInjected = true;
}

const BASE_URL = (
  process.env.REACT_APP_API_BASE ||
  `${window.location.protocol}//${window.location.hostname}:8000`
).replace(/\/$/, "");

function fmtCountdown(secs) {
  return `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
}

// ─── Icons ────────────────────────────────────────────────────────────────────
const IconSend = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
  </svg>
);
const IconBot = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" /><rect x="3" y="8" width="18" height="13" rx="2" />
    <path d="M6 13h.01" /><path d="M10 13h.01" />
  </svg>
);
const IconTemp = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" />
  </svg>
);
const IconHumidity = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
  </svg>
);
const IconWind = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2" />
  </svg>
);
const IconRain = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="16" y1="13" x2="16" y2="21" /><line x1="8" y1="13" x2="8" y2="21" />
    <line x1="12" y1="15" x2="12" y2="23" />
    <path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25" />
  </svg>
);

// ─── Crop display constants ───────────────────────────────────────────────────
const CROP_LABELS  = { TOMATO: "Tomato", OLIVE: "Olive", MEDJOOL_DATE: "Medjool Date", CITRUS: "Citrus", CUCUMBER: "Cucumber", EGGPLANT: "Eggplant" };
const STAGE_LABELS = { INITIAL: "Initial", DEVELOPMENT: "Development", MID: "Mid-season", LATE: "Late" };

// Maps backend tool names → user-facing badge labels
const TOOL_BADGE_ICONS = {
  "Checked Sensor Data": "📡",
  "Ran ML Model":        "🧠",
};

// ─── Tool badge colour map ────────────────────────────────────────────────────
const TOOL_BADGE_COLORS = {
  "Checked Sensor Data": { bg: "#EFF6FF", border: "#BFDBFE", color: "#1D4ED8" },
  "Ran ML Model":        { bg: "#F5F3FF", border: "#DDD6FE", color: "#6D28D9" },
  "Listed Farms":        { bg: "#FFF7ED", border: "#FED7AA", color: "#C2410C" },
};

// ─── Simple markdown renderer ────────────────────────────────────────────────
function renderBold(text) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return parts.map((p, i) =>
    i % 2 === 1
      ? <strong key={i} style={{ fontWeight: 700, color: "inherit" }}>{p}</strong>
      : p
  );
}

function renderMarkdown(text) {
  if (!text) return null;
  const lines = text.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    // Blank line → small spacer
    if (!trimmed) { out.push(<div key={i} style={{ height: 6 }} />); i++; continue; }
    // Bullet point
    if (trimmed.startsWith("- ") || trimmed.startsWith("• ")) {
      const content = trimmed.replace(/^[-•]\s+/, "");
      out.push(
        <div key={i} style={{ display: "flex", gap: 8, marginLeft: 2, marginTop: 3 }}>
          <span style={{ color: "#0F766E", fontWeight: 900, fontSize: 15, flexShrink: 0, lineHeight: 1.5 }}>›</span>
          <span style={{ lineHeight: 1.65 }}>{renderBold(content)}</span>
        </div>
      );
      i++; continue;
    }
    // Numbered list
    const numMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (numMatch) {
      out.push(
        <div key={i} style={{ display: "flex", gap: 8, marginLeft: 2, marginTop: 3 }}>
          <span style={{ color: "#0F766E", fontWeight: 800, fontSize: 12, flexShrink: 0, lineHeight: 1.65, minWidth: 16 }}>{numMatch[1]}.</span>
          <span style={{ lineHeight: 1.65 }}>{renderBold(numMatch[2])}</span>
        </div>
      );
      i++; continue;
    }
    // Regular text
    out.push(<div key={i} style={{ lineHeight: 1.7 }}>{renderBold(line)}</div>);
    i++;
  }
  return out;
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
export default function Dashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [farms, setFarms] = useState([]);
  const [selectedFarm, setSelectedFarm] = useState(null);
  const [loadingFarms, setLoadingFarms] = useState(true);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Card data
  const [weather, setWeather]       = useState(null);
  const [cropConfig, setCropConfig] = useState(null);
  const [cropLoading, setCropLoading] = useState(false);
  const [irrigation, setIrrigation] = useState(null);
  const [disease, setDisease]       = useState(null);
  const [runningIrr, setRunningIrr] = useState(false);
  const [runningDis, setRunningDis] = useState(false);
  const [togglingIrr, setTogglingIrr] = useState(false);
  const [valveErr, setValveErr]       = useState("");

  // Live irrigation status for the active farm
  const [irrigationStatus, setIrrigationStatus] = useState(null);
  // endTimeMs — derived once from server time_left_seconds; countdown uses nowMs
  const [irrEndTimeMs, setIrrEndTimeMs]         = useState(null);
  const [irrNowMs, setIrrNowMs]                 = useState(Date.now());

  // Chat sessions
  const [sessions, setSessions]               = useState([]);
  const [activeSession, setActiveSession]     = useState(null);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [messages, setMessages]               = useState([]);
  const [input, setInput]                     = useState("");
  const [sending, setSending]                 = useState(false);
  const [chatErr, setChatErr]                 = useState("");
  const [menuOpenId, setMenuOpenId]           = useState(null);
  const [renamingId, setRenamingId]           = useState(null);
  const [renameValue, setRenameValue]         = useState("");
  const messagesEndRef = useRef(null);

  useEffect(() => {
    loadFarms();
  }, []);

  useEffect(() => {
    if (!selectedFarm) return;
    loadWeather(selectedFarm.id);
    loadCropConfig(selectedFarm.id);
    runIrrigationForFarm(selectedFarm.id);
    runDiseaseForFarm(selectedFarm.id);
    setChatErr("");
    setValveErr("");
    setActiveSession(null);
    setMessages([]);
    setSessions([]);
    setMenuOpenId(null);
    setRenamingId(null);
    loadSessionsForFarm(selectedFarm.id, selectedFarm.name);
  }, [selectedFarm?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    function handleOutsideClick(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // ── Inject keyframes once ─────────────────────────────────────────────────
  useEffect(() => { injectIrrKeyframes(); }, []);

  // ── 1-second tick for irrigation countdown ────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => setIrrNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ── Poll irrigation status every 10 s when a farm is selected ────────────
  const fetchIrrigationStatus = useCallback(async (farmId) => {
    if (!farmId) return;
    try {
      const token = localStorage.getItem("hasad_token") ?? "";
      const res = await fetch(`${BASE_URL}/api/v1/farms/${farmId}/irrigation-status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setIrrigationStatus(data);
      if (data.is_irrigating && data.time_left_seconds != null) {
        setIrrEndTimeMs(Date.now() + data.time_left_seconds * 1000);
      } else {
        setIrrEndTimeMs(null);
      }
    } catch { /* silent — never crash the dashboard */ }
  }, []);

  useEffect(() => {
    if (!selectedFarm?.id) return;
    fetchIrrigationStatus(selectedFarm.id);
    const id = setInterval(() => fetchIrrigationStatus(selectedFarm.id), 10_000);
    return () => clearInterval(id);
  }, [selectedFarm?.id, fetchIrrigationStatus]);

  // ── Data loaders ─────────────────────────────────────────────────────────
  async function loadFarms() {
    try {
      const data = await api.getFarms();
      setFarms(data || []);
      if (data && data.length > 0) {
        const savedId = localStorage.getItem("hasad_active_farm");
        const restored = savedId && data.find(f => f.id === savedId);
        const active = restored || data[0];
        localStorage.setItem("hasad_active_farm", active.id);
        setSelectedFarm(active);
      }
    } catch (e) { console.error(e); }
    finally { setLoadingFarms(false); }
  }

  async function loadWeather(farmId) {
    try { setWeather(await api.getCurrentWeather(farmId)); }
    catch (e) { setWeather(null); }
  }

  async function loadCropConfig(farmId) {
    setCropLoading(true);
    try { setCropConfig(await api.getFarmCrop(farmId)); }
    catch (e) { setCropConfig(null); } // 404 = no crop configured
    finally { setCropLoading(false); }
  }

  async function loadIrrigationHistory(farmId) {
    try {
      const data = await api.getIrrigationHistory(farmId, 1);
      setIrrigation(data && data.length > 0 ? data[0] : null);
    } catch { setIrrigation(null); }
  }

  async function loadDiseaseHistory(farmId) {
    try {
      const data = await api.getDiseaseRiskHistory(farmId, 1);
      setDisease(data && data.length > 0 ? data[0] : null);
    } catch { setDisease(null); }
  }

  async function runIrrigationForFarm(farmId) {
    setRunningIrr(true);
    try {
      const result = await api.calculateIrrigation(farmId);
      setIrrigation(result);
    } catch (e) { console.error(e); }
    finally { setRunningIrr(false); }
  }

  async function runDiseaseForFarm(farmId) {
    setRunningDis(true);
    try {
      const result = await api.calculateDiseaseRisk(farmId);
      setDisease(result);
    } catch (e) { console.error(e); }
    finally { setRunningDis(false); }
  }

  async function runIrrigation() {
    if (!selectedFarm) return;
    await runIrrigationForFarm(selectedFarm.id);
  }

  async function handleToggleIrrigation(targetState) {
    if (!selectedFarm) return;
    setValveErr("");
    // Optimistic update — flip UI immediately so the farmer sees instant feedback
    setIrrigationStatus(prev => prev ? { ...prev, is_irrigating: targetState } : prev);
    if (!targetState) setIrrEndTimeMs(null);
    setTogglingIrr(true);
    try {
      await api.toggleIrrigation(selectedFarm.id, selectedFarm.name, targetState, 15);
      // Sync authoritative state from server after DB write
      await fetchIrrigationStatus(selectedFarm.id);
    } catch (e) {
      // Revert optimistic update and surface the error to the farmer
      setIrrigationStatus(prev => prev ? { ...prev, is_irrigating: !targetState } : prev);
      setValveErr(e?.message || "Valve command failed. Please try again.");
    } finally { setTogglingIrr(false); }
  }

  async function runDisease() {
    if (!selectedFarm) return;
    await runDiseaseForFarm(selectedFarm.id);
  }

  // ── Auto-greet: triggered for farms with no chat history ─────────────────
  async function autoGreetFarm(farmId, farmName) {
    try {
      const s = await api.createChatSession(farmId);
      setSessions([s]);
      setActiveSession(s);
      setMessages([{ id: "__thinking__", role: "thinking" }]);

      const briefingInput = [
        `I just opened ${farmName}. Please fetch my farm's current sensor data,`,
        "analyze the weather conditions, determine if irrigation is needed today,",
        "assess the disease risk, and give me a warm welcome with your full situation",
        "report and recommendations.",
        `\n\n[Active Farm ID: ${farmId}][Active Farm Name: ${farmName}][Current Irrigation Status: IDLE (not irrigating)]`,
      ].join(" ");

      const res = await api.agentChat(farmId, briefingInput, [], s.id);

      setMessages([{
        id: "agent_" + Date.now(),
        role: "assistant",
        content: res.output,
        tools_used: res.tools_used || [],
        created_at: new Date().toISOString(),
      }]);

      setSessions(prev => prev.map(sess =>
        sess.id === s.id
          ? { ...sess, title: "Farm Briefing", updated_at: new Date().toISOString() }
          : sess
      ));
    } catch (e) {
      console.error("Auto-greet failed:", e);
      setMessages([]);
      setActiveSession(null);
    }
  }

  // ── Chat sessions ────────────────────────────────────────────────────────
  async function loadSessionsForFarm(farmId, farmName) {
    setLoadingSessions(true);
    try {
      const data = await api.listChatSessions(farmId);
      setSessions(data || []);
      if (data && data.length > 0) {
        const s = await api.getChatSession(data[0].id);
        setActiveSession(s);
        setMessages(s.messages || []);
      } else {
        // No chat history — agent proactively greets and briefs the farmer
        await autoGreetFarm(farmId, farmName || "your farm");
      }
    } catch (e) { console.error(e); }
    finally { setLoadingSessions(false); }
  }

  async function selectSession(sessionId) {
    if (activeSession?.id === sessionId) return;
    setMenuOpenId(null);
    try {
      const s = await api.getChatSession(sessionId);
      setActiveSession(s);
      setMessages(s.messages || []);
      setChatErr("");
    } catch (e) { console.error(e); }
  }

  async function startNewChat() {
    if (!selectedFarm) return;
    try {
      const s = await api.createChatSession(selectedFarm.id);
      setSessions(prev => [s, ...prev]);
      setActiveSession(s);
      setMessages([]);
      setChatErr("");
    } catch (e) { console.error(e); }
  }

  function startRename(session) {
    setRenamingId(session.id);
    setRenameValue(session.title || "");
    setMenuOpenId(null);
  }

  async function commitRename(sessionId) {
    const title = renameValue.trim();
    setRenamingId(null);
    if (!title) return;
    try {
      const updated = await api.renameChatSession(sessionId, title);
      setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, title: updated.title } : s));
      if (activeSession?.id === sessionId) setActiveSession(a => ({ ...a, title: updated.title }));
    } catch (e) { console.error(e); }
  }

  async function handleDeleteSession(sessionId) {
    setMenuOpenId(null);
    try {
      await api.deleteChatSession(sessionId);
      const next = sessions.filter(s => s.id !== sessionId);
      setSessions(next);
      if (activeSession?.id === sessionId) {
        if (next.length > 0) {
          const s = await api.getChatSession(next[0].id);
          setActiveSession(s);
          setMessages(s.messages || []);
        } else {
          setActiveSession(null);
          setMessages([]);
        }
      }
    } catch (e) { console.error(e); }
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!input.trim() || sending || !activeSession || !selectedFarm) return;
    const text = input.trim();
    setInput("");
    setSending(true);
    setChatErr("");

    // Show user bubble immediately + thinking indicator
    const userBubble = { id: "__opt__", role: "user", content: text, created_at: new Date().toISOString() };
    setMessages(prev => [...prev, userBubble, { id: "__thinking__", role: "thinking" }]);

    // Build conversation history: last 6 messages (3 turns each direction) so the
    // agent can resolve "yes" / "no" back to the action it proposed in a prior turn.
    const history = messages
      .filter(m => (m.role === "user" || m.role === "assistant") && m.content && !m.id?.startsWith("__"))
      .slice(-6)
      .map(m => ({ role: m.role, content: m.content }));

    // Inject live irrigation state so the agent never recommends starting when
    // already running, and stops immediately when asked.
    const irrStatusLabel = irrigationStatus?.is_irrigating
      ? "ACTIVE (currently irrigating)"
      : "IDLE (not irrigating)";

    const agentInput = `${text}\n\n[Active Farm ID: ${selectedFarm.id}][Active Farm Name: ${selectedFarm.name}][Current Irrigation Status: ${irrStatusLabel}]`;

    try {
      const res = await api.agentChat(selectedFarm.id, agentInput, history, activeSession?.id);

      const agentBubble = {
        id: "agent_" + Date.now(),
        role: "assistant",
        content: res.output,
        tools_used: res.tools_used || [],
        created_at: new Date().toISOString(),
      };

      setMessages(prev => {
        const withoutThinking = prev.filter(m => m.id !== "__thinking__");
        // Settle the optimistic user message id
        const settled = withoutThinking.map(m =>
          m.id === "__opt__" ? { ...m, id: "user_" + Date.now() } : m
        );
        return [...settled, agentBubble];
      });

      setSessions(prev => prev.map(s =>
        s.id === activeSession.id
          ? { ...s, title: s.title || text.slice(0, 60), updated_at: new Date().toISOString() }
          : s
      ));

      // Immediately sync irrigation status — the agent may have toggled the valve
      fetchIrrigationStatus(selectedFarm.id);
    } catch (err) {
      setChatErr(err.message);
      setMessages(prev => prev.filter(m => m.id !== "__opt__" && m.id !== "__thinking__"));
    } finally { setSending(false); }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (loadingFarms) return <div style={S.loading}>Loading…</div>;

  return (
    <div style={S.wrap}>
      <PageHeader
        left={<BrandLogo subtitle="Smart Farming System" />}
        right={<>
          {farms.length > 0 && (
            <button style={HBtn.nav} onClick={() => navigate("/farms")}>
              Farm Management
            </button>
          )}
          <div style={HBtn.userBadge}>{user?.full_name?.split(" ")[0] || "Farmer"}</div>
          <button style={HBtn.logout} onClick={logout}>Logout</button>
        </>}
      />

      {farms.length === 0 ? (
        <div style={S.empty}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🌾</div>
          <h2 style={{ margin: "0 0 8px", fontSize: 22, fontWeight: 800 }}>No Farms Yet</h2>
          <p style={{ color: "rgba(0,0,0,0.5)", marginBottom: 24 }}>
            Create your first farm to start using the AI assistant.
          </p>
          <button style={S.primaryBtn} onClick={() => navigate("/farms/new")}>
            Create Farm
          </button>
        </div>
      ) : (
        <div style={S.body}>
          {/* ── Farm selector bar ── */}
          <div style={S.selectorBar}>
            <span style={S.selectorLabel}>Active farm:</span>
            <div ref={dropdownRef} style={{ position: "relative" }}>
              <button
                style={S.selectTrigger}
                onClick={() => setDropdownOpen(o => !o)}
                aria-haspopup="listbox"
                aria-expanded={dropdownOpen}
              >
                <span>{selectedFarm?.name || "Select farm"}</span>
                <svg
                  width="12" height="12" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2.5"
                  strokeLinecap="round" strokeLinejoin="round"
                  style={{ transition: "transform 0.2s", transform: dropdownOpen ? "rotate(180deg)" : "rotate(0deg)", flexShrink: 0 }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              {dropdownOpen && (
                <ul style={S.selectMenu} role="listbox">
                  {farms.map(f => (
                    <li
                      key={f.id}
                      role="option"
                      aria-selected={f.id === selectedFarm?.id}
                      style={{
                        ...S.selectOption,
                        ...(f.id === selectedFarm?.id ? S.selectOptionActive : {}),
                      }}
                      onClick={() => {
                        setSelectedFarm(f);
                        localStorage.setItem("hasad_active_farm", f.id);
                        setDropdownOpen(false);
                      }}
                    >
                      {f.name}
                      {f.id === selectedFarm?.id && (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {selectedFarm && (
              <button
                style={S.editBtn}
                onClick={() => navigate(`/farms/${selectedFarm.id}`)}
              >
                Edit
              </button>
            )}
          </div>

          <div style={S.content}>
            {/* ── Weather strip (above AI, compact horizontal) ── */}
            <div style={S.weatherStrip}>
              <div style={S.weatherStripLocation}>
                <span style={S.weatherStripLabel}>Current Weather</span>
                <span style={S.weatherStripFarm}>{selectedFarm?.name}</span>
              </div>
              {weather ? (
                <div style={S.weatherStripStats}>
                  <WeatherPill icon={<IconTemp />}     label="Temperature" value={weather.temperature_c  != null ? `${Math.round(weather.temperature_c)}°C`           : "—"} />
                  <WeatherPill icon={<IconHumidity />} label="Humidity"    value={weather.humidity_pct   != null ? `${weather.humidity_pct}%`                          : "—"} />
                  <WeatherPill icon={<IconWind />}     label="Wind"        value={weather.wind_speed_mps != null ? `${(weather.wind_speed_mps * 3.6).toFixed(1)} km/h` : "—"} />
                  <WeatherPill icon={<IconRain />}     label="Rain"        value={weather.rainfall_mm    != null ? `${weather.rainfall_mm.toFixed(1)} mm`              : "0 mm"} />
                </div>
              ) : (
                <span style={S.weatherStripEmpty}>No weather data</span>
              )}
            </div>

            {/* ── Crop Config Strip ── */}
            {!cropLoading && (
              <div style={S.cropStrip}>
                <span style={S.cropStripLabel}>Crop</span>
                {cropConfig ? (
                  <div style={S.cropStripStats}>
                    <span style={S.cropPill}>{CROP_LABELS[cropConfig.crop_type] || cropConfig.crop_type}</span>
                    <span style={S.cropPill}>{STAGE_LABELS[cropConfig.crop_stage] || cropConfig.crop_stage}</span>
                    <span style={{ ...S.cropPill, background: cropConfig.kc_value_override ? "#FEF3C7" : "#F0FDF4", color: cropConfig.kc_value_override ? "#92400E" : "#065F46", border: cropConfig.kc_value_override ? "1px solid #FDE68A" : "1px solid rgba(15,118,110,0.15)" }}>
                      Kc = {cropConfig.kc_effective != null ? cropConfig.kc_effective.toFixed(2) : "—"}
                      {cropConfig.kc_value_override ? " (override)" : ""}
                    </span>
                  </div>
                ) : (
                  <span style={S.cropWarning}>
                    No crop configured — irrigation uses default Kc (0.70).{" "}
                    <button style={S.cropConfigLink} onClick={() => navigate("/farms")}>
                      Configure in Farm Management →
                    </button>
                  </span>
                )}
              </div>
            )}

            {/* ── Live Irrigation Status Strip ── */}
            {irrigationStatus && (
              irrigationStatus.is_irrigating ? (() => {
                const timeLeft = irrEndTimeMs
                  ? Math.max(0, Math.floor((irrEndTimeMs - irrNowMs) / 1000))
                  : irrigationStatus.time_left_seconds ?? null;
                const total    = irrigationStatus.total_duration_seconds ?? null;
                const waterLeft = irrEndTimeMs && timeLeft != null
                  ? Math.max(0, Math.floor((timeLeft / 60) * (irrigationStatus.flow_rate_lpm ?? 50)))
                  : irrigationStatus.water_left_liters ?? null;
                const pct = (total && timeLeft != null)
                  ? Math.min(100, Math.round(((total - timeLeft) / total) * 100))
                  : null;
                const almostDone = timeLeft != null && timeLeft > 0 && timeLeft <= 60;
                const noTimer    = timeLeft == null;

                return (
                  <div style={S.irrStrip}>
                    {/* Animated background shimmer */}
                    <div style={S.irrStripShimmer} />

                    {/* Left — pulsing drop icon + labels */}
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                      <div style={{ position: "relative", width: 34, height: 34, flexShrink: 0 }}>
                        <span style={S.irrPingRing} />
                        <div style={S.irrDropCircle}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="#0F766E" stroke="#0F766E"
                            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
                            style={{ animation: "irr-drip 1.6s ease-in-out infinite" }}
                          >
                            <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                          </svg>
                        </div>
                      </div>
                      <div>
                        <p style={S.irrStripLabel}>Active Irrigation</p>
                        <p style={S.irrStripFarm}>{selectedFarm?.name}</p>
                      </div>
                    </div>

                    {/* Divider */}
                    <div style={S.irrDivider} />

                    {/* Center — countdown */}
                    <div style={{ textAlign: "center", flexShrink: 0 }}>
                      <p style={{
                        ...S.irrBigNum,
                        color: almostDone ? "#D97706" : "#0F766E",
                      }}>
                        {noTimer ? "—" : fmtCountdown(timeLeft)}
                      </p>
                      <p style={S.irrMetaLabel}>Time Remaining</p>
                    </div>

                    {/* Divider */}
                    <div style={S.irrDivider} />

                    {/* Right of center — water meter */}
                    <div style={{ textAlign: "center", flexShrink: 0 }}>
                      <p style={{ ...S.irrBigNum, fontSize: 18, color: "#0369A1" }}>
                        {waterLeft != null ? `${waterLeft.toLocaleString()} L` : "—"}
                      </p>
                      <p style={S.irrMetaLabel}>Water Remaining</p>
                    </div>

                    {/* Right — progress bar (grows to fill space) */}
                    {pct != null && (
                      <div style={{ flex: 1, minWidth: 80 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                          <span style={S.irrMetaLabel}>Cycle Progress</span>
                          <span style={{ ...S.irrMetaLabel, fontWeight: 700, color: almostDone ? "#D97706" : "#0F766E" }}>
                            {pct}%
                          </span>
                        </div>
                        <div style={S.irrTrack}>
                          <div style={{
                            ...S.irrFill,
                            width: `${pct}%`,
                            background: almostDone
                              ? "linear-gradient(90deg, #F59E0B, #FBBF24)"
                              : "linear-gradient(90deg, #0F766E, #0EA5E9)",
                            transition: "width 1s linear",
                          }} />
                          <div style={S.irrTrackShimmer} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })() : (
                <div style={S.irrIdleStrip}>
                  {/* Left — static drop icon + labels */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                    <div style={S.irrIdleCircle}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="#94A3B8" stroke="#94A3B8"
                        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
                      >
                        <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                      </svg>
                    </div>
                    <div>
                      <p style={S.irrIdleTopLabel}>Irrigation Status</p>
                      <p style={S.irrIdleFarm}>{selectedFarm?.name}</p>
                    </div>
                  </div>

                  {/* Divider */}
                  <div style={S.irrIdleDivider} />

                  {/* Status badge */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <span style={S.irrIdleDot} />
                    <span style={S.irrIdleBadge}>Idle — Not Active</span>
                  </div>

                  {/* Divider */}
                  <div style={S.irrIdleDivider} />

                  {/* Last recommendation */}
                  <div style={{ flexShrink: 0 }}>
                    <p style={{ ...S.irrIdleTopLabel, marginBottom: 2 }}>Last Recommendation</p>
                    <p style={S.irrIdleValue}>
                      {irrigation?.net_irrigation_mm != null
                        ? `${irrigation.net_irrigation_mm.toFixed(1)} mm needed`
                        : "No data yet"}
                    </p>
                  </div>
                </div>
              )
            )}

            {/* ── AI Assistant Card ── */}
            <div style={S.chatCard}>

              {/* Sidebar */}
              <div style={S.chatSidebar} onClick={() => setMenuOpenId(null)}>
                <div style={S.sidebarTop}>
                  <button style={S.newChatBtn} onClick={startNewChat} disabled={!selectedFarm}>
                    + New Chat
                  </button>
                </div>
                <div style={S.sessionList}>
                  {loadingSessions && <div style={S.noSessions}>Loading…</div>}
                  {!loadingSessions && sessions.length === 0 && (
                    <div style={S.noSessions}>No chats yet</div>
                  )}
                  {sessions.map(s => (
                    <div
                      key={s.id}
                      style={{ ...S.sessionItem, position: "relative", ...(activeSession?.id === s.id ? S.sessionItemActive : {}) }}
                    >
                      {renamingId === s.id ? (
                        <form onSubmit={e => { e.preventDefault(); commitRename(s.id); }} style={{ padding: "2px 0" }}>
                          <input
                            style={S.renameInput}
                            autoFocus
                            value={renameValue}
                            onChange={e => setRenameValue(e.target.value)}
                            onBlur={() => commitRename(s.id)}
                            onKeyDown={e => e.key === "Escape" && setRenamingId(null)}
                            maxLength={60}
                            onClick={e => e.stopPropagation()}
                          />
                        </form>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }} onClick={() => selectSession(s.id)}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={S.sessionTitle}>{s.title || "New conversation"}</div>
                            <div style={S.sessionMeta}>{fmtDate(s.updated_at)}</div>
                          </div>
                          <button
                            style={S.menuDotsBtn}
                            onClick={e => { e.stopPropagation(); setMenuOpenId(menuOpenId === s.id ? null : s.id); }}
                            title="More options"
                          >⋯</button>
                        </div>
                      )}
                      {menuOpenId === s.id && (
                        <div style={S.contextMenu} onClick={e => e.stopPropagation()}>
                          <button style={S.contextMenuItem} onClick={() => startRename(s)}>Rename</button>
                          <button style={{ ...S.contextMenuItem, color: "#DC2626" }} onClick={() => handleDeleteSession(s.id)}>Delete</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Main chat */}
              <div style={S.chatMain}>
                <div style={S.chatCardHead}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={S.headerAvatar}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8V4H8"/><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M6 13h.01"/><path d="M10 13h.01"/></svg>
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13, color: "#0F172A", letterSpacing: "-0.2px" }}>HASAD Agent</div>
                      <div style={{ fontSize: 11, color: "#0F766E", fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10B981", display: "inline-block" }} />
                        {selectedFarm?.name}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={S.messages} className="chat-messages-scroll">
                  {!activeSession ? (
                    <div style={S.chatEmpty}>
                      <div style={S.emptyAvatarRing}><IconBot size={28} /></div>
                      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6, color: "#0F172A" }}>
                        {sessions.length === 0
                          ? `No chats for ${selectedFarm?.name || "this farm"} yet`
                          : "Select a chat from the sidebar"}
                      </div>
                      <div style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", marginBottom: 20 }}>
                        Your AI farming assistant is ready.
                      </div>
                      {sessions.length === 0 && (
                        <button style={S.startChatBtn} onClick={startNewChat}>
                          Start New Chat
                        </button>
                      )}
                    </div>
                  ) : messages.length === 0 ? (
                    <div style={S.chatEmpty}>
                      <div style={S.emptyAvatarRing}><IconBot size={28} /></div>
                      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
                        Ask me about {selectedFarm?.name}
                      </div>
                      <div style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", marginBottom: 20 }}>
                        Irrigation needs, disease risk, weather conditions, and more.
                      </div>
                      <div style={S.chips}>
                        {["How should I irrigate today?", "What's the disease risk?", "Explain current weather"].map(q => (
                          <button key={q} style={S.chip} onClick={() => setInput(q)}>{q}</button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((msg, i) => {

                      // ── Thinking bubble ─────────────────────────────────────
                      if (msg.role === "thinking") return (
                        <div key="__thinking__" style={S.agentRow}>
                          <div style={S.agentAvatar}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8V4H8"/><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M6 13h.01"/><path d="M10 13h.01"/></svg>
                          </div>
                          <div style={S.agentBubble}>
                            <div style={S.agentLabel}>HASAD Agent</div>
                            <div style={S.thinkingRow}>
                              {[0, 160, 320].map(d => (
                                <span key={d} style={{ ...S.thinkingDot, animationDelay: `${d}ms` }} />
                              ))}
                              <span style={S.thinkingLabel}>Analyzing your farm…</span>
                            </div>
                          </div>
                        </div>
                      );

                      // ── Agent bubble ────────────────────────────────────────
                      if (msg.role === "assistant") return (
                        <div key={msg.id || i} style={S.agentRow}>
                          <div style={S.agentAvatar}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8V4H8"/><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M6 13h.01"/><path d="M10 13h.01"/></svg>
                          </div>
                          <div style={S.agentBubble}>
                            <div style={S.agentLabel}>
                              HASAD Agent
                              {msg.created_at && (
                                <span style={S.bubbleTime}>{fmtTime(new Date(msg.created_at).getTime())}</span>
                              )}
                            </div>
                            <div style={S.msgText}>{renderMarkdown(msg.content)}</div>

                            {msg.tools_used?.length > 0 && (
                              <div style={S.toolBadges}>
                                {msg.tools_used.map(label => {
                                  const c = TOOL_BADGE_COLORS[label] || { bg: "#F0FDF4", border: "rgba(15,118,110,0.25)", color: "#065F46" };
                                  return (
                                    <span key={label} style={{ ...S.toolBadge, background: c.bg, borderColor: c.border, color: c.color }}>
                                      <span style={{ fontSize: 13 }}>{TOOL_BADGE_ICONS[label] || "🔧"}</span>
                                      {label}
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            {msg.citations_json?.sources?.length > 0 && (
                              <div style={S.sources}>
                                {msg.citations_json.sources.map(src => (
                                  <span key={src} style={S.sourceTag}>{src}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );

                      // ── User bubble ─────────────────────────────────────────
                      return (
                        <div key={msg.id || i} style={S.userRow}>
                          <div style={S.userBubble}>
                            <div style={S.userLabel}>
                              You
                              {msg.created_at && (
                                <span style={S.bubbleTimeUser}>{fmtTime(new Date(msg.created_at).getTime())}</span>
                              )}
                            </div>
                            <div style={S.userMsgText}>{msg.content}</div>
                          </div>
                          <div style={S.userAvatar}>
                            {(user?.full_name?.[0] || "U").toUpperCase()}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {chatErr && <div style={S.chatErrBox}>{chatErr}</div>}

                <form style={S.inputRow} onSubmit={handleSend}>
                  <div style={S.inputWrap}>
                    <svg style={{ flexShrink: 0, opacity: 0.4 }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0F766E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    <input
                      style={S.chatInput}
                      type="text"
                      placeholder={activeSession ? "Ask about irrigation, disease risk, weather…" : "Start a new chat first"}
                      value={input}
                      onChange={e => setInput(e.target.value)}
                      disabled={sending || !activeSession || !selectedFarm}
                      maxLength={2000}
                    />
                    <button style={{
                      ...S.sendBtn,
                      ...((!input.trim() || !activeSession || !selectedFarm) ? { opacity: 0.5 } : {})
                    }} type="submit" disabled={sending || !input.trim() || !activeSession || !selectedFarm}>
                      {sending ? <div style={S.spinner} /> : <IconSend />}
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* ── Three bottom cards: Calculate Irrigation | Irrigation Control | Disease Risk ── */}
            <div style={S.dataRow}>
              {/* Calculate Irrigation */}
              <div style={S.dataCard}>
                <div style={S.dataCardHead}>
                  <span style={S.dataCardTitle}>Calculate Irrigation</span>
                  {irrigation && (
                    <button style={S.refreshBtn} onClick={runIrrigation} disabled={runningIrr} title="Recalculate">
                      {runningIrr ? "…" : "↻"}
                    </button>
                  )}
                </div>
                {irrigation ? (
                  <>
                    <div style={S.recLine}>
                      <span style={S.recLabel}>Net Irrigation</span>
                      <span style={S.recValue}>
                        {irrigation.net_irrigation_mm != null ? `${irrigation.net_irrigation_mm.toFixed(1)} mm` : "—"}
                      </span>
                    </div>
                    {irrigation.recommendation_text && (
                      <div style={S.recNote}>{irrigation.recommendation_text}</div>
                    )}
                    <button style={S.viewMore} onClick={() => navigate(`/farms/${selectedFarm.id}/irrigation`)}>
                      More details →
                    </button>
                  </>
                ) : (
                  <div style={S.firstTimeState}>
                    <div style={S.firstTimeText}>No irrigation data yet for this farm.</div>
                    <button style={S.calcBtn} onClick={runIrrigation} disabled={runningIrr}>
                      {runningIrr ? "Calculating…" : "Calculate"}
                    </button>
                  </div>
                )}
              </div>

              {/* Manual Valve Control */}
              <div style={S.valveCard}>
                {/* Header row */}
                <div style={S.dataCardHead}>
                  <span style={S.dataCardTitle}>Manual Valve Control</span>
                  {/* Live status badge */}
                  {irrigationStatus ? (
                    <span style={{
                      display: "inline-flex", alignItems: "center", gap: 5,
                      padding: "3px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700,
                      background: irrigationStatus.is_irrigating ? "#DCFCE7" : "#F1F5F9",
                      color:      irrigationStatus.is_irrigating ? "#15803D" : "#64748B",
                      border:     irrigationStatus.is_irrigating ? "1px solid #86EFAC" : "1px solid #E2E8F0",
                    }}>
                      <span style={{
                        display: "inline-block", width: 6, height: 6, borderRadius: "50%",
                        background: irrigationStatus.is_irrigating ? "#16A34A" : "#94A3B8",
                        animation:  irrigationStatus.is_irrigating ? "valve-dot-blink 1.6s ease-in-out infinite" : "none",
                      }} />
                      {irrigationStatus.is_irrigating ? "Active" : "Idle"}
                    </span>
                  ) : (
                    <span style={{ fontSize: 11, color: "#94A3B8", fontStyle: "italic" }}>—</span>
                  )}
                </div>

                {/* Button pair */}
                <div style={S.valveBtnRow}>
                  {/* ── Turn On ── */}
                  <button
                    style={{
                      ...S.valveBtnBase,
                      flex: 1,
                      background: irrigationStatus?.is_irrigating
                        ? "linear-gradient(135deg, #0F766E 0%, #0EA5E9 100%)"
                        : "linear-gradient(135deg, #0F766E 0%, #0EA5E9 100%)",
                      color: "white",
                      border: "none",
                      opacity: togglingIrr ? 0.65 : irrigationStatus?.is_irrigating ? 1 : 0.92,
                      animation: irrigationStatus?.is_irrigating ? "valve-on-pulse 2s ease-in-out infinite" : "none",
                      boxShadow: irrigationStatus?.is_irrigating
                        ? "0 4px 14px rgba(15,118,110,0.45)"
                        : "0 2px 8px rgba(15,118,110,0.20)",
                      cursor: (togglingIrr || irrigationStatus?.is_irrigating) ? "not-allowed" : "pointer",
                    }}
                    onClick={() => handleToggleIrrigation(true)}
                    disabled={togglingIrr || irrigationStatus?.is_irrigating || !irrigationStatus}
                    title="Open valves and start irrigation cycle"
                  >
                    <span style={S.valveBtnIcon}>
                      {/* Droplet icon */}
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                        <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                      </svg>
                    </span>
                    <span style={S.valveBtnLabel}>
                      {togglingIrr && irrigationStatus?.is_irrigating === false
                        ? "Starting…"
                        : "Turn On"}
                    </span>
                    {irrigationStatus?.is_irrigating && (
                      <span style={S.valveActivePip} />
                    )}
                  </button>

                  {/* ── Turn Off ── */}
                  <button
                    style={{
                      ...S.valveBtnBase,
                      flex: 1,
                      background:   irrigationStatus?.is_irrigating ? "#FEF2F2" : "transparent",
                      color:        irrigationStatus?.is_irrigating ? "#B91C1C" : "#94A3B8",
                      border:       irrigationStatus?.is_irrigating ? "1.5px solid #FCA5A5" : "1.5px solid #E2E8F0",
                      boxShadow:    irrigationStatus?.is_irrigating ? "0 2px 8px rgba(185,28,28,0.12)" : "none",
                      cursor: (togglingIrr || !irrigationStatus?.is_irrigating) ? "not-allowed" : "pointer",
                      opacity: togglingIrr ? 0.65 : !irrigationStatus?.is_irrigating ? 0.45 : 1,
                    }}
                    onClick={() => handleToggleIrrigation(false)}
                    disabled={togglingIrr || !irrigationStatus?.is_irrigating || !irrigationStatus}
                    title="Close valves and stop irrigation cycle"
                  >
                    <span style={S.valveBtnIcon}>
                      {/* Stop / power icon */}
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <line x1="12" y1="8" x2="12" y2="12" />
                        <line x1="12" y1="15.5" x2="12" y2="16" />
                      </svg>
                    </span>
                    <span style={S.valveBtnLabel}>
                      {togglingIrr && irrigationStatus?.is_irrigating === true
                        ? "Stopping…"
                        : "Turn Off"}
                    </span>
                  </button>
                </div>

                {/* Error feedback */}
                {valveErr && (
                  <p style={S.valveErrNote}>{valveErr}</p>
                )}

                {/* Footer note */}
                <p style={S.valveFootNote}>
                  {irrigationStatus?.is_irrigating
                    ? "Valves open — auto-shutoff active"
                    : "15 min auto-shutoff when started"}
                </p>
              </div>

              {/* Disease Risk */}
              <div style={S.dataCard}>
                <div style={S.dataCardHead}>
                  <span style={S.dataCardTitle}>Disease Risk</span>
                  {disease && (
                    <button style={S.refreshBtn} onClick={runDisease} disabled={runningDis} title="Recalculate">
                      {runningDis ? "…" : "↻"}
                    </button>
                  )}
                </div>
                {disease ? (
                  <>
                    <RiskBadge level={disease.risk_level} />
                    {disease.explanation_text && (
                      <div style={S.recNote}>{disease.explanation_text}</div>
                    )}
                    <button style={S.viewMore} onClick={() => navigate(`/farms/${selectedFarm.id}/disease`)}>
                      More details →
                    </button>
                  </>
                ) : (
                  <div style={S.firstTimeState}>
                    <div style={S.firstTimeText}>No disease risk data yet for this farm.</div>
                    <button style={S.calcBtn} onClick={runDisease} disabled={runningDis}>
                      {runningDis ? "Predicting…" : "Predict"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Helpers ───────────────────────────────────────────────────────────────
function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const isToday = d.toDateString() === new Date().toDateString();
  return isToday
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " · " +
      d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const isToday = d.toDateString() === new Date().toDateString();
  return isToday
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function WeatherPill({ icon, label, value }) {
  return (
    <div style={S.weatherPill}>
      <span style={S.weatherPillIcon}>{icon}</span>
      <span style={S.weatherPillLabel}>{label}</span>
      <span style={S.weatherPillValue}>{value}</span>
    </div>
  );
}

function RiskBadge({ level }) {
  const cfg = {
    low:    { bg: "#DCFCE7", color: "#16A34A", text: "Low Risk" },
    medium: { bg: "#FEF9C3", color: "#CA8A04", text: "Medium Risk" },
    high:   { bg: "#FEE2E2", color: "#DC2626", text: "High Risk" },
  };
  const c = cfg[level?.toLowerCase()] || cfg.medium;
  return <span style={{ ...S.badge, background: c.bg, color: c.color }}>{c.text}</span>;
}

function Placeholder({ children }) {
  return <div style={S.placeholder}>{children}</div>;
}

// ─── Styles ────────────────────────────────────────────────────────────────
const S = {
  wrap:    { minHeight: "100vh", background: "#F8FAFC", display: "flex", flexDirection: "column" },
  loading: { minHeight: "100vh", display: "grid", placeItems: "center", fontSize: 16, color: "rgba(0,0,0,0.4)" },


  empty:      { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 40 },
  primaryBtn: { padding: "12px 28px", borderRadius: 10, border: 0, background: "#0F766E", color: "white", fontWeight: 700, fontSize: 14, cursor: "pointer" },

  body: { flex: 1, display: "flex", flexDirection: "column", height: "calc(100vh - 64px)", overflow: "hidden" },

  selectorBar:   { padding: "10px 20px", borderBottom: "1px solid rgba(0,0,0,0.06)", display: "flex", alignItems: "center", gap: 10, background: "white", flexShrink: 0 },
  selectorLabel: { fontSize: 13, fontWeight: 600, color: "rgba(0,0,0,0.5)" },
  selectTrigger: { display: "flex", alignItems: "center", gap: 8, border: "1px solid rgba(0,0,0,0.12)", borderRadius: 8, padding: "6px 12px", fontSize: 13, fontWeight: 600, background: "white", cursor: "pointer", outline: "none", color: "#0F172A", minWidth: 140, justifyContent: "space-between" },
  selectMenu:    { position: "absolute", top: "calc(100% + 6px)", left: 0, minWidth: "100%", background: "white", borderRadius: 10, border: "1px solid rgba(0,0,0,0.08)", boxShadow: "0 8px 24px rgba(0,0,0,0.10)", zIndex: 100, listStyle: "none", margin: 0, padding: "4px 0", overflow: "hidden" },
  selectOption:  { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 14px", fontSize: 13, fontWeight: 500, cursor: "pointer", color: "#0F172A", transition: "background 0.12s" },
  selectOptionActive: { background: "#F0FDF4", color: "#0F766E", fontWeight: 700 },
  editBtn:       { padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(15,118,110,0.3)", background: "#F0FDF4", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#0F766E" },

  content: { flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column", gap: 10, padding: "12px 20px 12px" },

  // Weather strip
  weatherStrip: {
    display: "flex", alignItems: "center", gap: 16, flexShrink: 0,
    background: "white", border: "1px solid rgba(0,0,0,0.07)", borderRadius: 10,
    padding: "8px 16px",
  },
  weatherStripLocation: { display: "flex", flexDirection: "column", gap: 1, flexShrink: 0 },
  weatherStripLabel: { fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" },
  weatherStripFarm:  { fontSize: 13, fontWeight: 700, color: "#0F172A", whiteSpace: "nowrap" },
  weatherStripStats: { display: "flex", gap: 6, flexWrap: "wrap" },
  weatherStripEmpty: { fontSize: 12, color: "rgba(0,0,0,0.4)", fontStyle: "italic" },
  weatherPill:       { display: "flex", alignItems: "center", gap: 5, padding: "4px 10px", background: "#F8FAFC", borderRadius: 20, border: "1px solid rgba(0,0,0,0.07)" },
  weatherPillIcon:   { color: "#0F766E", display: "flex", alignItems: "center" },
  weatherPillLabel:  { fontSize: 11, color: "rgba(0,0,0,0.45)", fontWeight: 600 },
  weatherPillValue:  { fontSize: 13, fontWeight: 700, color: "#0F172A" },

  // AI Chat Card
  chatCard: { flex: 1, minHeight: 0, background: "white", border: "1px solid rgba(0,0,0,0.08)", borderRadius: 12, display: "flex", flexDirection: "row", overflow: "hidden" },

  // Sidebar
  chatSidebar:       { width: 200, borderRight: "1px solid rgba(0,0,0,0.06)", display: "flex", flexDirection: "column", flexShrink: 0, background: "#FAFAFA" },
  sidebarTop:        { padding: 10, borderBottom: "1px solid rgba(0,0,0,0.06)", flexShrink: 0 },
  newChatBtn:        { width: "100%", padding: "7px 10px", borderRadius: 8, border: "1px dashed rgba(15,118,110,0.4)", background: "transparent", color: "#0F766E", fontWeight: 700, fontSize: 12, cursor: "pointer" },
  sessionList:       { flex: 1, overflowY: "auto", padding: "6px 0" },
  sessionItem:       { padding: "8px 8px", cursor: "pointer", borderRadius: 6, margin: "1px 6px" },
  sessionItemActive: { background: "#F0FDF4" },
  sessionTitle:      { fontSize: 12, fontWeight: 600, color: "#0F172A", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  sessionMeta:       { fontSize: 10, color: "rgba(0,0,0,0.35)", marginTop: 2 },
  noSessions:        { fontSize: 11, color: "rgba(0,0,0,0.35)", textAlign: "center", padding: "20px 10px", fontStyle: "italic" },
  menuDotsBtn:       { background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "rgba(0,0,0,0.4)", padding: "0 2px", lineHeight: 1, flexShrink: 0 },
  contextMenu:       { position: "absolute", right: 6, top: "100%", background: "white", border: "1px solid rgba(0,0,0,0.1)", borderRadius: 8, boxShadow: "0 4px 16px rgba(0,0,0,0.12)", zIndex: 200, minWidth: 110, padding: "4px 0", overflow: "hidden" },
  contextMenuItem:   { display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "8px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer", color: "#0F172A" },
  renameInput:       { width: "100%", fontSize: 12, fontWeight: 600, border: "1px solid rgba(15,118,110,0.4)", borderRadius: 6, padding: "4px 8px", outline: "none", background: "white", boxSizing: "border-box" },
  startChatBtn:      { padding: "10px 28px", borderRadius: 24, border: 0, background: "linear-gradient(135deg,#0F766E,#14B8A6)", color: "white", fontWeight: 700, fontSize: 14, cursor: "pointer", boxShadow: "0 4px 14px rgba(15,118,110,0.35)" },

  // Chat main
  chatMain:    { flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
  chatCardHead: { padding: "11px 16px", borderBottom: "1px solid rgba(0,0,0,0.06)", background: "white", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 },
  headerAvatar: { width: 32, height: 32, borderRadius: "50%", background: "linear-gradient(135deg,#0F766E,#14B8A6)", display: "grid", placeItems: "center", color: "white", flexShrink: 0 },

  messages:  { flex: 1, minHeight: 0, maxHeight: "60vh", overflowY: "auto", padding: "20px 20px 12px", display: "flex", flexDirection: "column", gap: 18, background: "#F8FAFC" },

  // Empty state
  chatEmpty:      { margin: "auto", textAlign: "center", maxWidth: 380, padding: "28px 0" },
  emptyAvatarRing:{ width: 60, height: 60, borderRadius: "50%", background: "linear-gradient(135deg,#0F766E,#14B8A6)", display: "grid", placeItems: "center", margin: "0 auto 16px", color: "white", boxShadow: "0 4px 16px rgba(15,118,110,0.25)", animation: "avatar-glow 3s ease-in-out infinite" },
  chips:          { display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  chip:           { padding: "8px 16px", borderRadius: 20, border: "1px solid rgba(15,118,110,0.2)", background: "white", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#0F766E", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" },

  // Agent message row
  agentRow:    { display: "flex", gap: 10, alignItems: "flex-start", animation: "chat-bubble-in 0.25s ease-out" },
  agentAvatar: { width: 32, height: 32, borderRadius: "50%", background: "linear-gradient(135deg,#0F766E,#14B8A6)", display: "grid", placeItems: "center", color: "white", flexShrink: 0, boxShadow: "0 2px 8px rgba(15,118,110,0.3)" },
  agentBubble: { maxWidth: "80%", background: "white", borderRadius: "4px 18px 18px 18px", padding: "13px 17px 11px", border: "1px solid rgba(15,118,110,0.1)", boxShadow: "0 2px 12px rgba(0,0,0,0.07)" },
  agentLabel:  { fontSize: 11, fontWeight: 800, color: "#0F766E", letterSpacing: "0.3px", marginBottom: 7, display: "flex", alignItems: "center", gap: 8 },

  // User message row
  userRow:    { display: "flex", gap: 10, alignItems: "flex-start", flexDirection: "row-reverse", animation: "chat-bubble-in 0.2s ease-out" },
  userAvatar: { width: 32, height: 32, borderRadius: "50%", background: "#0F172A", display: "grid", placeItems: "center", color: "white", flexShrink: 0, fontSize: 13, fontWeight: 800 },
  userBubble: { maxWidth: "72%", background: "linear-gradient(135deg,#0F766E,#0D9488)", borderRadius: "18px 4px 18px 18px", padding: "13px 17px 11px", boxShadow: "0 4px 14px rgba(15,118,110,0.25)" },
  userLabel:  { fontSize: 11, fontWeight: 800, color: "rgba(255,255,255,0.75)", letterSpacing: "0.3px", marginBottom: 6, display: "flex", alignItems: "center", gap: 8 },
  userMsgText:{ fontSize: 14, lineHeight: 1.65, color: "white", fontWeight: 500 },

  msgText:      { fontSize: 14, lineHeight: 1.65, color: "#1E293B", fontWeight: 400 },
  bubbleTime:   { fontSize: 10, color: "rgba(0,0,0,0.3)", fontWeight: 500, marginLeft: "auto" },
  bubbleTimeUser:{ fontSize: 10, color: "rgba(255,255,255,0.5)", fontWeight: 500, marginLeft: "auto" },

  sources:   { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" },
  sourceTag: { padding: "3px 9px", borderRadius: 10, background: "#F1F5F9", border: "1px solid rgba(0,0,0,0.07)", fontSize: 11, fontWeight: 700, color: "#334155" },

  // Thinking animation
  thinkingRow:   { display: "flex", alignItems: "center", gap: 5, padding: "4px 0" },
  thinkingDot:   { display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "linear-gradient(135deg,#0F766E,#14B8A6)", animation: "chat-dot-wave 1.3s ease-in-out infinite" },
  thinkingLabel: { fontSize: 12, color: "#64748B", fontWeight: 600, marginLeft: 6, fontStyle: "italic" },

  // Tool badges
  toolBadges: { display: "flex", gap: 5, marginTop: 11, flexWrap: "wrap" },
  toolBadge:  { display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 11px", borderRadius: 20, border: "1px solid", fontSize: 11, fontWeight: 700, animation: "badge-pop 0.2s ease-out" },

  chatErrBox: { margin: "0 16px 8px", padding: "10px 14px", background: "#FEF2F2", color: "#B91C1C", borderRadius: 8, fontSize: 13, fontWeight: 600, flexShrink: 0 },

  // Input
  inputRow:  { padding: "10px 14px", borderTop: "1px solid rgba(0,0,0,0.06)", background: "white", flexShrink: 0 },
  inputWrap: { display: "flex", alignItems: "center", gap: 10, background: "#F1F5F9", borderRadius: 28, padding: "6px 6px 6px 14px", border: "1px solid rgba(0,0,0,0.08)", transition: "border-color 0.15s" },
  chatInput: { flex: 1, border: "none", outline: "none", background: "transparent", fontSize: 14, fontWeight: 500, color: "#0F172A" },
  sendBtn:   { padding: "9px 13px", borderRadius: 22, border: 0, background: "linear-gradient(135deg,#0F766E,#14B8A6)", color: "white", cursor: "pointer", display: "grid", placeItems: "center", minWidth: 40, boxShadow: "0 2px 8px rgba(15,118,110,0.3)", flexShrink: 0 },
  spinner:   { width: 15, height: 15, border: "2px solid rgba(255,255,255,0.3)", borderTop: "2px solid white", borderRadius: "50%", animation: "spin 0.8s linear infinite" },

  // Two data cards (bottom row)
  dataRow: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, flexShrink: 0 },
  dataCard: { background: "white", border: "1px solid rgba(0,0,0,0.08)", borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 8 },
  dataCardHead:  { display: "flex", justifyContent: "space-between", alignItems: "center" },
  dataCardTitle: { fontSize: 12, fontWeight: 700, color: "rgba(0,0,0,0.5)", textTransform: "uppercase", letterSpacing: "0.5px" },
  refreshBtn:    { background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "#0F766E", fontWeight: 700, padding: "2px 6px", borderRadius: 6 },

  recLine:  { display: "flex", justifyContent: "space-between", alignItems: "center" },
  recLabel: { fontSize: 12, color: "rgba(0,0,0,0.5)", fontWeight: 600 },
  recValue: { fontSize: 16, fontWeight: 700, color: "#0F172A" },
  recNote:  { fontSize: 12, color: "rgba(0,0,0,0.55)", lineHeight: 1.5 },

  badge:       { display: "inline-block", padding: "4px 12px", borderRadius: 12, fontSize: 12, fontWeight: 700 },
  placeholder: { fontSize: 12, color: "rgba(0,0,0,0.4)", fontStyle: "italic" },
  viewMore:    { marginTop: "auto", background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#0F766E", textAlign: "left" },

  firstTimeState: { display: "flex", flexDirection: "column", gap: 10, flex: 1 },
  firstTimeText:  { fontSize: 12, color: "rgba(0,0,0,0.4)", fontStyle: "italic" },
  calcBtn:        { alignSelf: "flex-start", padding: "7px 16px", borderRadius: 8, border: 0, cursor: "pointer", background: "#0F766E", color: "white", fontWeight: 700, fontSize: 13 },

  // ── Live irrigation status strip ───────────────────────────────────────────
  irrStrip: {
    position: "relative", overflow: "hidden",
    display: "flex", alignItems: "center", gap: 16, flexShrink: 0,
    background: "linear-gradient(135deg, #F0FDF4 0%, #E0F2FE 100%)",
    border: "1.5px solid #BBF7D0",
    borderRadius: 12, padding: "10px 16px",
    boxShadow: "0 2px 12px rgba(15,118,110,0.10), inset 0 1px 0 rgba(255,255,255,0.7)",
  },
  irrStripShimmer: {
    position: "absolute", inset: 0, pointerEvents: "none",
    background: "linear-gradient(90deg, transparent 30%, rgba(255,255,255,0.45) 50%, transparent 70%)",
    animation: "irr-shine 4s linear infinite",
  },
  irrPingRing: {
    position: "absolute", inset: 0, borderRadius: "50%",
    background: "rgba(15,118,110,0.2)",
    animation: "irr-ping 1.8s ease-out infinite",
  },
  irrDropCircle: {
    position: "relative", width: 34, height: 34, borderRadius: "50%",
    background: "white", border: "1.5px solid rgba(15,118,110,0.3)",
    boxShadow: "0 2px 8px rgba(15,118,110,0.12)",
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  irrStripLabel: {
    margin: 0, fontSize: 9, fontWeight: 700,
    color: "#0F766E", letterSpacing: "0.1em", textTransform: "uppercase",
  },
  irrStripFarm: {
    margin: 0, fontSize: 13, fontWeight: 800, color: "#0F172A", marginTop: 1,
  },
  irrDivider: {
    width: 1, height: 32, background: "rgba(15,118,110,0.15)", flexShrink: 0,
  },
  irrBigNum: {
    margin: 0, fontSize: 22, fontWeight: 900, letterSpacing: "-1px", lineHeight: 1,
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  irrMetaLabel: {
    margin: "3px 0 0", fontSize: 10, fontWeight: 500,
    color: "rgba(0,0,0,0.4)", letterSpacing: "0.02em",
  },
  irrTrack: {
    position: "relative", height: 7, borderRadius: 99,
    background: "rgba(15,118,110,0.12)", overflow: "hidden",
  },
  irrFill: {
    position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 99,
  },
  irrTrackShimmer: {
    position: "absolute", top: 0, bottom: 0, width: "25%",
    background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.6), transparent)",
    animation: "irr-shine 2.5s linear infinite",
    pointerEvents: "none",
  },

  // Manual Valve Control card
  valveCard: {
    background: "white",
    border: "1px solid rgba(0,0,0,0.08)",
    borderRadius: 12,
    padding: "14px 16px",
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  valveBtnRow: {
    display: "flex",
    gap: 8,
  },
  valveBtnBase: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    padding: "11px 10px",
    borderRadius: 10,
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: "0.01em",
    transition: "all 0.2s ease",
    position: "relative",
    overflow: "hidden",
  },
  valveBtnIcon: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
  },
  valveBtnLabel: {
    whiteSpace: "nowrap",
  },
  valveActivePip: {
    position: "absolute",
    top: 6,
    right: 7,
    width: 6,
    height: 6,
    borderRadius: "50%",
    background: "#86EFAC",
    boxShadow: "0 0 5px rgba(134,239,172,0.8)",
  },
  valveFootNote: {
    margin: 0,
    fontSize: 11,
    color: "#94A3B8",
    fontWeight: 500,
  },
  valveErrNote: {
    margin: 0,
    fontSize: 11,
    fontWeight: 600,
    color: "#B91C1C",
    background: "#FEF2F2",
    border: "1px solid #FECACA",
    borderRadius: 6,
    padding: "5px 10px",
  },

  // Idle irrigation strip
  irrIdleStrip: {
    display: "flex", alignItems: "center", gap: 16, flexShrink: 0,
    background: "#F8FAFC",
    border: "1.5px solid #E2E8F0",
    borderRadius: 12, padding: "10px 16px",
  },
  irrIdleCircle: {
    width: 34, height: 34, borderRadius: "50%",
    background: "white", border: "1.5px solid #E2E8F0",
    display: "flex", alignItems: "center", justifyContent: "center",
    flexShrink: 0,
  },
  irrIdleTopLabel: {
    margin: 0, fontSize: 9, fontWeight: 700,
    color: "#94A3B8", letterSpacing: "0.1em", textTransform: "uppercase",
  },
  irrIdleFarm: {
    margin: 0, fontSize: 13, fontWeight: 800, color: "#0F172A", marginTop: 1,
  },
  irrIdleDivider: {
    width: 1, height: 28, background: "#E2E8F0", flexShrink: 0,
  },
  irrIdleDot: {
    display: "inline-block", width: 8, height: 8, borderRadius: "50%",
    background: "#CBD5E1", flexShrink: 0,
  },
  irrIdleBadge: {
    fontSize: 13, fontWeight: 700, color: "#64748B",
  },
  irrIdleValue: {
    margin: 0, fontSize: 13, fontWeight: 700, color: "#0F172A",
  },

  // Crop strip
  cropStrip:      { display: "flex", alignItems: "center", gap: 12, flexShrink: 0, background: "white", border: "1px solid rgba(0,0,0,0.07)", borderRadius: 10, padding: "7px 16px" },
  cropStripLabel: { fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap", flexShrink: 0 },
  cropStripStats: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" },
  cropPill:       { padding: "3px 10px", background: "#F0FDF4", border: "1px solid rgba(15,118,110,0.15)", borderRadius: 20, fontSize: 12, fontWeight: 600, color: "#065F46" },
  cropWarning:    { fontSize: 12, color: "#92400E", fontWeight: 600, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  cropConfigLink: { background: "none", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700, color: "#0F766E", padding: 0, textDecoration: "underline" },
};
