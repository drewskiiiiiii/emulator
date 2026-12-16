// Precaches the app and EmulatorJS (scripts + cores) so everything works offline.
// build.mjs fills in VERSION and PRECACHE.
const VERSION = "__VERSION__";
const PRECACHE = [/*__PRECACHE__*/];
const CACHE = `romhack-arcade-${VERSION}`;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("romhack-arcade-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  // play.html?id=... is the same file for every game.
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(req, { ignoreSearch: req.mode === "navigate" }))
    .then(hit => hit || fetch(req)));
});
