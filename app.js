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
  let pinMarkers = [];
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
  function makePinElement(unverified) {
    const el = document.createElement("div");
    el.className = unverified ? "water-pin water-pin-unverified" : "water-pin";
    el.innerHTML = unverified
      ? pinSvg("#a8c8d8", "#7fa8bd", 0.55) // paler pin inside the 3-day unverified window
      : pinSvg("#2dd4ee", "#0096e6", 1);
    return el;
  }

  // Accuracy rings (GPS blue dot, pick-mode circle) are DOM divs whose pixel
  // size depends on zoom, so they are registered here and resized on move.
  const ringMarkers = []; // { el, getPos, metres }
  function ringElement() {
    const el = document.createElement("div");
    el.className = "acc-ring";
    return el;
  }
  function sizeRings() {
    if (!map) return;
    ringMarkers.forEach((r) => {
      const pos = r.getPos();
      if (!pos || pos.lat == null) return;
      const c = map.project([pos.lon, pos.lat]);
      const east = map.project([pos.lon + r.metres / (111320 * Math.cos(pos.lat * Math.PI / 180)), pos.lat]);
      const d = Math.max(12, Math.abs(east.x - c.x) * 2);
      r.el.style.width = `${d}px`;
      r.el.style.height = `${d}px`;
    });
  }
  function removeMarker(marker) {
    if (!marker) return;
    if (marker.__ringEntry) {
      const i = ringMarkers.indexOf(marker.__ringEntry);
      if (i >= 0) ringMarkers.splice(i, 1);
    }
    marker.remove();
  }

  // The stock Protomaps style has no labels for the POIs people navigate by
  // (malls, stations), estate names or HDB block numbers, even though the
  // tile data carries them. Add them as extra symbol layers.
  function addCustomLabelLayers() {
    if (!map || map.getLayer("sgwd-pois-major")) return;
    const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const poiPaint = {
      "text-color": dark ? "#e8eef2" : "#3d5a68",
      "text-halo-color": dark ? "#16232b" : "#ffffff",
      "text-halo-width": 1.6
    };
    try {
      // Add order matters: MapLibre places later layers first, so the last
      // added wins label collisions. Block numbers go first (lowest
      // priority): there are hundreds of them and they crowded out estate
      // names (Alkaff Lakeview never placed). Major POIs go last.
      map.addLayer({
        id: "sgwd-block-numbers", type: "symbol", source: "protomaps", "source-layer": "buildings", minzoom: 16,
        filter: ["has", "addr_housenumber"],
        layout: { "text-field": ["get", "addr_housenumber"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-padding": 2 },
        paint: { "text-color": dark ? "#c8d6de" : "#5b7a88", "text-halo-color": dark ? "#16232b" : "#ffffff", "text-halo-width": 1.4 }
      });
      map.addLayer({
        id: "sgwd-pois-residential", type: "symbol", source: "protomaps", "source-layer": "pois", minzoom: 15,
        filter: ["==", ["get", "kind"], "residential"],
        layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-max-width": 9, "text-padding": 2 },
        paint: poiPaint
      });
      map.addLayer({
        id: "sgwd-pois-major", type: "symbol", source: "protomaps", "source-layer": "pois", minzoom: 14,
        filter: ["in", ["get", "kind"], ["literal", ["mall", "station", "hospital", "school"]]],
        layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": ["Noto Sans Medium"], "text-size": 12, "text-max-width": 9, "text-padding": 2 },
        paint: poiPaint
      });
    } catch (e) { /* stock labels still work without ours */ }
  }

  if (window.maplibregl) {
    const darkMode = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    // MapLibre GL + the Protomaps hosted style: the exact stack busrouter.sg
    // uses. WebGL is why it stays smooth: loaded vector data is reprojected
    // on the GPU and parent tiles stay on screen, scaled, until finer tiles
    // arrive, so zooming never flashes blank the way the old Leaflet canvas
    // renderer (protomaps-leaflet) did. The key is a client-side tile key,
    // public by design like the Supabase anon key. MapLibre zoom runs one
    // lower than Leaflet for the same view (512px tiles vs 256px).
    map = new maplibregl.Map({
      container: "map",
      // Style generated from @protomaps/basemaps (tools/gen-style.mjs) over
      // the v4 tiles: the hosted v2 style points at v3 tiles, whose schema
      // renames kind to pmap:kind and drops building housenumbers entirely,
      // which silently killed the mall/estate/block labels.
      style: darkMode ? "mapstyle-dark.json" : "mapstyle-light.json",
      center: [SINGAPORE.lon, SINGAPORE.lat],
      zoom: 11,
      maxZoom: 18,
      attributionControl: { compact: true }
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    // Native one-handed double-tap-drag zoom (the gesture the hand-rolled
    // Leaflet version imitated) and double-click zoom.
    if (map.tapDragZoom) map.tapDragZoom.enable();
    if (map.doubleClickZoom) map.doubleClickZoom.enable();
    map.on("style.load", addCustomLabelLayers);
    map.on("move", sizeRings);
    map.on("zoomstart", () => {
      // Any zoom takes precedence over a pin tap's deferred card.
      if (pendingCardTimer) { clearTimeout(pendingCardTimer); pendingCardTimer = null; }
      lastHoldZoomAt = Date.now();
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
    const wrap = document.createElement("div");
    wrap.className = "gps-wrap";
    let ringEntry = null;
    if (accuracy) {
      const ring = ringElement();
      wrap.appendChild(ring);
      ringEntry = { el: ring, getPos: () => ({ lat, lon }), metres: accuracy };
    }
    const dot = document.createElement("div");
    dot.className = "blue-dot";
    wrap.appendChild(dot);
    const marker = new maplibregl.Marker({ element: wrap, anchor: "center" }).setLngLat([lon, lat]);
    if (ringEntry) { ringMarkers.push(ringEntry); marker.__ringEntry = ringEntry; }
    return marker;
  }

  function drawMyLocationMarker() {
    if (!map) return;
    if (myLocationMarker) { removeMarker(myLocationMarker); myLocationMarker = null; }
    // When the origin IS the GPS fix, the origin marker already is the dot.
    if (myLocation && currentOrigin.type !== "gps") {
      myLocationMarker = blueDot(myLocation.lat, myLocation.lon, myLocation.accuracy).addTo(map);
      sizeRings();
    }
  }

  function drawOriginMarker() {
    if (!map) return;
    if (originMarker) { removeMarker(originMarker); originMarker = null; }
    if (currentOrigin.type === "gps") {
      originMarker = blueDot(currentOrigin.lat, currentOrigin.lon, currentOrigin.accuracy).addTo(map);
    } else {
      // Place and centre origins get a quiet target ring, not a "you" dot.
      const el = document.createElement("div");
      el.className = "origin-ring";
      originMarker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([currentOrigin.lon, currentOrigin.lat]).addTo(map);
    }
    drawMyLocationMarker();
    sizeRings();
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
    if (moveMap && map) map.jumpTo({ center: [next.lon, next.lat], zoom: zoom ?? Math.max(map.getZoom(), next.type === "gps" ? 14 : 12) });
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
    if (map) map.jumpTo({ center: [target.lon, target.lat], zoom: Math.max(map.getZoom(), 11) });
    renderListOnly();
  }

  let allPoints = [];
  const cardEl = document.querySelector("#card");
  const wrapEl = document.querySelector("#card-wrap");
  const miniEl = document.querySelector("#card-mini");
  const countEl = document.querySelector("#count");
  function setCardHidden(v) { wrapEl.hidden = v; cardEl.hidden = v; }
  miniEl.addEventListener("click", () => { cardEl.scrollTo({ top: 0, behavior: "smooth" }); });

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

    const miniTemps = tempBadges(tags.temperature).map((label) => label.split(" ")[0]).join("");
    miniEl.innerHTML = `<div class="card-mini-row">💧 <span class="mini-name">${escapeHtml(point.name)}</span><span class="mini-dist">${formatDistance(point.distance)}</span>${miniTemps ? `<span class="mini-temps">${miniTemps}</span>` : ""}</div>`;
    cardEl.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <button id="card-close" type="button" aria-label="Close">✕</button>
      <h3>${escapeHtml(point.name)}</h3>
      <div class="card-hero"><span class="card-big">${formatDistance(point.distance)}</span><span class="card-away">away · straight-line from ${escapeHtml(originShortLabel())}</span></div>
      ${badges ? `<p class="badges">${badges}</p>` : ""}
      ${rows.join("")}
      <a class="card-go" target="_blank" rel="noopener" href="${directionsUrl(point)}">Get Directions →</a>
      ${community}`;
    setCardHidden(false);
    cardEl.scrollTop = 0;
    wrapEl.style.setProperty("--p", "0");
    wrapEl.classList.remove("mini-on");
    let miniP = 0, miniSnapTimer = null, miniSnapAnim = null;
    const setMiniP = (p) => {
      miniP = p;
      wrapEl.style.setProperty("--p", p.toFixed(3));
      wrapEl.classList.toggle("mini-on", p >= 1);
    };
    const snapMini = () => {
      const target = miniP >= 0.5 ? 1 : 0;
      if (miniP === target) return;
      const from = miniP, start = performance.now();
      cancelAnimationFrame(miniSnapAnim);
      const step = (now) => {
        const t = Math.min(1, (now - start) / 160);
        setMiniP(from + (target - from) * (1 - Math.pow(1 - t, 3)));
        if (t < 1) miniSnapAnim = requestAnimationFrame(step);
      };
      miniSnapAnim = requestAnimationFrame(step);
    };
    cardEl.onscroll = () => {
      cancelAnimationFrame(miniSnapAnim);
      setMiniP(Math.min(1, Math.max(0, cardEl.scrollTop / 170)));
      clearTimeout(miniSnapTimer);
      miniSnapTimer = setTimeout(snapMini, 90);
    };
    document.querySelector("#card-close").addEventListener("click", () => { setCardHidden(true); selectedPoint = null; });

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
    if (!map) return;
    pinMarkers.forEach((m) => m.remove());
    pinMarkers = points.map((point) => {
      const marker = new maplibregl.Marker({
        element: makePinElement(point.status === "unverified"), anchor: "bottom"
      }).setLngLat([point.lon, point.lat]).addTo(map);
      marker.getElement().addEventListener("click", (event) => {
        event.stopPropagation();
        // A tap-drag zoom that just happened must not open the card.
        if (Date.now() - lastHoldZoomAt < 400) return;
        lastPinTapAt = Date.now();
        if (pendingCardTimer) clearTimeout(pendingCardTimer);
        pendingCardTimer = setTimeout(() => {
          pendingCardTimer = null;
          showCard(point);
        }, 220);
      });
      return marker;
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
          if (map) map.jumpTo({ center: [found.lon, found.lat], zoom: Math.max(map.getZoom(), 15) });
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
        formPin = new maplibregl.Marker({
          element: makePinElement(false), anchor: "bottom", draggable: true
        }).setLngLat([lon, lat]).addTo(map);
        formPin.on("dragend", () => {
          const p = formPin.getLngLat();
          setFormCoords(p.lat, p.lng, "Pin moved");
        });
      } else {
        formPin.setLngLat([lon, lat]);
      }
    }
    updatePickBar();
  }

  function clearFormPin() {
    if (formPin) { formPin.remove(); }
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
    if (pickCircle && formPin) {
      const p = formPin.getLngLat();
      pickCircle.setLngLat([p.lng, p.lat]);
      sizeRings();
    }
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
      pickCircle = blueDot(formState.lat, formState.lon, pickState.accuracy).addTo(map);
      // The pick ring follows the form pin, not a fixed spot.
      if (pickCircle.__ringEntry) {
        pickCircle.__ringEntry.getPos = () => ({ lat: formState.lat, lon: formState.lon });
      }
      sizeRings();
    }
    updatePickBar();
    map.jumpTo({ center: [formState.lon, formState.lat], zoom: Math.max(map.getZoom(), 15) });
    map.resize();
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
    if (pickCircle) { removeMarker(pickCircle); }
    pickCircle = null;
    if (map) map.resize();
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
      if (map) map.jumpTo({ center: [point.lon, point.lat], zoom: Math.max(map.getZoom(), 15) });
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
    if (pickCircle) { removeMarker(pickCircle); }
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
      setCardHidden(true);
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
      { zoom: 12, note: `Near ${area.name} · nearest first` });
  }

  function selectPoint(id) {
    const fresh = withDistances(currentOrigin).find((p) => String(p.id) === String(id));
    if (!fresh) return;
    hideSuggestions();
    listPanel.hidden = true;
    const lt = document.querySelector("#list-toggle-label");
    if (lt) lt.textContent = "List";
    if (map) map.jumpTo({ center: [fresh.lon, fresh.lat], zoom: Math.max(map.getZoom(), 15) });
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
        if (map) map.jumpTo({ center: [coords.longitude, coords.latitude], zoom: 16 });
      },
      () => setFormError("Location unavailable. Try 🗺️ Pick from map."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
  document.querySelector("#form-use-centre").addEventListener("click", () => enterPickMode());
  document.querySelector("#pick-confirm").addEventListener("click", () => exitPickMode(true));
  document.querySelector("#pick-cancel").addEventListener("click", () => exitPickMode(false));
  if (map) {
    // MapLibre fires "click" after drags too, unlike Leaflet, so remember
    // where the press started and ignore clicks that end far from it.
    let downPoint = null;
    map.getContainer().addEventListener("pointerdown", (event) => {
      downPoint = { x: event.clientX, y: event.clientY };
    }, true);
    map.on("click", (event) => {
      if (Date.now() - lastHoldZoomAt < 400) return; // a zoom gesture just ended
      if (Date.now() - lastPinTapAt < 100) return; // this click belongs to a pin tap
      if (downPoint && event.originalEvent &&
          Math.abs(event.originalEvent.clientX - downPoint.x) +
          Math.abs(event.originalEvent.clientY - downPoint.y) > 8) return; // it was a drag
      // A genuine empty-map tap also cancels a card a pin tap was deferring.
      if (pendingCardTimer) { clearTimeout(pendingCardTimer); pendingCardTimer = null; }
      if (!formEl.hidden) {
        setFormCoords(event.lngLat.lat, event.lngLat.lng, "Pin moved");
        return;
      }
      // Tapping the map outside the detail card closes it. A pin tap also
      // reaches this handler, so ignore the click that just opened the card.
      if (!cardEl.hidden && Date.now() - cardOpenedAt > 350) {
        setCardHidden(true);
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
