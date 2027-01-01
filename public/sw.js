const CACHE_NAME = 'ev-data-viewer-v0.8.0';
const CORE_ASSETS = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;
  if (request.headers.has('range')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);

      // Navigation : toujours privilégier le réseau pour charger le dernier index.html.
      if (request.mode === 'navigate') {
        try {
          const response = await fetch(request, { cache: 'no-store' });
          if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => undefined);
            cache.put('./index.html', response.clone()).catch(() => undefined);
          }
          return response;
        } catch (error) {
          const fallback =
            (await cache.match(request)) ?? (await cache.match('./index.html'));
          if (fallback) return fallback;
          throw error;
        }
      }

      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response && response.ok && response.type === 'basic') {
          if (!/\.(m4a|mp3|wav|ogg|aac|flac|opus)$/i.test(url.pathname)) {
            cache.put(request, response.clone()).catch(() => undefined);
          }
        }
        return response;
      } catch (error) {
        throw error;
      }
    })(),
  );
});
