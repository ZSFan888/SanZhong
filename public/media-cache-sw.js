const CACHE = "sanzhong-media-v1";
const LIMIT = 120;
const MAX_BYTES = 30 * 1024 * 1024;
const BUDGET = 180 * 1024 * 1024;
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("message", (event) => {
  if (event.data?.type !== "remove-media" || !Array.isArray(event.data.urls))
    return;
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      for (const path of event.data.urls) {
        const url = new URL(path, self.location.origin);
        if (
          url.origin === self.location.origin &&
          /^\/media\/[a-f0-9-]{36}$/.test(url.pathname)
        )
          await cache.delete(url.href);
      }
    }),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    !/^\/media\/[a-f0-9-]{36}$/.test(url.pathname) ||
    request.headers.has("Range")
  )
    return;
  event.respondWith(
    (async () => {
      let cache;
      try {
        cache = await caches.open(CACHE);
        const existing = await cache.match(request.url);
        if (existing) return existing;
      } catch {
        /* Browser storage may be unavailable. */
      }
      const response = await fetch(request);
      const length = Number(response.headers.get("Content-Length"));
      if (
        cache &&
        response.status === 200 &&
        response.headers.get("Content-Type")?.startsWith("image/") &&
        length > 0 &&
        length <= MAX_BYTES
      ) {
        event.waitUntil(
          (async () => {
            try {
              await cache.put(request.url, response.clone());
              const keys = await cache.keys();
              let stored = 0;
              for (let i = keys.length - 1; i >= 0; i--) {
                const saved = await cache.match(keys[i]);
                stored += Number(saved?.headers.get("Content-Length") || 0);
                if (keys.length - i > LIMIT || stored > BUDGET)
                  await cache.delete(keys[i]);
              }
            } catch {
              /* Never block media when storage is full. */
            }
          })(),
        );
      }
      return response;
    })(),
  );
});
