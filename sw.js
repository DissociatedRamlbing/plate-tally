/* Plate Tally service worker: lets the app open with no connection.
   The copy kept on the phone is shown at once, whatever the connection is doing. A fresh copy is fetched
   in the background and takes over when it differs. Calls to the database and the reader are never touched. */
const CACHE = 'plate-tally-shell-v2';
const SHELL = ['./index.html', './manifest.json', './vendor-supabase.js', './icon-180.png', './icon-192.png', './icon-512.png'];
const PAGE = new URL('./index.html', self.location).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(SHELL.map(u => fetch(u, { cache: 'reload' }).then(r => { if (r.ok) return c.put(new URL(u, self.location).href, r); }).catch(() => {}))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
/* The one name each kept file goes by: the folder address and index.html are the same page, and ?x=1 is ignored. */
function keyFor(req) {
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return u.href;
  u.search = ''; u.hash = '';
  if (u.pathname.endsWith('/')) u.pathname += 'index.html';
  return u.href;
}
async function refresh(req, key, cache, had) {
  const same = new URL(req.url).origin === self.location.origin;
  const fresh = await fetch(same ? key : req, same ? { cache: 'no-cache' } : undefined);
  if (!fresh || !(fresh.ok || fresh.type === 'opaque')) return fresh;
  let changed = false;
  if (key === PAGE && had) {
    const [a, b] = await Promise.all([had.text(), fresh.clone().text()]);
    changed = a !== b;
  }
  await cache.put(key, fresh.clone());
  if (changed) {   /* tell the open page; twice, because a page that is still loading cannot be reached yet */
    const tell = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach(c => c.postMessage({ type: 'updated' }));
    await tell(); await new Promise(r => setTimeout(r, 3000)); await tell();
  }
  return fresh;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin && !FONT_HOSTS.includes(u.hostname)) return;   /* database, reader, maps: straight to the network */
  if (u.origin === self.location.origin && u.pathname.endsWith('/sw.js')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), key = keyFor(req);
    const kept = await cache.match(key);
    if (kept) {                                   /* open from the phone now; update quietly behind it */
      e.waitUntil(refresh(req, key, cache, kept.clone()).catch(() => {}));   /* a copy, since the page reads the original */
      return kept;
    }
    return refresh(req, key, cache, null);        /* first time: there is nothing to show but the network's answer */
  })());
});
