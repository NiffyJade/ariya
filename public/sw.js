// Ariya service worker: lets the check-in scanner pages reload with no signal.
// Deliberately narrow. It only touches:
//   - full page loads of /gate/<token> and /dashboard/events/<id>/checkin (network first, cached copy as fallback)
//   - the app's own static files under /_next/static/ (cache first, they are content-hashed)
// Everything else (API calls, server actions, other pages) goes straight to the network untouched.
const VERSION = "v1";
const PAGES = `ariya-pages-${VERSION}`;
const ASSETS = `ariya-assets-${VERSION}`;
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("ariya-") && key !== PAGES && key !== ASSETS) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

const isScannerPage = (url) => /^\/gate\/[a-f0-9]{36}\/?$/.test(url.pathname) || /^\/dashboard\/events\/[0-9a-f-]{36}\/checkin\/?$/.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      }),
    );
    return;
  }

  if (request.mode === "navigate" && isScannerPage(url)) {
    event.respondWith(
      caches.open(PAGES).then(async (cache) => {
        const cached = await cache.match(request.url);
        try {
          // Only give up on a slow network when there is a saved copy to fall back to
          const network = fetch(request);
          const res = cached
            ? await Promise.race([network, new Promise((_, reject) => setTimeout(() => reject(new Error("slow network")), NETWORK_TIMEOUT_MS))])
            : await network;
          // Never save a redirect (e.g. to /login after a session expired) as the scanner page
          if (res.ok && !res.redirected && new URL(res.url).pathname === url.pathname) cache.put(request.url, res.clone());
          return res;
        } catch (err) {
          if (cached) return cached;
          throw err;
        }
      }),
    );
  }
});
