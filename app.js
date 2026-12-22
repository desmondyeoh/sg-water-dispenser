"use strict";

const SINGAPORE = { lat: 1.3521, lon: 103.8198 };
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const CACHE_KEY = "sg-water-last-results-v1"; // pins only, never the user's location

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
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}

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
  module.exports = { distanceMetres, formatDistance, escapeHtml, overpassQuery, normalise, tempBadges, badgeKind };
}

if (typeof document !== "undefined") {
  const statusEl = document.querySelector("#status");
  const resultsEl = document.querySelector("#results");
  const locateBtn = document.querySelector("#locate");
  let map = null;
  let markers = null;
  let originMarker = null;
  let currentOrigin = { ...SINGAPORE };

  // Custom droplet pin built from inline SVG. The old code used Leaflet's
  // default marker PNGs, which fail to render when their image files do not
  // load, leaving an apparently empty map. A divIcon has no image dependency.
  const pinIcon = window.L ? L.divIcon({
    className: "water-pin",
    html: '<svg viewBox="0 0 24 32" width="28" height="36" aria-hidden="true"><defs><linearGradient id="pinGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2dd4ee"/><stop offset="1" stop-color="#0096e6"/></linearGradient></defs><path d="M12 0C6.5 0 2 4.6 2 10.2 2 17.5 12 32 12 32s10-14.5 10-21.8C22 4.6 17.5 0 12 0z" fill="url(#pinGrad)" stroke="#fff" stroke-width="1.6"/><path d="M12 6.2c-2 2.7-3.4 4.9-3.4 6.9a3.4 3.4 0 1 0 6.8 0c0-2-1.4-4.2-3.4-6.9z" fill="#ffffff"/></svg>',
    iconSize: [26, 34],
    iconAnchor: [13, 34],
    popupAnchor: [0, -32]
  }) : null;

  if (window.L) {
    map = L.map("map", { zoomControl: false }).setView([SINGAPORE.lat, SINGAPORE.lon], 12);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    // Esri World Street Map basemap: clean, Google-Maps-like street styling,
    // no API key needed. CARTO Voyager was tried on 22 Dec 2026 and its tiles
    // render an "API KEY REQUIRED" watermark, so it was replaced. The official
    // Google Maps JavaScript API also needs a personal API key with billing,
    // so it cannot be dropped in without Desmond's Google Cloud account.
    const darkMode = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (darkMode) {
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 16,
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ'
      }).addTo(map);
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16 }).addTo(map);
    } else {
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, TomTom, 2012'
      }).addTo(map);
    }
    markers = L.layerGroup().addTo(map);
  } else {
    document.querySelector("#map-fallback").hidden = false;
    document.querySelector("#map").hidden = true;
  }

  function setStatus(text) { statusEl.textContent = text; }

  function showOrigin(origin, accuracy) {
    currentOrigin = origin;
    if (!map) return;
    if (originMarker) originMarker.remove();
    originMarker = L.layerGroup([
      L.circleMarker([origin.lat, origin.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#0096e6", fillOpacity: 1 }),
      ...(accuracy ? [L.circle([origin.lat, origin.lon], { radius: accuracy, color: "#0096e6", weight: 1, fillOpacity: 0.12 })] : [])
    ]).addTo(map);
    map.setView([origin.lat, origin.lon], 15);
  }

  let allPoints = [];
  const cardEl = document.querySelector("#card");
  const countEl = document.querySelector("#count");

  function directionsUrl(point) {
    return `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lon}&travelmode=walking`;
  }

  function showCard(point) {
    const tags = point.tags || {};
    const badges = tempBadges(tags.temperature)
      .map((label) => `<span class="badge ${badgeKind(label)}">${escapeHtml(label)}</span>`).join("");
    const rows = [];
    if (tags.description) rows.push(`<p>📍 ${escapeHtml(tags.description)}</p>`);
    if (tags.level) rows.push(`<p>🏢 Level ${escapeHtml(tags.level)}</p>`);
    if (tags.operator) rows.push(`<p>🏛️ ${escapeHtml(tags.operator)}</p>`);
    if (tags.verified) rows.push(`<p>✅ ${escapeHtml(tags.verified.replace(/^Verified:\s*/i, ""))}</p>`);
    cardEl.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <button id="card-close" type="button" aria-label="Close">✕</button>
      <h3>${escapeHtml(point.name)}</h3>
      <div class="card-hero"><span class="card-big">${formatDistance(point.distance)}</span><span class="card-away">🚶 away</span></div>
      ${badges ? `<p class="badges">${badges}</p>` : ""}
      ${rows.join("")}
      <a class="card-go" target="_blank" rel="noopener" href="${directionsUrl(point)}">Get Directions →</a>`;
    cardEl.hidden = false;
    document.querySelector("#card-close").addEventListener("click", () => { cardEl.hidden = true; });
  }

  function drawPins(points) {
    if (!markers) return;
    markers.clearLayers();
    points.forEach((point) => {
      L.marker([point.lat, point.lon], { icon: pinIcon }).addTo(markers)
        .on("click", () => showCard(point));
    });
  }

  function render(points, note = "") {
    drawPins(allPoints.length ? allPoints : points);
    if (countEl && allPoints.length) countEl.textContent = `💧 ${allPoints.length} points`;
    if (!points.length) {
      resultsEl.innerHTML = `<li>🚫 None in this radius. Try 🎯 All.</li>`;
      return;
    }
    resultsEl.innerHTML = points.map((point) => {
      const tags = point.tags || {};
      const badges = tempBadges(tags.temperature)
        .map((label) => `<span class="badge ${badgeKind(label)}">${escapeHtml(label)}</span>`).join("");
      const meta = [
        tags.level ? `🏢 L${tags.level}` : "",
        tags.operator ? `🏛️ ${tags.operator}` : "",
        tags.verified ? "✅" : ""
      ].filter(Boolean).join(" · ");
      return `<li><h3>${escapeHtml(point.name)}</h3>
        <span class="distance">${formatDistance(point.distance)}</span><span class="away"> 🚶 away</span>
        ${tags.description ? `<p class="tags">📍 ${escapeHtml(tags.description)}</p>` : ""}
        ${badges ? `<p class="badges">${badges}</p>` : ""}
        ${meta ? `<p class="tags">${escapeHtml(meta)}</p>` : ""}
        <p><a target="_blank" rel="noopener" href="${directionsUrl(point)}">Get Directions →</a></p></li>`;
    }).join("");
    if (note) setStatus(note);
  }

  function withDistances(origin) {
    return allPoints
      .map((point) => ({ ...point, distance: distanceMetres(origin, point) }))
      .sort((a, b) => a.distance - b.distance);
  }

  async function search(origin, label) {
    if (!allPoints.length) await loadDataset();
    if (!allPoints.length) return;
    const radius = Number(document.querySelector("#radius").value);
    const sorted = withDistances(origin);
    // Keep every pin on the map, with distances from this origin.
    allPoints = sorted;
    const within = sorted.filter((point) => point.distance <= radius);
    render(within, radius > 100000 ? `💧 ${sorted.length} points · nearest to ${label} first` : `💧 ${within.length} within ${radius / 1000} km of ${label} · nearest first`);
  }

  async function loadDataset() {
    setStatus("⏳ Loading…");
    try {
      const response = await fetch("dispensers.json");
      if (!response.ok) throw new Error(`dispensers.json returned HTTP ${response.status}`);
      const data = await response.json();
      allPoints = (data.points || [])
        .map((point) => ({ ...point, distance: distanceMetres(currentOrigin, point) }))
        .sort((a, b) => a.distance - b.distance);
      render(allPoints, `💧 ${allPoints.length} points · 📄 Watercooler Datapoint sheet · tap 📍 bottom-right for your location`);
    } catch (error) {
      resultsEl.innerHTML = `<li class="error"><strong>List failed to load.</strong> ${escapeHtml(error.message)}. Check your connection and reload. No locations have been invented.</li>`;
      setStatus("⚠️ List failed to load. Reload.");
    }
  }

  locateBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setStatus("⚠️ No geolocation. Pick an area chip.");
      return;
    }
    setStatus("📍 Locating…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const origin = { lat: coords.latitude, lon: coords.longitude };
        showOrigin(origin, coords.accuracy);
        setStatus(`📍 You · ±${Math.round(coords.accuracy)} m`);
        search(origin, `you (accuracy about ${Math.round(coords.accuracy)} m)`);
      },
      (error) => {
        setStatus(`⚠️ Location unavailable. Pick an area chip.`);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  document.querySelector("#search-centre").addEventListener("click", () => {
    const centre = map ? map.getCenter() : currentOrigin;
    const origin = { lat: centre.lat, lon: centre.lng ?? centre.lon };
    showOrigin(origin);
    search(origin, "the map centre");
  });

  document.querySelectorAll("[data-area]").forEach((button) => {
    button.addEventListener("click", () => {
      const [lat, lon] = button.dataset.area.split(",").map(Number);
      showOrigin({ lat, lon });
      search({ lat, lon }, button.textContent);
    });
  });

  const listPanel = document.querySelector("#list-panel");
  document.querySelector("#list-toggle").addEventListener("click", () => { listPanel.hidden = !listPanel.hidden; });
  document.querySelector("#list-close").addEventListener("click", () => { listPanel.hidden = true; });

  loadDataset();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
}
