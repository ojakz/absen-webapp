/* Presensi service worker — app shell.
   The HTML ("/") is NETWORK-FIRST so a new deploy reaches users on their
   next visit; the cache is only the offline fallback. The other shell
   files (favicon, icons, manifest) are cache-first — they change rarely.
   Everything else — Supabase auth/data/storage, Google Fonts, CDN, and
   all POSTs — always goes to the network and is never cached, so login,
   selfie upload and attendance can never serve a stale or offline copy.
   Bump CACHE on any sw.js change so old clients drop the previous cache. */
const CACHE = 'presensi-v14';
const SHELL = ['/', '/favicon.png', '/icon-192.png', '/manifest.webmanifest', '/styles.css', '/app.js', '/riwayat', '/riwayat.html', '/notifikasi', '/notifikasi.html', '/admin', '/admin.html', '/akun', '/akun.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only same-origin GETs, only the shell files. Anything else (Supabase,
  // fonts, CDN, POST/PUT/DELETE) falls through to the network untouched.
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (!SHELL.includes(url.pathname)) return;
  // HTML: network first, cache only when offline.
  if (url.pathname === '/' || /^\/(riwayat|notifikasi|admin|akun)(\.html)?$/.test(url.pathname)) {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  // Static shell files: cache first.
  event.respondWith(
    caches.match(event.request).then((hit) => {
      if (hit) return hit;
      return fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      });
    })
  );
});
