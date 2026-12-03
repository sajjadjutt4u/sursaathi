// Offline support for phones (https only). Network first: when online you always get the
// newest version automatically (no manual updates); when offline the saved copy is used.
const CACHE = 'sursaathi';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'swar.js', 'synth.js', 'lessons.js', 'guides.js', 'scoring.js',
  'store.js', 'cloud.js', 'harmonium.js', 'pitch-core.js', 'pitch-worklet.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.url.includes('/api/') || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-store' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
