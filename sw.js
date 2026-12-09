/* Service worker : l'appli fonctionne hors ligne, et les morceaux de carte déjà vus restent disponibles. */
const VERSION = 'mv-v68';
const SHELL = ['./', 'index.html', 'tokens.css', 'style.css', 'app.js', 'info.js', 'info.css', 'prep.js', 'prep.css', 'carnet.js', 'carnet.css', 'album.js', 'objets.js', 'drive.js', 'desktop.js', 'desktop.css', 'objets.css', 'nav.js', 'nav.css', 'importer.js', 'importer.css', 'voir.html', 'voir.js', 'data/pays.json', 'manifest.webmanifest',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
  'fonts/caveat-latin-600-normal.woff2', 'fonts/caveat-latin-700-normal.woff2', 'fonts/nunito-latin-400-normal.woff2',
  'fonts/nunito-latin-600-normal.woff2', 'fonts/nunito-latin-700-normal.woff2', 'fonts/nunito-latin-800-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon.png', 'icons/apple-touch-icon.png'];
const TILES = 'mv-tiles';
const MAX_TILES = 20000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== TILES).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try {
    const c = await caches.open(TILES); const keys = await c.keys();
    for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
  } finally { trimming = false; }
}

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // tuiles de carte : cache d'abord (hors ligne), sinon réseau
  if (/tile\.openstreetmap\.org$|server\.arcgisonline\.com$|(^|\.)wikimedia\.org$|fbcdn\.net$/.test(url.hostname) && !url.pathname.startsWith('/w/api.php')) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); if (Math.random() < 0.02) trimTiles(); }
        return res;
      } catch (err) { return new Response('', { status: 504 }); }
    }));
    return;
  }
  // fichiers de l'appli : réseau d'abord (mises à jour), sinon cache
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {  // no-cache : toujours la dernière version publiée
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
  }
});
