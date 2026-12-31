// No private pages, API responses, vehicle media, portal URLs or session data in Cache Storage.
const prefix = "claritauto-public-";
const version = prefix + "2";
const fallback = "/offline.html";
const files = [
  fallback,
  "/manifest.webmanifest",
  "/claritauto-mark.svg",
  "/claritauto-icon-180.png",
  "/claritauto-icon-192.png",
  "/claritauto-icon-512.png",
];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(files)));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith(prefix) && n !== version).map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.open(version)).match(fallback)),
    );
  } else if (!url.search && files.includes(url.pathname)) {
    event.respondWith(
      caches.open(version).then(async (cache) => (await cache.match(request)) || fetch(request)),
    );
  }
});
