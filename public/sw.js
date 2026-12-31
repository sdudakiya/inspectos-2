// No private pages, API responses, vehicle media, portal URLs or session data in Cache Storage.
const prefix = "claritauto-public-";
const version = prefix + "3";
const fallback = "/offline.html";
const maxAssetEntries = 128;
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
  } else if (!url.search && url.pathname.startsWith("/assets/")) {
    // Vite fingerprints these public JS/CSS chunks. Keep visited chunks for
    // offline route navigation; never cache API responses or rendered pages.
    event.respondWith(
      caches.open(version).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          await cache.put(request, response.clone());
          const assets = (await cache.keys()).filter((entry) =>
            new URL(entry.url).pathname.startsWith("/assets/"),
          );
          for (const stale of assets.slice(0, Math.max(0, assets.length - maxAssetEntries)))
            await cache.delete(stale);
        }
        return response;
      }),
    );
  }
});
