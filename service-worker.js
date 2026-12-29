const CACHE_NAME = "comprae-v1.1.0";
const APP_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./js/main.js",
  "./js/utils.js",
  "./js/state.js",
  "./js/ui.js",
  "./js/comparator.js",
  "./js/history.js",
  "./js/backup.js",
  "./js/cloud.js",
  "./manifest.webmanifest",
  "./icon.svg"
];
const OPTIONAL_FILES = ["./firebase-config.js"];

self.addEventListener("install", event =>
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        await cache.addAll(APP_FILES);
        await Promise.all(
          OPTIONAL_FILES.map(url =>
            fetch(url)
              .then(res => (res.ok ? cache.put(url, res) : null))
              .catch(() => null)
          )
        );
      })
      .then(() => self.skipWaiting())
  )
);

self.addEventListener("activate", event =>
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // SDK do Firebase (URLs versionadas): cache-first para o app abrir offline
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const res = await fetch(event.request);
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      })
    );
    return;
  }

  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      const networkFetch = fetch(event.request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => cached || caches.match("./index.html"));

      return cached || networkFetch;
    })
  );
});
