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

if (typeof module !== "undefined") {
  module.exports = { distanceMetres, formatDistance, escapeHtml, overpassQuery, normalise };
}

if (typeof document !== "undefined") {
  const statusEl = document.querySelector("#status");
  const resultsEl = document.querySelector("#results");
  const locateBtn = document.querySelector("#locate");
  let map = null;
  let markers = null;
  let originMarker = null;
  let currentOrigin = { ...SINGAPORE };

  if (window.L) {
    map = L.map("map").setView([SINGAPORE.lat, SINGAPORE.lon], 12);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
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
      L.circleMarker([origin.lat, origin.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#1677ff", fillOpacity: 1 }),
      ...(accuracy ? [L.circle([origin.lat, origin.lon], { radius: accuracy, color: "#1677ff", weight: 1, fillOpacity: 0.12 })] : [])
    ]).addTo(map);
    map.setView([origin.lat, origin.lon], 15);
  }

  function render(points, note = "") {
    if (markers) markers.clearLayers();
    if (!points.length) {
      resultsEl.innerHTML = `<li>No mapped drinking-water points found in this radius. Try 5 km. OpenStreetMap coverage is incomplete, so this does not mean none exists.</li>`;
      return;
    }
    resultsEl.innerHTML = points.map((point) => {
      const useful = ["access", "fee", "opening_hours", "wheelchair", "description", "addr:street"]
        .filter((key) => point.tags[key])
        .map((key) => `${key.replace("addr:", "")}: ${point.tags[key]}`).join(" · ");
      const directions = `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lon}&travelmode=walking`;
      const osm = `https://www.openstreetmap.org/${point.id}`;
      if (markers) {
        L.marker([point.lat, point.lon]).addTo(markers)
          .bindPopup(`<strong>${escapeHtml(point.name)}</strong><br>${formatDistance(point.distance)} away<br><a target="_blank" rel="noopener" href="${directions}">Walking directions</a>`);
      }
      return `<li><h3>${escapeHtml(point.name)}</h3>
        <span class="distance">${formatDistance(point.distance)}</span> straight-line
        ${useful ? `<p class="tags">${escapeHtml(useful)}</p>` : ""}
        <p><a target="_blank" rel="noopener" href="${directions}">Walking directions</a> · <a target="_blank" rel="noopener" href="${osm}">OpenStreetMap record</a></p></li>`;
    }).join("");
    if (note) setStatus(note);
  }

  async function search(origin, label) {
    const radius = Number(document.querySelector("#radius").value);
    setStatus(`Searching OpenStreetMap within ${radius / 1000} km of ${label}…`);
    locateBtn.disabled = true;
    try {
      const response = await fetch(OVERPASS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams({ data: overpassQuery(origin.lat, origin.lon, radius) })
      });
      if (!response.ok) throw new Error(`Overpass returned HTTP ${response.status}`);
      const data = await response.json();
      const points = normalise(data.elements || [], origin);
      // Cache public pins and their distances only. Do not cache origin coordinates.
      localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), points }));
      render(points, `${points.length} mapped point(s) found. Nearest first. Coverage is incomplete and unverified.`);
    } catch (error) {
      // No fake pins on failure. Offer clearly labelled cached public pins if present.
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached?.points?.length) {
        render(cached.points, `Live search failed (${error.message}). Showing public pins cached ${new Date(cached.savedAt).toLocaleString()}; distances are from that earlier search. Tap search again to retry.`);
      } else {
        resultsEl.innerHTML = `<li class="error"><strong>Live search failed.</strong> ${escapeHtml(error.message)}. Check your connection and tap search again. No locations have been invented.</li>`;
        setStatus("Could not reach OpenStreetMap. Please retry.");
      }
    } finally {
      locateBtn.disabled = false;
    }
  }

  locateBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setStatus("This browser has no geolocation. Pick a manual area or search the map centre.");
      return;
    }
    setStatus("Asking for precise location…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const origin = { lat: coords.latitude, lon: coords.longitude };
        showOrigin(origin, coords.accuracy);
        setStatus(`Location found, accuracy about ${Math.round(coords.accuracy)} m.`);
        search(origin, `you (accuracy about ${Math.round(coords.accuracy)} m)`);
      },
      (error) => {
        setStatus(`Location unavailable: ${error.message}. Pick a manual area below, move the map, or search the map centre.`);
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

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
}
