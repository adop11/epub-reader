// Keeps the reader working offline. Books themselves live in IndexedDB.
// Change VERSION whenever you publish new files so devices pick them up.
const VERSION = 'epub-reader-v14';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest',
  'app.js', 'vendor/jszip.min.js', 'vendor/msal-browser.min.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const fonts = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== location.origin && !fonts) return; // OneDrive and sign-in go straight to the network
  // Network first for the app's own files (so updates arrive), cache when offline.
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      // same-origin: skip the browser's HTTP cache so a new version shows on the next open, without Ctrl+F5
      const res = url.origin === location.origin ? await fetch(url.href, {cache: 'no-cache'}) : await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(url.origin === location.origin ? url.href : req, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(req, {ignoreSearch: true})) ||
             (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});
