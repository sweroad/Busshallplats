// Appskalet cachas så att appen går att öppna även utan nät. Avgångarna hämtas alltid från nätet.
// Höj VERSION när filerna ändras.

const VERSION = 'v10';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'js/app.js',
  'js/api.js',
  'js/store.js',
  'js/departures.js',
  'js/geo.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Egna filer: från nätet så att nya versioner syns direkt, från cachen när nätet saknas.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      try {
        const res = await fetch(event.request, { cache: 'no-cache' }); // fråga alltid servern om nyare version
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      } catch {
        return (await cache.match(event.request, { ignoreSearch: true })) ?? Response.error();
      }
    }),
  );
});
