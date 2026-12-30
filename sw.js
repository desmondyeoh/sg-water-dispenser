const CACHE = "sg-water-dispenser-v42";
const SHELL = ["./", "index.html", "styles.css", "app.js", "mapstyle-light.json", "mapstyle-dark.json", "dispensers.json", "manifest.webmanifest", "icons/icon.svg", "icons/icon-maskable.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Network-first: a new deploy must reach returning users on the next load.
  // The previous cache-first handler could keep serving the first version
  // (with no pins on load) indefinitely. Cache is only the offline fallback.
  event.respondWith(
    fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match(event.request).then((cached) => cached || caches.match("index.html")))
  );
});
