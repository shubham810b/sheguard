const CACHE_NAME = 'sanket-shell-v20';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=20',
  './js/heroScroll.js?v=20',
  './js/app.js?v=20',
  './js/apiClient.js',
  './js/mapsService.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './assets/logo.png?v=16',
  './assets/hero-mobile.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.includes('/api/') || event.request.method !== 'GET') {
    return;
  }
  const fetchReq = url.origin === self.location.origin
    ? new Request(event.request, { cache: 'no-cache' })
    : event.request;

  event.respondWith(
    fetch(fetchReq)
      .then((resp) => {
        if (resp && resp.status === 200 && url.origin === self.location.origin) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
