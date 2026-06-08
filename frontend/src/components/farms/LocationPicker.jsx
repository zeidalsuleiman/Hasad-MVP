/**
 * LocationPicker — OpenStreetMap / Leaflet coordinate picker for the Add Farm form.
 *
 * Defensive loading strategy:
 *   - An ErrorBoundary class wraps the entire map region. If Leaflet throws for
 *     any reason (missing CSS, DOM quirk, peer-dep mismatch) the form stays alive
 *     and shows a graceful fallback instead of a red crash screen.
 *   - The custom DivIcon uses inline SVG so it never triggers the CRA/webpack
 *     image-resolution bug that breaks the default Leaflet marker.
 *
 * Props:
 *   lat      {string}   current latitude  (controlled by parent)
 *   lng      {string}   current longitude (controlled by parent)
 *   onChange {function} called with (latNumber, lngNumber) on pin or GPS
 */

import { Component, useEffect, useState, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// ─── Constants ────────────────────────────────────────────────────────────────
const WORLD_CENTER = [20, 0];   // initial world view — no region bias
const WORLD_ZOOM   = 2;
const PIN_ZOOM     = 14;

// ─── Custom teal DivIcon (no external images → zero webpack issues) ───────────
const tealPin = L.divIcon({
  className: "",
  html: `<svg width="28" height="40" viewBox="0 0 28 40"
             fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M14 0C6.27 0 0 6.27 0 14C0 26.25 14 40 14 40C14 40 28 26.25 28 14C28 6.27 21.73 0 14 0Z"
          fill="#0F766E"/>
    <circle cx="14" cy="14" r="6" fill="white"/>
    <circle cx="14" cy="14" r="3" fill="#0F766E"/>
  </svg>`,
  iconSize:    [28, 40],
  iconAnchor:  [14, 40],
  popupAnchor: [0, -42],
});

// ─── Error Boundary ───────────────────────────────────────────────────────────
class MapErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { crashed: false };
  }
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  componentDidCatch(error, info) {
    console.error("MAP_CRASH_REPORT:", error, info);
  }
  render() {
    if (this.state.crashed) {
      return (
        <div style={S.unavailable}>
          <span style={{ fontSize: 28 }}>🗺️</span>
          <p style={S.unavailableTitle}>Map currently unavailable</p>
          <p style={S.unavailableSub}>Enter coordinates manually in the fields below.</p>
        </div>
      );
    }
    return this.props.children;
  }
}


// ─── Search bar (Nominatim geocoding, no extra package) ───────────────────────
function SearchBar({ onSelect }) {
  const [query,     setQuery]     = useState("");
  const [results,   setResults]   = useState([]);
  const [isOpen,    setIsOpen]    = useState(false);
  const [searching, setSearching] = useState(false);
  const timerRef = useRef(null);

  // Debounced Nominatim search
  useEffect(() => {
    clearTimeout(timerRef.current);
    if (query.trim().length < 2) { setResults([]); setIsOpen(false); return; }

    timerRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const url =
          `https://nominatim.openstreetmap.org/search` +
          `?q=${encodeURIComponent(query)}&format=json&limit=5&accept-language=en`;
        const res  = await fetch(url);
        const data = await res.json();
        setResults(data);
        setIsOpen(data.length > 0);
      } catch {
        // silent — network errors shouldn't crash the form
      } finally {
        setSearching(false);
      }
    }, 420);

    return () => clearTimeout(timerRef.current);
  }, [query]);

  function handleSelect(r) {
    onSelect(parseFloat(parseFloat(r.lat).toFixed(6)), parseFloat(parseFloat(r.lon).toFixed(6)));
    // Show the top-level place name in the input, collapse dropdown
    setQuery(r.display_name.split(",")[0].trim());
    setIsOpen(false);
  }

  return (
    <div style={S.searchWrapper}>
      {/* Input row */}
      <div style={S.searchRow}>
        <svg style={{ flexShrink: 0 }} width="14" height="14" viewBox="0 0 24 24"
          fill="none" stroke="#0F766E" strokeWidth="2.5"
          strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <input
          type="text"
          style={S.searchInput}
          placeholder="Search city, town or region… (e.g. Mafraq, Aqaba)"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Escape") setIsOpen(false); }}
          autoComplete="off"
        />
        {searching && <span style={S.searchSpinner}>searching…</span>}
        {!searching && query && (
          <button
            type="button"
            style={S.searchClear}
            onClick={() => { setQuery(""); setResults([]); setIsOpen(false); }}
            aria-label="Clear search"
          >✕</button>
        )}
      </div>

      {/* Results dropdown */}
      {isOpen && (
        <div style={S.searchDropdown}>
          {results.map((r, i) => {
            const parts  = r.display_name.split(",");
            const title  = parts[0].trim();
            const detail = parts.slice(1, 3).join(",").trim();
            return (
              <button
                key={i}
                type="button"
                style={S.searchItem}
                onClick={() => handleSelect(r)}
                onMouseEnter={e => Object.assign(e.currentTarget.style, S.searchItemHover)}
                onMouseLeave={e => Object.assign(e.currentTarget.style, { background: "white" })}
              >
                <span style={S.searchItemTitle}>{title}</span>
                {detail && <span style={S.searchItemSub}>{detail}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Imperative Leaflet map — avoids react-leaflet's MapContainer entirely ────
// react-leaflet's MapContainer calls map.remove() on unmount which also removes
// the container div from the DOM, breaking React Strict Mode's remount cycle.
// By initialising Leaflet directly we control exactly what cleanup does:
// clear _leaflet_id + innerHTML (so Leaflet can reinit) without touching the div.
function ManagedMap({ position, onChange }) {
  const containerRef = useRef(null);
  const mapRef       = useRef(null);
  const markerRef    = useRef(null);

  // Initialise once; clean up without detaching the container div.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Clear any stale Leaflet state left by Strict Mode's first cycle.
    if (container._leaflet_id) {
      try { delete container._leaflet_id; delete container._leaflet; } catch (_) {}
      container.innerHTML = "";
    }

    const map = L.map(container).setView(WORLD_CENTER, WORLD_ZOOM);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    map.on("click", (e) => {
      onChange(
        parseFloat(e.latlng.lat.toFixed(6)),
        parseFloat(e.latlng.lng.toFixed(6)),
      );
    });

    mapRef.current = map;

    return () => {
      map.off("click");
      if (markerRef.current) { markerRef.current.remove(); markerRef.current = null; }
      mapRef.current = null;
      // Clear Leaflet ownership flags WITHOUT calling map.remove() so the div stays in the DOM.
      try { delete container._leaflet_id; delete container._leaflet; } catch (_) {}
      container.innerHTML = "";
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync marker + fly-to whenever position changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!position) {
      if (markerRef.current) { markerRef.current.remove(); markerRef.current = null; }
      return;
    }
    if (markerRef.current) {
      markerRef.current.setLatLng(position);
    } else {
      markerRef.current = L.marker(position, { icon: tealPin }).addTo(map);
    }
    map.flyTo(position, PIN_ZOOM, { duration: 1 });
  }, [position]);

  return <div ref={containerRef} style={{ ...S.map, cursor: "crosshair" }} />;
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function LocationPicker({ lat, lng, onChange }) {
  const [showMap,  setShowMap]  = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapId,    setMapId]    = useState(Date.now());

  // Defer mount by one tick on every open so the DOM node is ready.
  useEffect(() => {
    if (!showMap) { setMapReady(false); return; }
    setMapId(Date.now());
    const id = setTimeout(() => setMapReady(true), 0);
    return () => clearTimeout(id);
  }, [showMap]);

  const hasPin   = lat !== "" && lng !== "" &&
    !isNaN(parseFloat(lat)) && !isNaN(parseFloat(lng));
  const position = hasPin ? [parseFloat(lat), parseFloat(lng)] : null;

  function handleGPS() {
    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        onChange(
          parseFloat(coords.latitude.toFixed(6)),
          parseFloat(coords.longitude.toFixed(6)),
        );
      },
      () => alert("Location access denied. Please click the map instead."),
      { timeout: 8000 },
    );
  }

  return (
    <div style={S.wrapper}>

      {/* Search bar — always visible */}
      <SearchBar onSelect={onChange} />

      {/* Action buttons row */}
      <div style={S.btnRow}>
        {/* GPS shortcut */}
        <button type="button" style={S.gpsBtn} onClick={handleGPS}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
          </svg>
          Use My Current Location
        </button>

        {/* Map toggle */}
        <button
          type="button"
          style={showMap ? S.mapToggleBtnActive : S.mapToggleBtn}
          onClick={() => setShowMap(v => !v)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round">
            <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/>
            <line x1="9" y1="3" x2="9" y2="18"/>
            <line x1="15" y1="6" x2="15" y2="21"/>
          </svg>
          {showMap ? "Hide Map" : "Set Location from Map"}
        </button>
      </div>

      {/* Map — only mounted when showMap is true, preventing Leaflet init conflicts */}
      {showMap && mapReady && (
        <MapErrorBoundary key={mapId}>
          <div style={S.mapFrame}>
            <ManagedMap position={position} onChange={onChange} />
          </div>
        </MapErrorBoundary>
      )}

      {/* Hint */}
      <p style={S.hint}>
        {hasPin
          ? `📍 ${lat}, ${lng} — search, click the map, or use GPS to reposition`
          : "Search for a location above, use GPS, or open the map to click a point"}
      </p>

      {/* Read-only coordinate display */}
      <div style={S.coordRow}>
        <div style={S.coordGroup}>
          <label style={S.coordLabel}>Latitude</label>
          <input style={S.coordInput} type="text" readOnly value={lat} placeholder="—" />
        </div>
        <div style={S.coordGroup}>
          <label style={S.coordLabel}>Longitude</label>
          <input style={S.coordInput} type="text" readOnly value={lng} placeholder="—" />
        </div>
      </div>

    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {
  wrapper: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },

  btnRow: {
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
  },

  gpsBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    padding: "9px 18px",
    borderRadius: 999,
    border: 0,
    background: "#F0FDF9",
    color: "#0F766E",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },

  mapToggleBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    padding: "9px 18px",
    borderRadius: 999,
    border: "1px solid rgba(15,118,110,0.25)",
    background: "white",
    color: "#0F766E",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },

  mapToggleBtnActive: {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    padding: "9px 18px",
    borderRadius: 999,
    border: 0,
    background: "#0F766E",
    color: "white",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },

  mapFrame: {
    borderRadius: 20,
    overflow: "hidden",
    boxShadow: "0 2px 16px rgba(2,6,23,0.10)",
  },
  map: {
    height: "350px",
    width: "100%",
    cursor: "crosshair",
  },

  unavailable: {
    height: "350px",
    borderRadius: 20,
    background: "#F4FBF9",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  unavailableTitle: {
    margin: 0,
    fontSize: 14,
    fontWeight: 700,
    color: "#0F766E",
  },
  unavailableSub: {
    margin: 0,
    fontSize: 12,
    color: "rgba(15,23,42,0.45)",
  },

  hint: {
    margin: 0,
    fontSize: 12,
    color: "rgba(15,23,42,0.45)",
    fontWeight: 500,
    textAlign: "center",
  },

  coordRow: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 12,
    marginTop: 2,
  },
  coordGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 5,
  },
  coordLabel: {
    fontSize: 12,
    color: "var(--muted)",
    fontWeight: 700,
  },
  coordInput: {
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid var(--border)",
    background: "#F8FAFC",
    color: "rgba(15,23,42,0.7)",
    fontSize: 13,
    fontWeight: 600,
    fontFamily: "monospace",
    cursor: "default",
    outline: "none",
  },

  // ── Search bar ────────────────────────────────────────────────────────────
  searchWrapper: {
    position: "relative",
    width: "100%",
  },
  searchRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "9px 12px",
    borderRadius: 12,
    border: "1px solid var(--border)",
    background: "white",
    boxShadow: "0 1px 4px rgba(2,6,23,0.06)",
  },
  searchInput: {
    flex: 1,
    border: 0,
    outline: "none",
    background: "transparent",
    fontSize: 13,
    fontFamily: "inherit",
    color: "#0F172A",
    minWidth: 0,
  },
  searchSpinner: {
    fontSize: 11,
    color: "#0F766E",
    fontWeight: 600,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  searchClear: {
    border: 0,
    background: "none",
    cursor: "pointer",
    color: "rgba(15,23,42,0.4)",
    fontSize: 13,
    padding: "0 2px",
    lineHeight: 1,
    flexShrink: 0,
  },
  searchDropdown: {
    position: "absolute",
    top: "calc(100% + 4px)",
    left: 0,
    right: 0,
    background: "white",
    border: "1px solid var(--border)",
    borderRadius: 12,
    boxShadow: "0 8px 24px rgba(2,6,23,0.12)",
    zIndex: 1000,
    overflow: "hidden",
  },
  searchItem: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    width: "100%",
    padding: "10px 14px",
    border: 0,
    borderBottom: "1px solid rgba(0,0,0,0.05)",
    background: "white",
    cursor: "pointer",
    textAlign: "left",
    transition: "background 0.1s",
  },
  searchItemHover: {
    background: "#F0FDF9",
  },
  searchItemTitle: {
    fontSize: 13,
    fontWeight: 700,
    color: "#0F172A",
  },
  searchItemSub: {
    fontSize: 11,
    color: "rgba(15,23,42,0.45)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
};
