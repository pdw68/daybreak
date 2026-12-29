// Daybreak offline cache. The version comes from version.js: change it there.
importScripts('version.js')
const VERSION = 'daybreak-' + self.DAYBREAK.version
// The read-aloud engine (the voice folder) is only fetched and kept once someone listens.
// Change this number if anything in that folder changes.
const VOICE = 'voice-daybreak-1'
const SHELL = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'version.js',
  'js/app.js', 'js/store.js', 'js/books.js', 'js/reader.js', 'js/sync.js', 'js/ui.js', 'js/confetti.js', 'js/backup.js', 'js/notes.js', 'js/listen.js', 'js/trivia.js', 'trivia/random.json', 'trivia/books.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'fonts/bricolage.woff2', 'fonts/literata.woff2', 'fonts/literata-italic.woff2', 'fonts/atkinson.woff2', 'fonts/atkinson-italic.woff2', 'fonts/lexend.woff2',
  ...['view', 'epub', 'epubcfi', 'progress', 'overlayer', 'text-walker', 'paginator', 'fixed-layout', 'search', 'vendor/zip'].map(f => `vendor/foliate/${f}.js`)]

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(async () => { if (await caches.has('daybreak-v1')) self.skipWaiting() })))   // 1.0 had no update button
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting() })
// Other apps on this GitHub Pages address have caches of their own, so only clear ours.
const old = k => (k.startsWith('daybreak-') && k !== VERSION) || (/^voice-daybreak-\d/.test(k) && k !== VOICE)
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(old).map(k => caches.delete(k)))).then(() => self.clients.claim())))
// These headers let the voice use several processor cores. GitHub Pages can't send them, so they are added here.
const open = r => { const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }) }
const voice = async r => { const c = await caches.open(VOICE), hit = await c.match(r, { ignoreSearch: true }); if (hit) return hit; const n = await fetch(r); if (n.ok) await c.put(r, n.clone()); return n }
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url)
  if (r.method !== 'GET' || r.cache === 'no-store' || u.origin !== location.origin) return
  e.respondWith((u.pathname.includes('/voice/') ? voice(r) : caches.open(VERSION).then(async c => (await c.match(r.mode === 'navigate' ? 'index.html' : r, { ignoreSearch: true })) ?? fetch(r))).then(open))
})
