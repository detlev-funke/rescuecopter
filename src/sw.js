// Legt das komplette Spiel im Cache ab, danach läuft es ohne Netz.
// Eine neue Version wird im Hintergrund geladen und wartet, bis der Spieler sie übernimmt (src/update.ts).
const CACHE = 'rescuecopter-__VERSION__';
const FILES = __FILES__; // [Pfad, Prüfsumme]
// Am Browser-Cache vorbei und mit Prüfsumme: So mischen sich nie alte und neue Dateien. Passt etwas nicht, bleibt die alte Version.
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map(([f, integrity]) => new Request(f, { cache: 'reload', integrity }))))));
self.addEventListener('message', (e) => { if (e.data === 'übernehmen') self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('rescuecopter-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: CACHE }).then((r) => r || fetch(e.request)));
});
