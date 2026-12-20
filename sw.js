// Offline support: the app's own files are fetched fresh when online and served
// from the cache when offline; map tiles, fonts and Wikipedia photos are kept once seen.
const VERSION = 'v8';
const SHELL = `shell-${VERSION}`;
const RUNTIME = 'runtime-v1';
const TILES = 'tiles-v1';
const MAX_TILES = 1500;
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'trip.json', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    // no-cache: always check with the server (GitHub Pages lets browsers keep files for 10 minutes otherwise),
    // so a new version shows on the next open instead of mixing old code with new data.
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: false });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    await cache.put(req, res.clone());
    if (limit) {
      const keys = await cache.keys();
      for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
    }
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // The app's own files are small: always try the network so updates show up,
    // and fall back to the cache when offline.
    e.respondWith(networkFirst(req, SHELL));
  } else if (url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(cacheFirst(req, TILES, MAX_TILES));
  } else if (url.hostname === 'upload.wikimedia.org' || url.hostname.endsWith('fonts.gstatic.com') || url.hostname === 'fonts.googleapis.com') {
    e.respondWith(cacheFirst(req, RUNTIME));
  } else if (url.hostname === 'en.wikipedia.org') {
    e.respondWith(networkFirst(req, RUNTIME));
  }
});
