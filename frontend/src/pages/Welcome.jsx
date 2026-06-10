import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import logo from "../assets/hasad-logo.png";

// ─── SVG Icons ────────────────────────────────────────────────────────────────
const IconBot = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" />
    <rect x="3" y="8" width="18" height="13" rx="2" />
    <path d="M6 13h.01M10 13h.01M14 13h.01" />
  </svg>
);
const IconDrop = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
  </svg>
);
const IconShield = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);
const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
    stroke="#0F766E" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

// ─── Data ─────────────────────────────────────────────────────────────────────
const STATS = [
  { value: "90%", label: "Water Efficiency" },
  { value: "FAO-56", label: "Industry Standard" },
  { value: "Real-time", label: "AI Analysis" },
];

const FEATURES = [
  {
    Icon: IconBot,
    title: "AI Assistant",
    description:
      "Grounded agricultural advice tailored to your specific farm, crops, and local conditions.",
    bullets: ["24/7 availability", "Farm-aware context", "Executes irrigation with your consent"],
  },
  {
    Icon: IconDrop,
    title: "Precision Irrigation",
    description:
      "Scientific water recommendations derived from the FAO-56 Penman-Monteith evapotranspiration model.",
    bullets: ["Crop coefficient (Kc) aware", "Weather-adjusted ET₀", "Explainable outputs"],
  },
  {
    Icon: IconShield,
    title: "Disease Prediction",
    description:
      "Proactive risk assessments powered by real-time weather data to protect your yield before damage occurs.",
    bullets: ["Trained disease risk model", "Early-warning alerts", "Actionable guidance"],
  },
];

const STEPS = [
  { n: "1", title: "Register", sub: "Create your account in seconds" },
  { n: "2", title: "Map Farm", sub: "Enter coordinates and farm area" },
  { n: "3", title: "Configure Crop", sub: "Select variety and growth stage" },
  { n: "4", title: "Start Monitoring", sub: "Get live insights and recommendations" },
];

// ─── Component ────────────────────────────────────────────────────────────────
export default function Welcome() {
  const navigate = useNavigate();
  const { isAuthenticated, authChecked } = useAuth();
  const [ctaHover, setCtaHover] = useState(false);

  useEffect(() => {
    if (authChecked && isAuthenticated) {
      navigate("/dashboard", { replace: true });
    }
  }, [authChecked, isAuthenticated, navigate]);

  if (!authChecked || isAuthenticated) return null;

  return (
    <div style={S.page}>

      {/* ── Sticky Navbar ──────────────────────────────────────────────────── */}
      <nav style={S.nav}>
        <div style={S.navInner}>
          <div style={S.navBrand}>
            <img src={logo} alt="HASAD" style={S.navLogo} />
            <span style={S.navName}>HASAD</span>
          </div>
          <button
            style={S.navCta}
            onClick={() => navigate("/auth")}
          >
            Get Started
          </button>
        </div>
      </nav>

      {/* ── Hero ───────────────────────────────────────────────────────────── */}
      <section style={S.hero}>
        <div style={S.heroBadge}>
          <span style={S.badgeDot} />
          Precision Agriculture Platform
        </div>

        <h1 style={S.heroTitle}>
          HASAD: Smart Farming,
          <br />
          <span style={S.heroAccent}>Grounded Intelligence.</span>
        </h1>

        <p style={S.heroSub}>
          Empowering Jordanian farmers with precision agriculture
          and software‑defined intelligence.
        </p>

        <button
          style={{ ...S.heroCta, ...(ctaHover ? S.heroCtaHover : {}) }}
          onMouseEnter={() => setCtaHover(true)}
          onMouseLeave={() => setCtaHover(false)}
          onClick={() => navigate("/auth")}
        >
          Get Started →
        </button>

        {/* Stats strip */}
        <div style={S.statsBar}>
          {STATS.map((s, i) => (
            <div key={s.value} style={S.statItem}>
              {i > 0 && <div style={S.statDivider} />}
              <span style={S.statValue}>{s.value}</span>
              <span style={S.statLabel}>{s.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Feature Grid ───────────────────────────────────────────────────── */}
      <section style={S.section}>
        <div style={S.sectionInner}>
          <p style={S.sectionEyebrow}>What HASAD Does</p>
          <h2 style={S.sectionTitle}>Everything your farm needs, in one platform.</h2>

          <div style={S.grid}>
            {FEATURES.map(({ Icon, title, description, bullets }) => (
              <div key={title} style={S.card}>
                <div style={S.cardIconWrap}>
                  <Icon />
                </div>
                <h3 style={S.cardTitle}>{title}</h3>
                <p style={S.cardDesc}>{description}</p>
                <ul style={S.bulletList}>
                  {bullets.map((b) => (
                    <li key={b} style={S.bulletItem}>
                      <IconCheck />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Process Steps ──────────────────────────────────────────────────── */}
      <section style={S.processSection}>
        <div style={S.sectionInner}>
          <p style={S.sectionEyebrow}>Getting Started</p>
          <h2 style={S.sectionTitle}>Up and running in four steps.</h2>

          <div style={S.steps}>
            {STEPS.map((step, i) => (
              <div key={step.n} style={S.stepWrapper}>
                <div style={S.step}>
                  <div style={S.stepNum}>{step.n}</div>
                  <div style={S.stepTitle}>{step.title}</div>
                  <div style={S.stepSub}>{step.sub}</div>
                </div>
                {i < STEPS.length - 1 && (
                  <div style={S.stepConnector} aria-hidden>
                    <svg width="28" height="10" viewBox="0 0 28 10" fill="none">
                      <path d="M0 5h24M20 1l4 4-4 4"
                        stroke="#0F766E" strokeOpacity="0.35"
                        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Footer ─────────────────────────────────────────────────────────── */}
      <footer style={S.footer}>
        <img src={logo} alt="HASAD" style={S.footerLogo} />
        <p style={S.footerText}>
          Built for the Jordan Valley · FAO-56 · Penman-Monteith · ML Disease Engine · Agentic AI
        </p>
        <p style={S.footerCopy}>© {new Date().getFullYear()} HASAD. Graduation Project.</p>
      </footer>

    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {

  page: {
    minHeight: "100vh",
    background: "#ffffff",
    fontFamily: "inherit",
    overflowX: "hidden",
  },

  // ── Navbar
  nav: {
    position: "sticky",
    top: 0,
    zIndex: 200,
    background: "rgba(255,255,255,0.88)",
    backdropFilter: "blur(12px)",
    WebkitBackdropFilter: "blur(12px)",
    borderBottom: "1px solid rgba(0,0,0,0.06)",
  },
  navInner: {
    maxWidth: 1100,
    margin: "0 auto",
    padding: "0 28px",
    height: 60,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  },
  navBrand: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  navLogo: {
    height: 32,
    width: "auto",
  },
  navName: {
    fontSize: 17,
    fontWeight: 800,
    color: "#0F766E",
    letterSpacing: "-0.3px",
  },
  navCta: {
    padding: "8px 22px",
    borderRadius: 999,
    border: 0,
    background: "#0F766E",
    color: "white",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },

  // ── Hero
  hero: {
    maxWidth: 760,
    margin: "0 auto",
    padding: "80px 28px 64px",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
  },
  heroBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    padding: "6px 16px",
    borderRadius: 999,
    background: "#F0FDF9",
    color: "#0F766E",
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: "0.4px",
    textTransform: "uppercase",
    marginBottom: 28,
  },
  badgeDot: {
    width: 7,
    height: 7,
    borderRadius: "50%",
    background: "#0F766E",
    flexShrink: 0,
  },
  heroTitle: {
    margin: "0 0 20px",
    fontSize: "clamp(30px, 5vw, 52px)",
    fontWeight: 800,
    lineHeight: 1.14,
    color: "#064E3B",
    letterSpacing: "-0.8px",
  },
  heroAccent: {
    color: "#0F766E",
  },
  heroSub: {
    margin: "0 0 36px",
    fontSize: "clamp(15px, 2vw, 18px)",
    color: "rgba(15,23,42,0.58)",
    lineHeight: 1.7,
    fontWeight: 450,
    maxWidth: 560,
  },
  heroCta: {
    padding: "15px 44px",
    borderRadius: 999,
    border: 0,
    background: "linear-gradient(135deg, #0F766E 0%, #064E3B 100%)",
    color: "white",
    fontSize: 16,
    fontWeight: 800,
    cursor: "pointer",
    letterSpacing: "0.1px",
    boxShadow: "0 6px 24px rgba(15,118,110,0.28)",
    transition: "box-shadow 0.2s, transform 0.2s",
    marginBottom: 52,
  },
  heroCtaHover: {
    boxShadow: "0 10px 36px rgba(15,118,110,0.46)",
    transform: "translateY(-2px)",
  },

  // Stats strip
  statsBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 0,
    background: "#F4FBF9",
    borderRadius: 16,
    padding: "18px 32px",
    width: "100%",
    maxWidth: 580,
    boxShadow: "0 2px 14px rgba(15,118,110,0.07)",
  },
  statItem: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flex: "1 1 120px",
    justifyContent: "center",
  },
  statDivider: {
    width: 1,
    height: 32,
    background: "rgba(15,118,110,0.14)",
    marginRight: 12,
    flexShrink: 0,
  },
  statValue: {
    fontSize: 18,
    fontWeight: 800,
    color: "#0F766E",
    letterSpacing: "-0.3px",
  },
  statLabel: {
    fontSize: 12,
    color: "rgba(15,23,42,0.55)",
    fontWeight: 600,
  },

  // ── Shared section
  section: {
    background: "#ffffff",
    padding: "72px 28px",
  },
  processSection: {
    background: "#F8FDFB",
    padding: "72px 28px",
  },
  sectionInner: {
    maxWidth: 1060,
    margin: "0 auto",
  },
  sectionEyebrow: {
    margin: "0 0 10px",
    fontSize: 12,
    fontWeight: 700,
    color: "#0F766E",
    letterSpacing: "0.8px",
    textTransform: "uppercase",
    textAlign: "center",
  },
  sectionTitle: {
    margin: "0 0 52px",
    fontSize: "clamp(22px, 3vw, 32px)",
    fontWeight: 800,
    color: "#064E3B",
    letterSpacing: "-0.5px",
    textAlign: "center",
    lineHeight: 1.22,
  },

  // ── Feature grid
  grid: {
    display: "flex",
    flexWrap: "wrap",
    gap: 24,
    justifyContent: "center",
  },
  card: {
    flex: "1 1 280px",
    maxWidth: 320,
    borderRadius: 20,
    padding: "32px 28px",
    background: "#ffffff",
    boxShadow: "0 2px 20px rgba(2,6,23,0.07), 0 0 0 1px rgba(0,0,0,0.04)",
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  cardIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 14,
    background: "#F0FDF9",
    color: "#0F766E",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  cardTitle: {
    margin: 0,
    fontSize: 16,
    fontWeight: 800,
    color: "#064E3B",
    letterSpacing: "-0.2px",
  },
  cardDesc: {
    margin: 0,
    fontSize: 13.5,
    color: "rgba(15,23,42,0.6)",
    lineHeight: 1.65,
    fontWeight: 450,
  },
  bulletList: {
    margin: "4px 0 0",
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 7,
  },
  bulletItem: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 12.5,
    color: "rgba(15,23,42,0.65)",
    fontWeight: 600,
  },

  // ── Process steps
  steps: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "center",
    gap: 0,
  },
  stepWrapper: {
    display: "flex",
    alignItems: "center",
    gap: 0,
  },
  step: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
    width: 160,
    padding: "0 8px",
  },
  stepNum: {
    width: 44,
    height: 44,
    borderRadius: "50%",
    background: "linear-gradient(135deg, #0F766E 0%, #064E3B 100%)",
    color: "white",
    fontSize: 17,
    fontWeight: 800,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    boxShadow: "0 4px 14px rgba(15,118,110,0.28)",
    flexShrink: 0,
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: 800,
    color: "#064E3B",
    marginBottom: 5,
  },
  stepSub: {
    fontSize: 12,
    color: "rgba(15,23,42,0.52)",
    fontWeight: 500,
    lineHeight: 1.5,
  },
  stepConnector: {
    paddingBottom: 34,
    flexShrink: 0,
  },

  // ── Footer
  footer: {
    padding: "44px 28px",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 10,
    borderTop: "1px solid rgba(0,0,0,0.05)",
    background: "#ffffff",
  },
  footerLogo: {
    height: 28,
    width: "auto",
    opacity: 0.55,
  },
  footerText: {
    margin: 0,
    fontSize: 11.5,
    color: "rgba(15,23,42,0.38)",
    fontWeight: 600,
    letterSpacing: "0.3px",
    textAlign: "center",
  },
  footerCopy: {
    margin: 0,
    fontSize: 11,
    color: "rgba(15,23,42,0.28)",
    fontWeight: 500,
  },
};
