const VERSION = 'v21';
const OFFLINE_CACHE = 'offline-audio';
const COVER_CACHE = 'covers-' + VERSION;
const MAX_COVERS = 80; // caché de carátulas acotada: nitidez sin llenar el móvil

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== COVER_CACHE && k !== OFFLINE_CACHE).map(k => caches.delete(k))))
    .then(() => clients.claim())
));

async function trimCovers(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_COVERS))) {
    await cache.delete(key);
  }
}

// Solo gestiona estáticos propios y carátulas. NO toca la API, el audio
// (Range) ni métodos distintos de GET.
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || r.headers.has('range')) return;

  const isCover = r.destination === 'image' && u.origin !== location.origin &&
    /(googleusercontent\.com|ytimg\.com|audius|jamendo|mzstatic\.com)/.test(u.hostname);
  if (isCover) {
    e.respondWith(caches.open(COVER_CACHE).then(async cache => {
      const hit = await cache.match(r);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok || res.type === 'opaque') {
        cache.put(r, res.clone()).then(() => trimCovers(cache)).catch(() => {});
      }
      return res;
    }).catch(() => fetch(r)));
    return;
  }

  if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(r).catch(() => caches.match(r).then(hit => hit || Response.error())));
});
