// Service worker for the QR reporter (registered with scope /m/ by the reporter page).
// It only makes the page open without signal: the last copy of each machine page, plus the
// scripts and styles it needs. Reports are queued in IndexedDB by the page itself and sent
// when the connection returns, so nothing here touches the API.

const VERSION = "v1";
const PAGES = `bitacora-pages-${VERSION}`;
const ASSETS = `bitacora-assets-${VERSION}`;
// In development asset URLs are reused across rebuilds, so they are fetched fresh when online.
const DEV = new URL(self.location.href).searchParams.has("dev");
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("bitacora-") && key !== PAGES && key !== ASSETS) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

/** Network first; the cached copy when the network fails or is slower than `timeout`. */
async function networkFirst(request, cacheName, timeout) {
  const cache = await caches.open(cacheName);
  const network = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  });
  network.catch(() => {}); // awaited below, or abandoned when the cache answers first
  try {
    if (!timeout) return await network;
    return await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeout)),
    ]);
  } catch (err) {
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
    return network.catch(() => {
      throw err;
    });
  }
}

/** Hashed build assets never change: serve from cache, fetch once. */
async function cacheFirst(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

// The first visit happens before this worker controls the page, so the page sends its own URL
// and the assets it loaded, to be ready for the next visit without signal. Everything is
// fetched at once (signal in the field can drop any second); a reply port, if given, hears
// how many assets are cached when done.
self.addEventListener("message", (event) => {
  const { type, page, assets } = event.data ?? {};
  if (type !== "cache") return;
  const ours = (u, prefix) => {
    try {
      const url = new URL(u, self.location.origin);
      return url.origin === self.location.origin && url.pathname.startsWith(prefix);
    } catch {
      return false;
    }
  };
  event.waitUntil(
    (async () => {
      const [pageCache, assetCache] = await Promise.all([caches.open(PAGES), caches.open(ASSETS)]);
      const jobs = (Array.isArray(assets) ? assets : [])
        .filter((u) => ours(u, "/_next/static/"))
        .map(async (u) => {
          if (await assetCache.match(u, { ignoreVary: true })) return;
          const res = await fetch(u).catch(() => null);
          if (res?.ok) await assetCache.put(u, res);
        });
      if (typeof page === "string" && ours(page, "/m/")) {
        jobs.push(
          fetch(page, { credentials: "omit" })
            .then((res) => (res.ok ? pageCache.put(page, res) : undefined))
            .catch(() => {}),
        );
      }
      await Promise.all(jobs);
      event.ports[0]?.postMessage({ assets: (await assetCache.keys()).length });
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && url.pathname.startsWith("/m/")) {
    event.respondWith(networkFirst(request, PAGES, PAGE_TIMEOUT_MS));
  } else if (url.pathname.startsWith("/_next/static/") || url.pathname === "/icon.svg") {
    event.respondWith(DEV ? networkFirst(request, ASSETS) : cacheFirst(request));
  }
});
