/* Plate Tally service worker: lets the app open with no connection.
   The page and its few files are fetched fresh whenever the network answers, and served from the
   copy kept on the phone when it does not. Calls to the database and the reader are never touched. */
const CACHE = 'plate-tally-shell-v1';
const SHELL = ['./', './index.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const shellRequest = req => {
  if (req.method !== 'GET') return false;
  const u = new URL(req.url);
  return u.origin === self.location.origin || u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
};
self.addEventListener('fetch', e => {
  if (!shellRequest(e.request)) return;                       /* database, reader, maps: straight to the network */
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await Promise.race([fetch(e.request), new Promise((_, rej) => setTimeout(rej, 4000))]);
      if (fresh && (fresh.ok || fresh.type === 'opaque')) cache.put(e.request, fresh.clone()).catch(() => {});
      return fresh;
    } catch (err) {
      const kept = await cache.match(e.request, { ignoreSearch: true });
      if (kept) return kept;
      throw err;
    }
  })());
});
