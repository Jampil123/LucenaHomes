// Service worker for the installed web app (PWA). Caches only this site's own files so the app opens
// quickly and still loads its screens when offline. API and Supabase requests (other origins) are never
// cached — balances and ledgers always come from the server.
const CACHE = 'kapitpondo-v1';
const MAX_ENTRIES = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/', '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(key);
}

async function put(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  await trim(cache);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pages: always try the network so a new deploy shows up right away; fall back to the cached app shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => { event.waitUntil(put('/', res.clone())); return res; })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Build files have content hashes in their names, so a cached copy never goes stale.
  if (url.pathname.startsWith('/_expo/static/')) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((res) => { event.waitUntil(put(request, res.clone())); return res; })),
    );
    return;
  }

  // Everything else on this site (icons, fonts, images): cached copy first, refreshed in the background.
  event.respondWith(
    caches.match(request).then((hit) => {
      const network = fetch(request).then((res) => { event.waitUntil(put(request, res.clone())); return res; });
      if (hit) { network.catch(() => {}); return hit; }
      return network;
    }),
  );
});
