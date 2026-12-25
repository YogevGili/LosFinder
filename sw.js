// App shell for offline use. Map tiles are handled by js/tiles.js, never here:
// that way online-only imagery is never stored.
const V = "shell-__BUILD__";
const SHELL = ["./", "app.css", "manifest.webmanifest", "icons/icon-180.png", "vendor/maplibre-gl.css", "vendor/maplibre-gl.mjs", "vendor/maplibre-gl-worker.mjs", "vendor/maplibre-contour.mjs", "vendor/fflate.mjs",
  ...["main", "geo", "core", "png", "tiles", "files", "style", "analysis.worker"].map((n) => `js/${n}.js`)];
self.addEventListener("install", (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("shell-") && n !== V).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return;
  const rel = u.pathname.slice(scope.pathname.length);
  if (rel === "dem/index.json") {
    e.respondWith(caches.open("dem-index").then(async (c) => {
      try { const r = await fetch(e.request); if (r.ok) await c.put(rel, r.clone()); return r; } catch (err) { return (await c.match(rel)) || Response.error(); }
    }));
  } else if (!rel.startsWith("dem/")) e.respondWith(caches.open(V).then((c) => c.match(rel || "./", { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
