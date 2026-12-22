"use strict";
const assert = require("node:assert");
const fs = require("node:fs");
const { distanceMetres, formatDistance, escapeHtml, overpassQuery, normalise, tempBadges } = require("./app.js");
assert.deepStrictEqual(tempBadges("Cold, Hot"), ["❄️ Cold", "🔥 Hot"]);
assert.deepStrictEqual(tempBadges("Room Temperature"), ["🌡️ Room temp"]);
assert.deepStrictEqual(tempBadges("Unsure"), ["❓ Temp unsure"]);
assert.deepStrictEqual(tempBadges(""), []);

// City Hall to Bugis is roughly 1 km.
const d = distanceMetres({ lat: 1.2903, lon: 103.8520 }, { lat: 1.3005, lon: 103.8559 });
assert.ok(d > 1000 && d < 1300, `unexpected distance ${d}`);
assert.strictEqual(distanceMetres({ lat: 1.35, lon: 103.82 }, { lat: 1.35, lon: 103.82 }), 0);
assert.strictEqual(formatDistance(420), "420 m");
assert.strictEqual(formatDistance(2400), "2.4 km");
assert.strictEqual(escapeHtml('<img onerror="x">'), "&lt;img onerror=&quot;x&quot;&gt;");
assert.match(overpassQuery(1.35, 103.82, 2000), /amenity"="drinking_water/);
assert.match(overpassQuery(1.35, 103.82, 2000), /around:2000,1\.35,103\.82/);

const points = normalise([
  { type: "node", id: 2, lat: 1.36, lon: 103.82, tags: {} },
  { type: "node", id: 1, lat: 1.3505, lon: 103.82, tags: { name: "Test point" } },
  { type: "node", id: 3, lat: 1.3505, lon: 103.82, tags: {} },
  { type: "way", id: 4, center: { lat: 1.355, lon: 103.82 }, tags: {} }
], { lat: 1.35, lon: 103.82 });
assert.strictEqual(points.length, 3, "duplicates removed, way centres kept");
assert.strictEqual(points[0].name, "Test point", "nearest first");

const manifest = JSON.parse(fs.readFileSync("manifest.webmanifest", "utf8"));
assert.strictEqual(manifest.display, "standalone");
assert.ok(manifest.icons.length >= 2);
for (const file of ["index.html", "styles.css", "app.js", "sw.js", "icons/icon.svg"]) {
  assert.ok(fs.existsSync(file), `${file} exists`);
}
assert.match(fs.readFileSync("app.js", "utf8"), /enableHighAccuracy: true/);
console.log("All tests passed");
