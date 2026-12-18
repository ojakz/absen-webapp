/* Presensi service worker â€” app shell.
   Network-first for HTML, app.js, styles.css so deploys land quickly;
   cache-first for icons/manifest. Other origins/POSTs never cached. */
<<<<<<< HEAD
const CACHE = 'presensi-v31';
const SHELL = ['/', '/favicon.png', '/icon-192.png', '/manifest.webmanifest', '/styles.css', '/app.js', '/riwayat', '/riwayat.html', '/notifikasi', '/notifikasi.html', '/inbox', '/inbox.html', '/admin', '/admin.html', '/akun', '/akun.html'];
=======
const CACHE = 'presensi-v33';
const SHELL = ['/', '/favicon.png', '/icon-192.png', '/manifest.webmanifest', '/styles.css', '/app.js', '/riwayat', '/riwayat.html', '/notifikasi', '/notifikasi.html', '/admin', '/admin.html', '/akun', '/akun.html'];
>>>>>>> d44fce8587b8e9f059812740f39296b9ca6e3f64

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
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (!SHELL.includes(url.pathname)) return;
  // Network-first: HTML, app.js, styles.css (and all page variants)
  if (url.pathname === '/' || /^\/(riwayat|notifikasi|inbox|admin|akun)(\.html)?$/.test(url.pathname) || url.pathname === '/app.js' || url.pathname === '/styles.css') {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  // Cache-first for other shell files.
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
