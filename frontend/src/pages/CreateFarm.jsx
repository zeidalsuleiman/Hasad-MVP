import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../contexts/AuthContext";
import { PageHeader, BrandLogo, HBtn } from "../components/PageHeader";
import LocationPicker from "../components/farms/LocationPicker";

// ─── Crop constants (must match backend enums) ────────────────────────────────
const CROP_TYPES  = ["TOMATO", "OLIVE", "MEDJOOL_DATE", "CITRUS", "CUCUMBER", "EGGPLANT"];
const CROP_STAGES = ["INITIAL", "DEVELOPMENT", "MID", "LATE"];
const CROP_LABELS = { TOMATO: "Tomato", OLIVE: "Olive", MEDJOOL_DATE: "Medjool Date", CITRUS: "Citrus", CUCUMBER: "Cucumber", EGGPLANT: "Eggplant" };
const STAGE_LABELS = { INITIAL: "Initial", DEVELOPMENT: "Development", MID: "Mid-season", LATE: "Late" };

// ─── Farm field constants ──────────────────────────────────────────────────────
const SOIL_TYPES        = ["Loam", "Clay", "Sandy", "Silty", "Peat", "Chalky"];
const IRRIGATION_METHODS = ["Drip", "Sprinkler", "Surface", "Sub-irrigation", "Manual"];

export default function CreateFarm() {
  const { logout } = useAuth();
  const navigate   = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");

  const [formData, setFormData] = useState({
    // Farm fields
    name: "",
    latitude: "",
    longitude: "",
    area_dunum: "",
    soil_type: "",
    irrigation_method: "",
    notes: "",
    // Crop fields
    crop_type:          "TOMATO",
    crop_stage:         "INITIAL",
    planting_date:      "",
    root_depth_m:       "",
    kc_value_override:  "",
  });

  function setField(key, value) {
    setFormData((prev) => ({ ...prev, [key]: value }));
  }

  function handleLocationChange(lat, lng) {
    setFormData((prev) => ({ ...prev, latitude: String(lat), longitude: String(lng) }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    if (!formData.latitude || !formData.longitude) {
      setError("Please select your farm location on the map.");
      return;
    }

    setLoading(true);
    try {
      // ── Step 1: create the farm ─────────────────────────────────────────────
      const farm = await api.createFarm({
        name:               formData.name,
        latitude:           parseFloat(formData.latitude),
        longitude:          parseFloat(formData.longitude),
        area_dunum:         formData.area_dunum ? parseFloat(formData.area_dunum) : null,
        soil_type:          formData.soil_type,
        irrigation_method:  formData.irrigation_method || null,
        notes:              formData.notes || null,
      });

      localStorage.setItem("hasad_active_farm", farm.id);

      // ── Step 2: create the crop configuration ──────────────────────────────
      // Non-fatal: if crop save fails the farm still exists; the user can
      // configure the crop from the dashboard.
      try {
        await api.createFarmCrop(farm.id, {
          crop_type:          formData.crop_type,
          crop_stage:         formData.crop_stage,
          planting_date:      formData.planting_date || null,
          root_depth_m:       formData.root_depth_m       ? parseFloat(formData.root_depth_m)      : null,
          kc_value_override:  formData.kc_value_override  ? parseFloat(formData.kc_value_override) : null,
        });
      } catch (cropErr) {
        // Farm is saved — crop can be configured later from the dashboard.
        console.warn("Crop creation failed (non-fatal):", cropErr.message);
      }

      navigate("/dashboard");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={S.wrap}>
      <PageHeader
        left={<BrandLogo subtitle="Create New Farm" />}
        right={<>
          <button style={HBtn.nav} onClick={() => navigate("/dashboard")}>Cancel</button>
          <button style={HBtn.logout} onClick={logout}>Logout</button>
        </>}
      />

      <main style={S.main}>
        <section style={S.card}>
          <h3 style={{ margin: 0 }}>Farm Setup</h3>
          <p style={{ marginTop: 6, color: "var(--muted)", fontSize: 13 }}>
            Configure your farm and initial crop in one step.
          </p>

          {error && <div style={S.errorBox}>{error}</div>}

          <form onSubmit={handleSubmit} style={S.form}>

            {/* ── Section 1: Farm Details ──────────────────────────────────── */}
            <div style={S.sectionHeader}>
              <span style={S.sectionDot} />
              Farm Details
            </div>

            <div style={S.group}>
              <label style={S.label}>Farm Name *</label>
              <input
                style={S.input}
                placeholder="e.g., My Olive Grove"
                value={formData.name}
                onChange={(e) => setField("name", e.target.value)}
                required
              />
            </div>

            <div style={S.group}>
              <label style={S.label}>Farm Location *</label>
              <LocationPicker
                lat={formData.latitude}
                lng={formData.longitude}
                onChange={handleLocationChange}
              />
            </div>

            <div style={S.row}>
              <div style={S.group}>
                <label style={S.label}>Area (dunums)</label>
                <input
                  style={S.input}
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="e.g., 5.5"
                  value={formData.area_dunum}
                  onChange={(e) => setField("area_dunum", e.target.value)}
                />
              </div>
              <div style={S.group}>
                <label style={S.label}>Soil Type *</label>
                <select
                  style={S.input}
                  value={formData.soil_type}
                  onChange={(e) => setField("soil_type", e.target.value)}
                  required
                >
                  <option value="">Select soil type…</option>
                  {SOIL_TYPES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
            </div>

            <div style={S.group}>
              <label style={S.label}>Irrigation Method</label>
              <select
                style={S.input}
                value={formData.irrigation_method}
                onChange={(e) => setField("irrigation_method", e.target.value)}
              >
                <option value="">Select irrigation method…</option>
                {IRRIGATION_METHODS.map((im) => (
                  <option key={im} value={im}>{im}</option>
                ))}
              </select>
            </div>

            <div style={S.group}>
              <label style={S.label}>Notes</label>
              <textarea
                style={{ ...S.input, minHeight: 80 }}
                placeholder="Additional notes about your farm…"
                value={formData.notes}
                onChange={(e) => setField("notes", e.target.value)}
              />
            </div>

            {/* ── Divider ─────────────────────────────────────────────────── */}
            <div style={S.divider}>
              <div style={S.dividerLine} />
              <span style={S.dividerLabel}>Crop Configuration</span>
              <div style={S.dividerLine} />
            </div>

            {/* ── Section 2: Crop Configuration ───────────────────────────── */}
            <div style={S.sectionHeader}>
              <span style={S.sectionDot} />
              Crop Details
            </div>

            <div style={S.row}>
              <div style={S.group}>
                <label style={S.label}>Crop Type *</label>
                <select
                  style={S.input}
                  value={formData.crop_type}
                  onChange={(e) => setField("crop_type", e.target.value)}
                  required
                >
                  {CROP_TYPES.map((ct) => (
                    <option key={ct} value={ct}>{CROP_LABELS[ct]}</option>
                  ))}
                </select>
              </div>
              <div style={S.group}>
                <label style={S.label}>Growth Stage *</label>
                <select
                  style={S.input}
                  value={formData.crop_stage}
                  onChange={(e) => setField("crop_stage", e.target.value)}
                  required
                >
                  {CROP_STAGES.map((cs) => (
                    <option key={cs} value={cs}>{STAGE_LABELS[cs]}</option>
                  ))}
                </select>
              </div>
            </div>

            <div style={S.group}>
              <label style={S.label}>Planting Date</label>
              <input
                style={S.input}
                type="date"
                value={formData.planting_date}
                onChange={(e) => setField("planting_date", e.target.value)}
              />
            </div>

            <div style={S.row}>
              <div style={S.group}>
                <label style={S.label}>Root Depth (m)</label>
                <input
                  style={S.input}
                  type="number"
                  step="0.05"
                  min="0"
                  placeholder="e.g., 0.6"
                  value={formData.root_depth_m}
                  onChange={(e) => setField("root_depth_m", e.target.value)}
                />
              </div>
              <div style={S.group}>
                <label style={S.label}>Kc Override (advanced)</label>
                <input
                  style={S.input}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Leave blank for table default"
                  value={formData.kc_value_override}
                  onChange={(e) => setField("kc_value_override", e.target.value)}
                />
              </div>
            </div>

            <button type="submit" style={S.primaryBtn} disabled={loading}>
              {loading ? "Creating Farm…" : "Create Farm & Save Crop"}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {
  wrap: {
    minHeight: "100vh",
    background: "#F8FAFC",
  },
  main: {
    maxWidth: 640,
    margin: "0 auto",
    padding: "40px 18px 60px",
  },
  card: {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    boxShadow: "var(--shadow)",
    padding: 28,
  },
  form: {
    marginTop: 22,
    display: "flex",
    flexDirection: "column",
    gap: 18,
  },
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 11,
    fontWeight: 700,
    color: "#0F766E",
    textTransform: "uppercase",
    letterSpacing: "0.6px",
    marginBottom: -4,
  },
  sectionDot: {
    width: 7,
    height: 7,
    borderRadius: "50%",
    background: "#0F766E",
    flexShrink: 0,
  },
  divider: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    margin: "4px 0",
  },
  dividerLine: {
    flex: 1,
    height: 1,
    background: "rgba(15,118,110,0.15)",
  },
  dividerLabel: {
    fontSize: 12,
    fontWeight: 700,
    color: "#0F766E",
    whiteSpace: "nowrap",
    padding: "4px 10px",
    background: "#F0FDF9",
    borderRadius: 999,
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  row: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 12,
  },
  label: {
    fontSize: 12,
    color: "var(--muted)",
    fontWeight: 700,
  },
  input: {
    padding: "11px 12px",
    borderRadius: 12,
    border: "1px solid var(--border)",
    outline: "none",
    background: "#F8FAFC",
    fontSize: 14,
    width: "100%",
    boxSizing: "border-box",
    fontFamily: "inherit",
  },
  errorBox: {
    marginTop: 12,
    padding: "12px",
    borderRadius: 12,
    background: "#FEF2F2",
    border: "1px solid #FECACA",
    color: "#991B1B",
    fontSize: 13,
  },
  primaryBtn: {
    padding: "13px",
    borderRadius: 12,
    border: 0,
    cursor: "pointer",
    background: "var(--hasad-primary)",
    color: "white",
    fontWeight: 800,
    fontSize: 15,
    marginTop: 4,
  },
};
