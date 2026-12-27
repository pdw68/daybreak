// Daybreak offline cache. The version comes from version.js: change it there.
importScripts('version.js')
const VERSION = 'daybreak-' + self.DAYBREAK.version
const SHELL = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'version.js',
  'js/app.js', 'js/store.js', 'js/books.js', 'js/reader.js', 'js/sync.js', 'js/ui.js', 'js/confetti.js', 'js/backup.js', 'js/notes.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'fonts/bricolage.woff2', 'fonts/literata.woff2', 'fonts/literata-italic.woff2', 'fonts/atkinson.woff2', 'fonts/atkinson-italic.woff2', 'fonts/lexend.woff2',
  ...['view', 'epub', 'epubcfi', 'progress', 'overlayer', 'text-walker', 'paginator', 'fixed-layout', 'search', 'vendor/zip'].map(f => `vendor/foliate/${f}.js`)]

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(async () => { if (await caches.has('daybreak-v1')) self.skipWaiting() })))   // 1.0 had no update button
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting() })
// Other apps on this GitHub Pages address have caches of their own, so only clear ours.
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('daybreak-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => {
  const r = e.request
  if (r.method !== 'GET' || r.cache === 'no-store' || new URL(r.url).origin !== location.origin) return
  e.respondWith(caches.open(VERSION).then(async c => (await c.match(r.mode === 'navigate' ? 'index.html' : r, { ignoreSearch: true })) ?? fetch(r)))
})
