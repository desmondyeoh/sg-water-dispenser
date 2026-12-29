"use strict";

const SINGAPORE = { lat: 1.3521, lon: 103.8198 };
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const CACHE_KEY = "sg-water-last-results-v1"; // pins only, never the user's location

// ------------------------------------------------------------ Supabase backend
// One shared backend for every visitor (dyeoh.com + Supabase). The anon key is
// public by design: row-level security blocks direct writes, and every write
// goes through a checked server function (CAPTCHA, bounds, duplicate rule,
// daily limit, password lockout).
const SUPABASE_URL = "https://nnkpcacurvdccfqetblv.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ua3BjYWN1cnZkY2NmcWV0Ymx2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0ODcwODEsImV4cCI6MjExNDA2MzA4MX0.kQnkvqdtTOYqNpxkL2IWcPRgDqodsUBvLOC-yMIX_-8";

function deviceKey() {
  let key = null;
  try {
    key = localStorage.getItem("sgwd_device_key");
    if (!key) {
      key = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem("sgwd_device_key", key);
    }
  } catch (error) { key = "ephemeral-device"; }
  return key;
}

async function sbFetch(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (error) { /* keep null */ }
  if (!response.ok) {
    const message = (data && data.message) || `HTTP ${response.status}`;
    throw new Error(message);
  }
  return data;
}

function sbRpc(name, body) {
  return sbFetch(`rpc/${name}`, { method: "POST", body: JSON.stringify(body || {}) });
}

function distanceMetres(a, b) {
  const R = 6371000;
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function formatDistance(metres) {
  // Distances are straight-line, so they are always shown as approximate.
  return metres < 1000 ? `~${Math.round(metres)} m` : `~${(metres / 1000).toFixed(1)} km`;
}

// The search origin is a single object: { type: "gps" | "place" | "centre",
// lat, lon, name?, accuracy? }. Its label is what the UI shows in the origin
// chip and the list header, so distances are never silently attributed to
// the user's real location.
function originLabel(origin) {
  if (!origin) return "From map centre";
  if (origin.type === "gps") return "Near you";
  if (origin.type === "place") return `Near ${origin.name || "selected place"}`;
  return "From map centre";
}

function countActiveFilters(f) {
  return (f.temp ? 1 : 0) + (f.radius < 999999 ? 1 : 0);
}

const AREAS = [
  { name: "City Hall", lat: 1.2903, lon: 103.8520 },
  { name: "Central SG", lat: 1.3521, lon: 103.8198 },
  { name: "Woodlands", lat: 1.4382, lon: 103.7891 },
  { name: "Jurong East", lat: 1.3329, lon: 103.7436 },
  { name: "Tampines", lat: 1.3526, lon: 103.9447 }
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function overpassQuery(lat, lon, radius) {
  return `[out:json][timeout:25];
(
  node["amenity"="drinking_water"](around:${radius},${lat},${lon});
  way["amenity"="drinking_water"](around:${radius},${lat},${lon});
  node["drinking_water"="yes"](around:${radius},${lat},${lon});
  way["drinking_water"="yes"](around:${radius},${lat},${lon});
);
out center tags;`;
}

function normalise(elements, origin) {
  const seen = new Set();
  return elements.flatMap((element) => {
    const lat = element.lat ?? element.center?.lat;
    const lon = element.lon ?? element.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const key = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const tags = element.tags || {};
    return [{
      id: `${element.type}/${element.id}`,
      lat, lon, tags,
      name: tags.name || tags.operator || "Public drinking water point",
      distance: distanceMetres(origin, { lat, lon })
    }];
  }).sort((a, b) => a.distance - b.distance);
}

function tempBadges(temperature) {
  if (!temperature) return [];
  return String(temperature).split(",").map((part) => {
    const t = part.trim().toLowerCase();
    if (t === "cold") return "❄️ Cold";
    if (t === "hot") return "🔥 Hot";
    if (t.startsWith("room")) return "🌡️ Room temp";
    if (t === "unsure") return "❓ Temp unsure";
    return `🌡️ ${part.trim()}`;
  }).filter(Boolean);
}

function badgeKind(label) {
  if (label.includes("Cold")) return "badge-cold";
  if (label.includes("Hot")) return "badge-hot";
  if (label.includes("Room")) return "badge-room";
  return "badge-unsure";
}

if (typeof module !== "undefined") {
  module.exports = { distanceMetres, formatDistance, escapeHtml, overpassQuery, normalise, tempBadges, badgeKind, originLabel, countActiveFilters, AREAS };
}

if (typeof document !== "undefined") {
  const statusEl = document.querySelector("#status");
  const resultsEl = document.querySelector("#results");
  const locateBtn = document.querySelector("#locate");
  const MY_KEY = deviceKey();
  let map = null;
  let markers = null;
  let originMarker = null;
  // Single source of truth for where distances are measured from. Starts as
  // the map centre and is labelled as such; it is never silently the user's
  // location. previousOrigin powers "clear search returns to previous".
  let currentOrigin = { type: "centre", lat: SINGAPORE.lat, lon: SINGAPORE.lon };
  let previousOrigin = null;
  // The user's real GPS position, once known. It stays on the map as the
  // blue dot even when the search origin moves elsewhere (place or map
  // centre), so they never lose sight of where they actually are.
  let myLocation = null;
  let myLocationMarker = null;
  let backendLive = false; // true when points came from Supabase
  let myVotes = new Map(); // dispenser_id -> +1 / -1
  let selectedPoint = null;
  // Pin taps defer their card by a beat: if the tap turns out to be the
  // first half of a double-tap-drag zoom, the gesture cancels the card
  // (the gesture takes precedence over the pin tap).
  let pendingCardTimer = null;
  let lastPinTapAt = 0;
  let cardOpenedAt = 0; // guards the map click that opens a card from closing it
  let lastHoldZoomAt = 0; // guards the click a hold-zoom gesture ends with

  const pinSvg = (fill1, fill2, opacity) => `<svg viewBox="0 0 24 32" width="28" height="36" aria-hidden="true" opacity="${opacity}"><defs><linearGradient id="pinGrad${fill1}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${fill1}"/><stop offset="1" stop-color="${fill2}"/></linearGradient></defs><path d="M12 0C6.5 0 2 4.6 2 10.2 2 17.5 12 32 12 32s10-14.5 10-21.8C22 4.6 17.5 0 12 0z" fill="url(#pinGrad${fill1})" stroke="#fff" stroke-width="1.6"/><path d="M12 6.2c-2 2.7-3.4 4.9-3.4 6.9a3.4 3.4 0 1 0 6.8 0c0-2-1.4-4.2-3.4-6.9z" fill="#ffffff"/></svg>`;
  const pinIcon = window.L ? L.divIcon({
    className: "water-pin",
    html: pinSvg("#2dd4ee", "#0096e6", 1),
    iconSize: [26, 34], iconAnchor: [13, 34], popupAnchor: [0, -32]
  }) : null;
  // Paler pin for community points still inside their 3-day unverified window.
  const pinIconUnverified = window.L ? L.divIcon({
    className: "water-pin water-pin-unverified",
    html: pinSvg("#a8c8d8", "#7fa8bd", 0.55),
    iconSize: [26, 34], iconAnchor: [13, 34], popupAnchor: [0, -32]
  }) : null;

  if (window.L) {
    map = L.map("map", { zoomControl: false, zoomSnap: 0, tapHold: false, doubleClickZoom: false }).setView([SINGAPORE.lat, SINGAPORE.lon], 12);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    // Protomaps basemap: the same map system busrouter.sg uses (Protomaps
    // vector tiles with the standard light/dark flavours), rendered inside
    // Leaflet by protomaps-leaflet. The key is a client-side tile key,
    // public by design like the Supabase anon key. Falls back to Esri raster
    // tiles if the library fails to load. (CARTO tiles render an "API KEY
    // REQUIRED" watermark, re-checked 29 Dec 2026.)
    const darkMode = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const pmUrl = "https://api.protomaps.com/tiles/v4/{z}/{x}/{y}.mvt?key=33d1ef9df56ee5ad";
    if (window.protomapsL) {
      const pmLayer = protomapsL.leafletLayer({ url: pmUrl, flavor: darkMode ? "dark" : "light", lang: "en" });
      // The stock Protomaps flavours have no POI label rules at all, so mall
      // names that exist in the tile data (e.g. The Woodleigh Mall) never
      // show. Add a rule for major POIs: malls, stations, hospitals, schools.
      try {
        const rules = pmLayer.labelRules || (pmLayer.painter && pmLayer.painter.labelRules);
        if (rules && protomapsL.CenteredTextSymbolizer) {
          // First in the array: label layout is first-come-first-served, and
          // at the end our labels lost every collision (e.g. The Woodleigh
          // Mall was crowded out by the Woodleigh neighbourhood label).
          const poiText = (font) => new protomapsL.CenteredTextSymbolizer({
            labelProps: ["name:en", "name"],
            fill: darkMode ? "#e8eef2" : "#3d5a68",
            stroke: darkMode ? "#16232b" : "#ffffff",
            width: 2, lineHeight: 1.3, font
          });
          rules.unshift(
            {
              dataLayer: "pois",
              symbolizer: poiText("600 12px sans-serif"),
              minzoom: 15,
              filter: (z, f) => !!(f.props && ["mall", "station", "hospital", "school"].includes(f.props.kind))
            },
            {
              // Estate and condo names (Alkaff Lakeview and friends) are
              // residential POIs; numerous, so keep them to closer zooms.
              dataLayer: "pois",
              symbolizer: poiText("500 11px sans-serif"),
              minzoom: 16,
              filter: (z, f) => !!(f.props && f.props.kind === "residential")
            },
            {
              // HDB block numbers live on building footprints as
              // addr_housenumber; label them only at the deepest zooms.
              dataLayer: "buildings",
              symbolizer: new protomapsL.CenteredTextSymbolizer({
                labelProps: ["addr_housenumber"],
                fill: darkMode ? "#c8d6de" : "#5b7a88",
                stroke: darkMode ? "#16232b" : "#ffffff",
                width: 2, lineHeight: 1.2, font: "400 11px sans-serif"
              }),
              minzoom: 17,
              filter: (z, f) => !!(f.props && f.props.addr_housenumber)
            }
          );
          if (pmLayer.clearLayout) pmLayer.clearLayout();
        }
      } catch (e) { /* stock labels still work without the POI rule */ }
      pmLayer.addTo(map);
    } else if (darkMode) {
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 16,
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ'
      }).addTo(map);
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16 }).addTo(map);
    } else {
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, TomTom, Garmin, FAO, NOAA, USGS'
      }).addTo(map);
    }
    markers = L.layerGroup().addTo(map);

    // One-handed tap-and-drag zoom: the gesture BusRouter SG (MapLibre's
    // TapDragZoom) and Google Maps have and Leaflet lacks. DOUBLE-TAP and,
    // keeping the finger down on the second tap, drag: DOWN zooms in, UP
    // zooms out, around the tapped point (Desmond confirmed the direction
    // on device: pull down = in). Two earlier attempts implemented
    // press-and-hold instead, which is a different gesture and never
    // engaged the way users actually perform this one. A plain double-tap
    // still zooms one level (handled below, since Leaflet's own
    // doubleClickZoom is disabled so a drag-zoom is not followed by an
    // extra step zoom on release).
    const hzContainer = map.getContainer();
    let hz = null; // { id, y, zoom, latlng, moved }
    let lastTap = null; // { time, x, y, downAt }
    const HZ_PX_PER_ZOOM = 120, HZ_DOUBLE_TAP_MS = 500, HZ_TAP_SLOP = 40;
    function hzLatLng(e) {
      const rect = hzContainer.getBoundingClientRect();
      return map.containerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top]);
    }
    function hzStart(e) {
      if (e.isPrimary === false) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const now = Date.now();
      // Pairing window is measured from the first tap's press (downAt), not
      // its release: release-to-press timing varies a lot between people
      // (and test rigs), and a too-tight window silently degrades the
      // gesture into a pan.
      if (lastTap && lastTap.downAt && now - lastTap.downAt < HZ_DOUBLE_TAP_MS &&
          Math.abs(e.clientX - lastTap.x) + Math.abs(e.clientY - lastTap.y) < HZ_TAP_SLOP) {
        // Second tap of a double-tap: zoom mode starts immediately, no hold.
        // The gesture takes precedence over a pin tap: cancel the card the
        // first tap was about to open.
        if (pendingCardTimer) { clearTimeout(pendingCardTimer); pendingCardTimer = null; }
        hz = { id: e.pointerId, y: e.clientY, zoom: map.getZoom(), latlng: hzLatLng(e), moved: false };
        lastTap = null;
        map.dragging.disable();
      } else {
        lastTap = { time: 0, x: e.clientX, y: e.clientY, downAt: now };
      }
    }
    function hzMove(e) {
      if (!hz || e.pointerId !== hz.id) return;
      if (e.cancelable) e.preventDefault();
      const dy = e.clientY - hz.y; // drag down = zoom in
      if (Math.abs(dy) > 4) hz.moved = true;
      const zoom = hz.zoom + dy / HZ_PX_PER_ZOOM;
      const clamped = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
      map.setZoomAround(hz.latlng, clamped, { animate: false });
    }
    function hzEnd(e) {
      if (hz && e.pointerId === hz.id) {
        if (hz.moved) lastHoldZoomAt = Date.now(); // swallow the dblclick + click that follow
        map.dragging.enable();
        hz = null;
        return;
      }
      // Record a completed quick tap so the next press can pair with it.
      if (e.isPrimary !== false && lastTap && lastTap.downAt &&
          Date.now() - lastTap.downAt < 300) {
        lastTap.time = Date.now();
        lastTap.x = e.clientX; lastTap.y = e.clientY;
      } else if (e.isPrimary !== false) {
        lastTap = null;
      }
    }
    hzContainer.addEventListener("pointerdown", hzStart);
    window.addEventListener("pointermove", hzMove, { passive: false });
    window.addEventListener("pointerup", hzEnd);
    window.addEventListener("pointercancel", hzEnd);
    map.on("dblclick", (e) => {
      if (Date.now() - lastHoldZoomAt < 400) return; // it was a tap-drag zoom
      const delta = e.originalEvent && e.originalEvent.shiftKey ? -1 : 1;
      map.setZoomAround(e.latlng, map.getZoom() + delta);
    });
  } else {
    document.querySelector("#map-fallback").hidden = false;
    document.querySelector("#map").hidden = true;
  }

  function setStatus(text) { statusEl.textContent = text; }

  const originChipEl = document.querySelector("#origin-chip");
  const listOriginEl = document.querySelector("#list-origin");
  const contextRowEl = document.querySelector("#context-row");
  const searchAreaBtn = document.querySelector("#search-area");

  function blueDot(lat, lon, accuracy) {
    return L.layerGroup([
      L.circleMarker([lat, lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#0096e6", fillOpacity: 1 }),
      ...(accuracy ? [L.circle([lat, lon], { radius: accuracy, color: "#0096e6", weight: 1, fillOpacity: 0.12 })] : [])
    ]);
  }

  function drawMyLocationMarker() {
    if (!map) return;
    if (myLocationMarker) { myLocationMarker.remove(); myLocationMarker = null; }
    // When the origin IS the GPS fix, the origin marker already is the dot.
    if (myLocation && currentOrigin.type !== "gps") {
      myLocationMarker = blueDot(myLocation.lat, myLocation.lon, myLocation.accuracy).addTo(map);
    }
  }

  function drawOriginMarker() {
    if (!map) return;
    if (originMarker) { originMarker.remove(); originMarker = null; }
    if (currentOrigin.type === "gps") {
      originMarker = blueDot(currentOrigin.lat, currentOrigin.lon, currentOrigin.accuracy).addTo(map);
    } else {
      // Place and centre origins get a quiet target ring, not a "you" dot.
      originMarker = L.circleMarker([currentOrigin.lat, currentOrigin.lon], {
        radius: 9, color: "#0b86c4", weight: 2.5, fillColor: "#2dd4ee", fillOpacity: 0.35
      }).addTo(map);
    }
    drawMyLocationMarker();
  }

  function originShortLabel() {
    if (currentOrigin.type === "gps") return "you";
    if (currentOrigin.type === "place") return currentOrigin.name || "selected place";
    return "map centre";
  }

  function updateOriginUI() {
    const label = originLabel(currentOrigin);
    if (listOriginEl) listOriginEl.textContent = `· ${label}`;
    const filtersOrigin = document.querySelector("#filters-origin-label");
    if (filtersOrigin) filtersOrigin.textContent = originShortLabel();
    if (originChipEl) {
      const clearable = currentOrigin.type !== "centre" || !!previousOrigin;
      originChipEl.innerHTML = `${escapeHtml(label)}${clearable ? ` <button type="button" id="origin-clear" aria-label="Clear origin">✕</button>` : ""}`;
      const clearBtn = document.querySelector("#origin-clear");
      if (clearBtn) clearBtn.addEventListener("click", clearOriginToPrevious);
    }
    updateContextRow();
  }

  function updateContextRow() {
    if (!contextRowEl) return;
    const pillsEl = document.querySelector("#active-pills");
    const pills = [];
    if (filters.radius < 999999) pills.push({ kind: "radius", text: `Within ${filters.radius / 1000} km` });
    if (filters.temp) pills.push({ kind: "temp", text: filters.temp === "Room Temperature" ? "Room temp" : filters.temp });
    if (pillsEl) {
      pillsEl.innerHTML = pills.map((p) =>
        `<span class="active-pill">${escapeHtml(p.text)} <button type="button" data-clear-filter="${p.kind}" aria-label="Remove filter">✕</button></span>`).join("");
      pillsEl.querySelectorAll("[data-clear-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.clearFilter === "radius") setRadius(999999); else setTemp("");
        });
      });
    }
    const showArea = !!(searchAreaBtn && !searchAreaBtn.hidden);
    const originWorthShowing = currentOrigin.type !== "centre" || !!previousOrigin;
    contextRowEl.hidden = !(originWorthShowing || pills.length || showArea);
    if (originChipEl) originChipEl.style.display = originWorthShowing ? "" : "none";
  }

  // Set a new origin, remember the old one, refresh marker, chip and list.
  function applyOrigin(next, { moveMap = true, zoom = null, note = "" } = {}) {
    previousOrigin = currentOrigin;
    currentOrigin = next;
    drawOriginMarker();
    updateOriginUI();
    if (moveMap && map) map.setView([next.lat, next.lon], zoom ?? Math.max(map.getZoom(), next.type === "gps" ? 15 : 13));
    renderListOnly(note);
  }

  function clearOriginToPrevious() {
    const target = previousOrigin || { type: "centre", lat: SINGAPORE.lat, lon: SINGAPORE.lon };
    previousOrigin = null;
    currentOrigin = target;
    const input = document.querySelector("#search-box");
    if (input) input.value = "";
    const clearBtn = document.querySelector("#search-clear");
    if (clearBtn) clearBtn.hidden = true;
    hideSuggestions();
    drawOriginMarker();
    updateOriginUI();
    if (map) map.setView([target.lat, target.lon], Math.max(map.getZoom(), 12));
    renderListOnly();
  }

  let allPoints = [];
  const cardEl = document.querySelector("#card");
  const countEl = document.querySelector("#count");

  function directionsUrl(point) {
    return `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lon}&travelmode=walking`;
  }

  function isCommunity(point) { return backendLive && typeof point.id === "number"; }

  // ------------------------------------------------------------- detail card
  async function showCard(point) {
    if (pendingCardTimer) { clearTimeout(pendingCardTimer); pendingCardTimer = null; }
    selectedPoint = point;
    cardOpenedAt = Date.now();
    const tags = point.tags || {};
    const badges = tempBadges(tags.temperature)
      .map((label) => `<span class="badge ${badgeKind(label)}">${escapeHtml(label)}</span>`).join("");
    const rows = [];
    if (point.status === "unverified") rows.push(`<p class="unverified-note">🕓 Unverified · added by the community, still in its 3-day check window</p>`);
    if (tags.description) rows.push(`<p>📍 ${escapeHtml(tags.description)}</p>`);
    if (tags.level) rows.push(`<p>🏢 Level ${escapeHtml(tags.level)}</p>`);
    if (tags.operator) rows.push(`<p>🏛️ ${escapeHtml(tags.operator)}</p>`);
    if (point.origin === "sheet") rows.push(`<p>✅ From the “Watercooler Datapoint” sheet</p>`);
    if (point.displayName) rows.push(`<p>🙋 Added by ${escapeHtml(point.displayName)}</p>`);

    let community = "";
    if (isCommunity(point)) {
      const mine = myVotes.get(point.id) || 0;
      community = `
      <div class="vote-row" role="group" aria-label="Vote on this point">
        <button type="button" class="vote-btn ${mine === 1 ? "vote-on" : ""}" data-vote="1" aria-label="Upvote">👍</button>
        <span class="score" id="card-score">${point.score > 0 ? "+" : ""}${point.score}</span>
        <button type="button" class="vote-btn ${mine === -1 ? "vote-on" : ""}" data-vote="-1" aria-label="Downvote">👎</button>
        <span class="vote-hint">Is this point accurate?</span>
      </div>
      <p class="form-error" id="vote-error" hidden></p>
      ${point.origin === "user" ? `<p class="edit-row"><button type="button" id="card-edit" class="secondary">✏️ Edit / Delete</button></p>` : ""}
      <div class="comments">
        <h4>💬 Comments</h4>
        <div id="comment-list"><p class="tags">⏳ Loading…</p></div>
        <input id="comment-name" type="text" maxlength="40" placeholder="Your name (optional)" autocomplete="off">
        <textarea id="comment-body" maxlength="500" rows="2" placeholder="Add a comment…"></textarea>
        <p class="captcha-row">🤖 <span id="comment-captcha-q">…</span>
          <input id="comment-captcha-a" type="text" inputmode="numeric" autocomplete="off" placeholder="Answer"></p>
        <p class="form-error" id="comment-error" hidden></p>
        <button type="button" id="comment-post" class="secondary">Post comment</button>
      </div>`;
    }

    cardEl.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <button id="card-close" type="button" aria-label="Close">✕</button>
      <h3>${escapeHtml(point.name)}</h3>
      <div class="card-hero"><span class="card-big">${formatDistance(point.distance)}</span><span class="card-away">away · straight-line from ${escapeHtml(originShortLabel())}</span></div>
      ${badges ? `<p class="badges">${badges}</p>` : ""}
      ${rows.join("")}
      <a class="card-go" target="_blank" rel="noopener" href="${directionsUrl(point)}">Get Directions →</a>
      ${community}`;
    cardEl.hidden = false;
    document.querySelector("#card-close").addEventListener("click", () => { cardEl.hidden = true; selectedPoint = null; });

    if (isCommunity(point)) {
      cardEl.querySelectorAll("[data-vote]").forEach((btn) => {
        btn.addEventListener("click", () => castVote(point, Number(btn.dataset.vote)));
      });
      const editBtn = document.querySelector("#card-edit");
      if (editBtn) editBtn.addEventListener("click", () => openForm("edit", point));
      loadComments(point);
      newCaptcha("comment");
    }
  }

  async function castVote(point, vote) {
    const voteErr = document.querySelector("#vote-error");
    if (voteErr) voteErr.hidden = true;
    try {
      const score = await sbRpc("cast_vote", {
        p_dispenser_id: point.id, p_voter_key: MY_KEY, p_vote: vote
      });
      const mine = myVotes.get(point.id) || 0;
      if (mine === vote) myVotes.delete(point.id); else myVotes.set(point.id, vote);
      point.score = score;
      const scoreEl = document.querySelector("#card-score");
      if (scoreEl) scoreEl.textContent = `${score > 0 ? "+" : ""}${score}`;
      cardEl.querySelectorAll("[data-vote]").forEach((btn) => {
        btn.classList.toggle("vote-on", (myVotes.get(point.id) || 0) === Number(btn.dataset.vote));
      });
      renderListOnly();
    } catch (error) {
      if (voteErr) { voteErr.textContent = `⚠️ Vote failed: ${error.message}`; voteErr.hidden = false; }
    }
  }

  // --------------------------------------------------------------- comments
  const captchaState = { comment: null, form: null };
  async function newCaptcha(which) {
    const qEl = document.querySelector(which === "comment" ? "#comment-captcha-q" : "#form-captcha-q");
    if (qEl) qEl.textContent = "…";
    try {
      const rows = await sbRpc("captcha_new", {});
      const row = Array.isArray(rows) ? rows[0] : rows;
      captchaState[which] = row.challenge_id;
      if (qEl) qEl.textContent = `What is ${row.question.replace(/\s*=\s*\?*$/, "")}?`;
    } catch (error) {
      if (qEl) qEl.textContent = "CAPTCHA unavailable";
    }
  }

  async function loadComments(point) {
    const listEl = document.querySelector("#comment-list");
    if (!listEl) return;
    try {
      const rows = await sbFetch(`comments?select=id,author_name,body,created_at&dispenser_id=eq.${point.id}&order=created_at.desc`);
      listEl.innerHTML = rows.length
        ? rows.map((c) => `<p class="comment"><strong>${escapeHtml(c.author_name || "Guest")}</strong> · ${new Date(c.created_at).toLocaleDateString("en-SG", { day: "numeric", month: "short" })}<br>${escapeHtml(c.body)}</p>`).join("")
        : `<p class="tags">No comments yet.</p>`;
    } catch (error) {
      listEl.innerHTML = `<p class="tags">⚠️ Comments failed to load.</p>`;
    }
  }

  async function postComment(point) {
    const errEl = document.querySelector("#comment-error");
    const body = document.querySelector("#comment-body").value.trim();
    const name = document.querySelector("#comment-name").value.trim();
    const answer = document.querySelector("#comment-captcha-a").value.trim();
    const showErr = (msg) => { errEl.textContent = msg; errEl.hidden = false; };
    errEl.hidden = true;
    if (!body) return showErr("Write a comment first.");
    if (!captchaState.comment) return showErr("CAPTCHA not ready yet.");
    try {
      await sbRpc("add_comment", {
        p_dispenser_id: point.id, p_author_key: MY_KEY, p_author_name: name,
        p_body: body, p_challenge: captchaState.comment, p_captcha_answer: answer
      });
      if (name) { try { localStorage.setItem("sgwd_display_name", name); } catch (e) {} }
      document.querySelector("#comment-body").value = "";
      document.querySelector("#comment-captcha-a").value = "";
      loadComments(point);
      newCaptcha("comment");
    } catch (error) {
      showErr(`⚠️ ${error.message}`);
      newCaptcha("comment");
    }
  }

  // ------------------------------------------------------------------- pins
  function drawPins(points) {
    if (!markers) return;
    markers.clearLayers();
    points.forEach((point) => {
      const icon = point.status === "unverified" ? pinIconUnverified : pinIcon;
      L.marker([point.lat, point.lon], { icon }).addTo(markers)
        .on("click", () => {
          // A tap-drag zoom that just happened must not open the card.
          if (Date.now() - lastHoldZoomAt < 400) return;
          lastPinTapAt = Date.now();
          if (pendingCardTimer) clearTimeout(pendingCardTimer);
          pendingCardTimer = setTimeout(() => {
            pendingCardTimer = null;
            showCard(point);
          }, 220);
        });
    });
  }

  // One filter set drives pins, list and count together, so the three can
  // never disagree (design review fix). Search text is NOT a filter: it
  // drives the suggestions dropdown (areas change the origin, dispensers
  // open their card), which keeps "search a place" and "filter by name"
  // from being confused.
  const filters = { temp: "", radius: 999999 };
  function applyFilters(points) {
    return points.filter((point) => {
      if (filters.temp) {
        const temps = String((point.tags || {}).temperature || "").split(",").map((s) => s.trim());
        if (!temps.includes(filters.temp)) return false;
      }
      return true;
    });
  }

  function renderListOnly(note = "") {
    const sorted = withDistances(currentOrigin);
    const within = applyFilters(sorted).filter((point) => point.distance <= filters.radius);
    render(within, note);
  }

  function render(points, note = "") {
    drawPins(points);
    if (countEl) countEl.textContent = `${points.length} points`;
    if (!points.length) {
      resultsEl.innerHTML = `<li>No points match. Try a wider radius, or clear the filters.</li>`;
      if (note) setStatus(note);
      return;
    }
    resultsEl.innerHTML = points.map((point) => {
      const tags = point.tags || {};
      const badges = tempBadges(tags.temperature)
        .map((label) => `<span class="badge ${badgeKind(label)}">${escapeHtml(label)}</span>`).join("");
      const meta = [
        tags.level ? `🏢 L${tags.level}` : "",
        tags.operator ? `🏛️ ${tags.operator}` : "",
        point.status === "unverified" ? "🕓 Unverified" : "",
        isCommunity(point) && point.score ? `👍 ${point.score > 0 ? "+" : ""}${point.score}` : ""
      ].filter(Boolean).join(" · ");
      return `<li data-point-id="${escapeHtml(String(point.id))}"><h3>${escapeHtml(point.name)}</h3>
        <span class="distance">${formatDistance(point.distance)}</span><span class="away"> away</span>
        ${tags.description ? `<p class="tags">📍 ${escapeHtml(tags.description)}</p>` : ""}
        ${badges ? `<p class="badges">${badges}</p>` : ""}
        ${meta ? `<p class="tags">${escapeHtml(meta)}</p>` : ""}
        <p><a target="_blank" rel="noopener" href="${directionsUrl(point)}">Get Directions →</a></p></li>`;
    }).join("");
    resultsEl.querySelectorAll("li[data-point-id]").forEach((li) => {
      li.addEventListener("click", (event) => {
        if (event.target.closest("a")) return;
        const base = allPoints.find((p) => String(p.id) === li.dataset.pointId);
        if (base) {
          const found = { ...base, distance: distanceMetres(currentOrigin, base) };
          listPanel.hidden = true; // the card opens under the panel otherwise
          const lt = document.querySelector("#list-toggle-label");
          if (lt) lt.textContent = "List";
          if (map) map.setView([found.lat, found.lon], Math.max(map.getZoom(), 16));
          showCard(found);
        }
      });
    });
    if (note) setStatus(note);
  }

  function withDistances(origin) {
    return allPoints
      .map((point) => ({ ...point, distance: distanceMetres(origin, point) }))
      .sort((a, b) => a.distance - b.distance);
  }

  // ------------------------------------------------------------- data loading
  function rowToPoint(row) {
    return {
      id: row.id, lat: row.lat, lon: row.lon, name: row.name,
      status: row.status, origin: row.origin, score: row.score || 0,
      displayName: row.display_name || "",
      tags: {
        description: row.description || "",
        level: row.level || "",
        temperature: (row.temperature || []).join(", "),
        operator: row.operator || ""
      },
      distance: distanceMetres(currentOrigin, row)
    };
  }

  async function loadDataset() {
    setStatus("⏳ Loading…");
    try {
      // Graduation sweep first: unverified points older than 3 days at +3
      // votes become verified. Fire and forget; the read below is what shows.
      try { await sbRpc("refresh_verification", {}); } catch (error) { /* non-fatal */ }
      const rows = await sbFetch("dispensers_public?select=*&order=id.asc");
      if (!rows || !rows.length) throw new Error("Backend returned no points");
      backendLive = true;
      allPoints = rows.map(rowToPoint).sort((a, b) => a.distance - b.distance);
      try {
        const votes = await sbFetch(`votes?select=dispenser_id,vote&voter_key=eq.${encodeURIComponent(MY_KEY)}`);
        myVotes = new Map((votes || []).map((v) => [v.dispenser_id, v.vote]));
      } catch (error) { /* votes are optional decoration */ }
      render(allPoints, `${allPoints.length} points · distances from map centre · use Near me or search for a place`);
      return;
    } catch (error) {
      backendLive = false;
    }
    // Fallback: the bundled sheet snapshot, so the map still works offline.
    try {
      const response = await fetch("dispensers.json");
      if (!response.ok) throw new Error(`dispensers.json returned HTTP ${response.status}`);
      const data = await response.json();
      allPoints = (data.points || [])
        .map((point) => ({ ...point, distance: distanceMetres(currentOrigin, point) }))
        .sort((a, b) => a.distance - b.distance);
      render(allPoints, `${allPoints.length} points · offline sheet snapshot (community features unavailable)`);
    } catch (error) {
      resultsEl.innerHTML = `<li class="error"><strong>List failed to load.</strong> ${escapeHtml(error.message)}. Check your connection and reload. No locations have been invented.</li>`;
      setStatus("⚠️ List failed to load. Reload.");
    }
  }

  async function reloadPoints(keepId) {
    try {
      const rows = await sbFetch("dispensers_public?select=*&order=id.asc");
      allPoints = rows.map(rowToPoint).sort((a, b) => a.distance - b.distance);
      renderListOnly();
      if (keepId != null) {
        const found = allPoints.find((p) => p.id === keepId);
        if (found) showCard(found);
      }
    } catch (error) {
      setStatus(`⚠️ Refresh failed: ${error.message}`);
    }
  }

  // ------------------------------------------------------------ add/edit form
  const formEl = document.querySelector("#point-form");
  const formState = {
    mode: "add", pointId: null, lat: null, lon: null,
    level: "", temps: new Set(), operator: ""
  };
  const LEVEL_CHIPS = ["B2", "B1", "1", "2", "3", "4", "5+", "Not sure"];
  const TEMP_CHIPS = ["Cold", "Hot", "Room Temperature"];
  const OPERATOR_CHIPS = ["NParks", "PA", "NLB", "SportSG", "NEA", "Town Council", "Other"];

  function chipRow(el, values, selected, onPick, multi = false) {
    el.innerHTML = values.map((v) =>
      `<button type="button" class="chip ${selected.has(v) ? "chip-on" : ""}" data-chip="${escapeHtml(v)}">${escapeHtml(v)}</button>`).join("");
    el.querySelectorAll("[data-chip]").forEach((btn) => {
      btn.addEventListener("click", () => onPick(btn.dataset.chip));
    });
  }

  function paintChips() {
    chipRow(document.querySelector("#form-levels"), LEVEL_CHIPS,
      new Set(formState.level ? [formState.level] : []),
      (v) => { formState.level = formState.level === v ? "" : v; paintChips(); });
    chipRow(document.querySelector("#form-temps"), TEMP_CHIPS, formState.temps,
      (v) => {
        if (formState.temps.has(v)) formState.temps.delete(v);
        else if (formState.temps.size >= 2) { setFormError("Pick at most 2 temperatures."); return; }
        else formState.temps.add(v);
        paintChips();
      }, true);
    chipRow(document.querySelector("#form-operators"), OPERATOR_CHIPS,
      new Set(formState.operator ? [formState.operator] : []),
      (v) => {
        formState.operator = v;
        document.querySelector("#form-operator-text").value = v === "Other" ? "" : v;
        paintChips();
      });
  }

  function setFormError(msg) {
    const el = document.querySelector("#form-error");
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  let formPin = null;
  function setFormCoords(lat, lon, label) {
    formState.lat = lat; formState.lon = lon;
    document.querySelector("#form-coords").textContent =
      lat == null ? "No location picked yet" : `📌 ${label}: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    if (map && lat != null) {
      if (!formPin) {
        formPin = L.marker([lat, lon], { icon: pinIcon, draggable: true, zIndexOffset: 1000 }).addTo(map);
        formPin.on("dragend", () => {
          const p = formPin.getLatLng();
          setFormCoords(p.lat, p.lng, "Pin moved");
        });
      } else {
        formPin.setLatLng([lat, lon]);
      }
    }
    updatePickBar();
  }

  function clearFormPin() {
    if (formPin && map) { map.removeLayer(formPin); }
    formPin = null;
  }

  // ---------------------------------------------------------- map pick mode
  // The form collapses, the user drags the pin on the full map, then
  // confirms (or cancels back to the previous spot).
  const pickBar = document.querySelector("#pick-bar");
  const pickBarText = document.querySelector("#pick-bar-text");
  const pickState = { active: false, prevLat: null, prevLon: null, accuracy: null };
  let pickCircle = null;

  function updatePickBar() {
    if (!pickState.active || formState.lat == null) return;
    let text = `📌 ${formState.lat.toFixed(5)}, ${formState.lon.toFixed(5)}`;
    if (pickState.accuracy) text += ` · GPS ±${Math.round(pickState.accuracy)} m`;
    if (pickState.prevLat != null) {
      const moved = Math.round(distanceMetres(
        { lat: pickState.prevLat, lon: pickState.prevLon },
        { lat: formState.lat, lon: formState.lon }));
      if (moved >= 1) text += ` · moved ${moved} m`;
    }
    pickBarText.textContent = `${text} · drag to adjust`;
    if (pickCircle && formPin) pickCircle.setLatLng(formPin.getLatLng());
  }

  function enterPickMode(keepPrev = false) {
    if (!map) return setFormError("Map not loaded.");
    if (!keepPrev) {
      pickState.prevLat = formState.lat;
      pickState.prevLon = formState.lon;
    }
    if (formState.lat == null) {
      const c = map.getCenter();
      setFormCoords(c.lat, c.lng, "🗺️ Pick from map");
    }
    pickState.active = true;
    formEl.classList.add("picking");
    pickBar.hidden = false;
    if (pickState.accuracy && formPin && !pickCircle) {
      pickCircle = L.circle(formPin.getLatLng(), {
        radius: pickState.accuracy, color: "#0096e6", weight: 1, fillOpacity: 0.12
      }).addTo(map);
    }
    updatePickBar();
    map.setView([formState.lat, formState.lon], Math.max(map.getZoom(), 16));
    map.invalidateSize();
  }

  function exitPickMode(confirmed) {
    if (!confirmed) {
      if (pickState.prevLat == null) {
        clearFormPin();
        setFormCoords(null, null, "");
        formState.lat = null; formState.lon = null;
        document.querySelector("#form-coords").textContent = "No location picked yet";
      } else {
        setFormCoords(pickState.prevLat, pickState.prevLon, "Previous spot");
      }
    }
    pickState.active = false;
    formEl.classList.remove("picking");
    pickBar.hidden = true;
    if (pickCircle && map) { map.removeLayer(pickCircle); }
    pickCircle = null;
    if (map) map.invalidateSize();
  }

  function openForm(mode, point = null) {
    if (!backendLive) { setStatus("⚠️ Community features need the live backend."); return; }
    formState.mode = mode;
    formState.pointId = point ? point.id : null;
    formState.temps = new Set();
    formState.level = ""; formState.operator = "";
    document.querySelector("#form-title").textContent = mode === "add" ? "➕ Add a water point" : "✏️ Edit water point";
    document.querySelector("#form-name").value = point ? point.name : "";
    document.querySelector("#form-desc").value = point ? (point.tags.description || "") : "";
    document.querySelector("#form-operator-text").value = point ? (point.tags.operator || "") : "";
    document.querySelector("#form-password").value = "";
    document.querySelector("#form-displayname").value = (() => { try { return localStorage.getItem("sgwd_display_name") || ""; } catch (e) { return ""; } })();
    document.querySelector("#form-displayname-row").hidden = mode !== "add";
    document.querySelector("#form-captcha-row").hidden = mode !== "add";
    document.querySelector("#form-delete").hidden = mode !== "edit";
    document.querySelector("#form-submit").textContent = mode === "add" ? "Add point" : "Save changes";
    if (point) {
      formState.level = point.tags.level || "";
      formState.operator = point.tags.operator || "";
      (point.tags.temperature || "").split(",").map((s) => s.trim()).filter(Boolean)
        .forEach((t) => { if (TEMP_CHIPS.includes(t)) formState.temps.add(t); });
      setFormCoords(point.lat, point.lon, "Current spot");
      if (map) map.setView([point.lat, point.lon], Math.max(map.getZoom(), 16));
    } else {
      clearFormPin();
      setFormCoords(null, null, "");
    }
    setFormError("");
    paintChips();
    formEl.hidden = false;
    if (mode === "add") newCaptcha("form");
  }

  function closeForm() {
    formEl.hidden = true;
    formEl.classList.remove("picking");
    pickBar.hidden = true;
    pickState.active = false;
    pickState.accuracy = null;
    if (pickCircle && map) { map.removeLayer(pickCircle); }
    pickCircle = null;
    clearFormPin();
  }

  async function submitForm() {
    const name = document.querySelector("#form-name").value.trim();
    const desc = document.querySelector("#form-desc").value.trim();
    const operator = document.querySelector("#form-operator-text").value.trim() || formState.operator;
    const password = document.querySelector("#form-password").value;
    const displayName = document.querySelector("#form-displayname").value.trim();
    setFormError("");
    if (!name) return setFormError("Give the point a name.");
    if (formState.lat == null) return setFormError("Pick a location: use 📍 Use my location or 🗺️ Pick from map.");
    if (password.length < 6) return setFormError("Set an edit password of at least 6 characters. You need it to edit or delete this point later. There is no reset.");
    const payload = {
      p_name: name, p_description: desc, p_level: formState.level,
      p_temperature: [...formState.temps], p_operator: operator,
      p_lat: formState.lat, p_lon: formState.lon
    };
    try {
      if (formState.mode === "add") {
        if (!captchaState.form) return setFormError("CAPTCHA not ready yet.");
        const answer = document.querySelector("#form-captcha-a").value.trim();
        const newId = await sbRpc("add_dispenser", {
          ...payload, p_password: password, p_device_key: MY_KEY,
          p_display_name: displayName,
          p_challenge: captchaState.form, p_captcha_answer: answer
        });
        if (displayName) { try { localStorage.setItem("sgwd_display_name", displayName); } catch (e) {} }
        closeForm();
        setStatus("✅ Point added. It stays 🕓 unverified for at least 3 days, then needs +3 votes to graduate.");
        await reloadPoints(newId);
      } else {
        const rows = await sbRpc("edit_dispenser", { ...payload, p_id: formState.pointId, p_password: password });
        const row = Array.isArray(rows) ? rows[0] : rows;
        if (!row || !row.saved) return setFormError(`⚠️ ${(row && row.error) || "Save failed"}`);
        closeForm();
        setStatus(row.reset_to_unverified
          ? "✅ Saved. Name or location changed, so the point is 🕓 unverified again for 3 days."
          : "✅ Saved.");
        await reloadPoints(formState.pointId);
      }
    } catch (error) {
      setFormError(`⚠️ ${error.message}`);
      if (formState.mode === "add") newCaptcha("form");
    }
  }

  async function deleteFromForm() {
    const password = document.querySelector("#form-password").value;
    if (password.length < 6) return setFormError("Enter the point's edit password to delete it.");
    if (!window.confirm("Delete this point? It will be removed from the map.")) return;
    try {
      const rows = await sbRpc("delete_dispenser", { p_id: formState.pointId, p_password: password });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row || !row.saved) return setFormError(`⚠️ ${(row && row.error) || "Delete failed"}`);
      closeForm();
      cardEl.hidden = true;
      selectedPoint = null;
      setStatus("🗑️ Point deleted.");
      await reloadPoints(null);
    } catch (error) {
      setFormError(`⚠️ ${error.message}`);
    }
  }

  // ------------------------------------------------------------------ wiring
  // Near me: GPS becomes the origin, labelled "Near you". Denial is handled
  // gracefully: the previous origin stays and the status explains the options.
  locateBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setStatus("Location is not available on this device. Search for a place instead.");
      return;
    }
    setStatus("Locating…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        myLocation = { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy };
        applyOrigin(
          { type: "gps", lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy },
          { note: `Near you · GPS ±${Math.round(coords.accuracy)} m · nearest first` });
      },
      () => { setStatus("Location unavailable. Permission may be off. Search for a place, or pan the map and tap Search this area."); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  // ------------------------------------------------------- unified search
  // One search box, two kinds of result: Areas (change the origin, the same
  // code path the old area shortcut buttons used, so results are identical)
  // and Water dispensers (focus the point and open its card).
  const searchInput = document.querySelector("#search-box");
  const searchClearBtn = document.querySelector("#search-clear");
  const suggestEl = document.querySelector("#suggest");

  function hideSuggestions() { if (suggestEl) suggestEl.hidden = true; }

  function buildSuggestions() {
    if (!suggestEl) return;
    const q = searchInput.value.trim().toLowerCase();
    const areas = AREAS.filter((a) => !q || a.name.toLowerCase().includes(q));
    const points = q
      ? withDistances(currentOrigin).filter((p) => {
          const hay = `${p.name} ${(p.tags || {}).description || ""} ${(p.tags || {}).operator || ""}`.toLowerCase();
          return hay.includes(q);
        }).slice(0, 8)
      : [];
    let html = "";
    if (areas.length) {
      html += `<p class="suggest-head">Areas</p>` + areas.map((a) =>
        `<button type="button" class="suggest-item" data-kind="area" data-name="${escapeHtml(a.name)}">
           <span class="suggest-name">${escapeHtml(a.name)}</span><span class="suggest-sub">Area · set as origin</span>
         </button>`).join("");
    }
    if (points.length) {
      html += `<p class="suggest-head">Water dispensers</p>` + points.map((p) =>
        `<button type="button" class="suggest-item" data-kind="point" data-id="${escapeHtml(String(p.id))}">
           <span class="suggest-name">${escapeHtml(p.name)}</span><span class="suggest-sub">${formatDistance(p.distance)} · ${escapeHtml((p.tags || {}).operator || "Water point")}</span>
         </button>`).join("");
    }
    if (!html) html = `<p class="suggest-empty">No matches. Try a town name (e.g. Tampines) or a dispenser name.</p>`;
    suggestEl.innerHTML = html;
    suggestEl.hidden = false;
  }

  function selectArea(name) {
    const area = AREAS.find((a) => a.name === name);
    if (!area) return;
    searchInput.value = area.name;
    searchClearBtn.hidden = false;
    hideSuggestions();
    applyOrigin(
      { type: "place", name: area.name, lat: area.lat, lon: area.lon },
      { zoom: 13, note: `Near ${area.name} · nearest first` });
  }

  function selectPoint(id) {
    const fresh = withDistances(currentOrigin).find((p) => String(p.id) === String(id));
    if (!fresh) return;
    hideSuggestions();
    listPanel.hidden = true;
    const lt = document.querySelector("#list-toggle-label");
    if (lt) lt.textContent = "List";
    if (map) map.setView([fresh.lat, fresh.lon], Math.max(map.getZoom(), 16));
    showCard(fresh);
  }

  if (searchInput) {
    searchInput.addEventListener("focus", buildSuggestions);
    searchInput.addEventListener("input", () => {
      searchClearBtn.hidden = !searchInput.value;
      buildSuggestions();
    });
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { hideSuggestions(); searchInput.blur(); }
    });
  }
  if (suggestEl) {
    suggestEl.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-kind]");
      if (!btn) return;
      if (btn.dataset.kind === "area") selectArea(btn.dataset.name);
      else selectPoint(btn.dataset.id);
    });
  }
  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      if (currentOrigin.type === "place") clearOriginToPrevious();
      else { searchInput.value = ""; searchClearBtn.hidden = true; hideSuggestions(); }
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".search-wrap")) hideSuggestions();
  });

  // ------------------------------------------------------------ filters
  const filterSheet = document.querySelector("#filter-sheet");
  const filtersBtn = document.querySelector("#filters-btn");
  const filtersBadge = document.querySelector("#filters-badge");

  function paintFilterChips() {
    document.querySelectorAll("[data-radius]").forEach((chip) =>
      chip.classList.toggle("chip-on", Number(chip.dataset.radius) === filters.radius));
    document.querySelectorAll("#temp-chips [data-temp]").forEach((chip) =>
      chip.classList.toggle("chip-on", (chip.dataset.temp || "") === filters.temp));
  }

  function updateFilterBadge() {
    const n = countActiveFilters(filters);
    if (filtersBadge) { filtersBadge.hidden = n === 0; filtersBadge.textContent = String(n); }
    updateContextRow();
  }

  function setRadius(value) {
    filters.radius = value;
    paintFilterChips();
    updateFilterBadge();
    renderListOnly();
  }

  function setTemp(value) {
    filters.temp = value;
    paintFilterChips();
    updateFilterBadge();
    renderListOnly();
  }

  function openFilters() {
    if (filterSheet) filterSheet.hidden = false;
    if (filtersBtn) filtersBtn.setAttribute("aria-expanded", "true");
  }
  function closeFilters() {
    if (filterSheet) filterSheet.hidden = true;
    if (filtersBtn) filtersBtn.setAttribute("aria-expanded", "false");
  }
  if (filtersBtn) filtersBtn.addEventListener("click", () => {
    if (filterSheet && filterSheet.hidden) openFilters(); else closeFilters();
  });
  const filtersCloseBtn = document.querySelector("#filters-close");
  if (filtersCloseBtn) filtersCloseBtn.addEventListener("click", closeFilters);
  const filtersDoneBtn = document.querySelector("#filters-done");
  if (filtersDoneBtn) filtersDoneBtn.addEventListener("click", closeFilters);
  document.querySelectorAll("[data-radius]").forEach((chip) =>
    chip.addEventListener("click", () => setRadius(Number(chip.dataset.radius))));
  document.querySelectorAll("#temp-chips [data-temp]").forEach((chip) =>
    chip.addEventListener("click", () => setTemp(chip.dataset.temp || "")));
  const filtersResetBtn = document.querySelector("#filters-reset");
  if (filtersResetBtn) filtersResetBtn.addEventListener("click", () => { setRadius(999999); setTemp(""); });

  // ------------------------------------------------------------ list toggle
  const listPanel = document.querySelector("#list-panel");
  const listToggleLabel = document.querySelector("#list-toggle-label");
  document.querySelector("#list-toggle").addEventListener("click", () => {
    listPanel.hidden = !listPanel.hidden;
    if (listToggleLabel) listToggleLabel.textContent = listPanel.hidden ? "List" : "Map";
  });
  document.querySelector("#list-close").addEventListener("click", () => {
    listPanel.hidden = true;
    if (listToggleLabel) listToggleLabel.textContent = "List";
  });

  // -------------------------------------------- "Search this area" on pan
  if (map) {
    map.on("moveend", () => {
      const c = map.getCenter();
      searchAreaBtn.hidden = distanceMetres(currentOrigin, { lat: c.lat, lon: c.lng }) <= 300;
      updateContextRow();
    });
  }
  if (searchAreaBtn) {
    searchAreaBtn.addEventListener("click", () => {
      if (!map) return;
      const c = map.getCenter();
      searchAreaBtn.hidden = true;
      applyOrigin({ type: "centre", lat: c.lat, lon: c.lng },
        { moveMap: false, note: "From map centre · nearest first" });
    });
  }

  document.querySelector("#add-fab").addEventListener("click", () => openForm("add"));
  document.querySelector("#form-close").addEventListener("click", closeForm);
  document.querySelector("#form-submit").addEventListener("click", submitForm);
  document.querySelector("#form-delete").addEventListener("click", deleteFromForm);
  document.querySelector("#form-use-gps").addEventListener("click", () => {
    if (!navigator.geolocation) return setFormError("No geolocation on this device.");
    setFormError("");
    pickState.prevLat = formState.lat;
    pickState.prevLon = formState.lon;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        pickState.accuracy = coords.accuracy;
        setFormCoords(coords.latitude, coords.longitude, "📍 My location");
        enterPickMode(true); // show the spot on the map so the user can check and fine-tune it
        if (map) map.setView([coords.latitude, coords.longitude], 17);
      },
      () => setFormError("Location unavailable. Try 🗺️ Pick from map."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
  document.querySelector("#form-use-centre").addEventListener("click", () => enterPickMode());
  document.querySelector("#pick-confirm").addEventListener("click", () => exitPickMode(true));
  document.querySelector("#pick-cancel").addEventListener("click", () => exitPickMode(false));
  if (map) {
    map.on("click", (event) => {
      if (Date.now() - lastHoldZoomAt < 400) return; // a tap-drag zoom just ended
      if (Date.now() - lastPinTapAt < 100) return; // this click belongs to a pin tap
      // A genuine empty-map tap also cancels a card a pin tap was deferring.
      if (pendingCardTimer) { clearTimeout(pendingCardTimer); pendingCardTimer = null; }
      if (!formEl.hidden) {
        setFormCoords(event.latlng.lat, event.latlng.lng, "Pin moved");
        return;
      }
      // Tapping the map outside the detail card closes it. A pin tap also
      // reaches this handler, so ignore the click that just opened the card.
      if (!cardEl.hidden && Date.now() - cardOpenedAt > 350) {
        cardEl.hidden = true;
        selectedPoint = null;
      }
    });
  }
  document.addEventListener("click", (event) => {
    if (event.target && event.target.id === "comment-post" && selectedPoint) postComment(selectedPoint);
  });
  // No text selection anywhere outside form fields: on iOS a double-tap
  // was selecting the zoom control's "+" and popping the Copy callout
  // mid-gesture (reported on device with a screenshot, 29 Dec).
  document.addEventListener("selectstart", (event) => {
    if (!event.target.closest || !event.target.closest("input, textarea")) event.preventDefault();
  });

  drawOriginMarker();
  updateOriginUI();
  paintFilterChips();
  updateFilterBadge();
  loadDataset();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
}
