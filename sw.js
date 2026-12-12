/* Service worker : l'appli fonctionne hors ligne, et les morceaux de carte déjà vus restent disponibles. */
const VERSION = 'mv-v113';
const SHELL = ['./', 'index.html', 'tokens.css', 'style.css', 'app.js', 'info.js', 'info.css', 'prep.js', 'prep.css', 'carnet.js', 'carnet.css', 'album.js', 'objets.js', 'drive.js', 'desktop.js', 'desktop.css', 'objets.css', 'nav.js', 'nav.css', 'importer.js', 'importer.css', 'pochette.js', 'demenagement.js', 'voir.html', 'voir.js', 'data/pays.json', 'manifest.webmanifest',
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
    .then(dropOpaqueTiles).then(() => self.clients.claim()));
});
/* 10/12 : les morceaux de carte gardés « opaques » (sans CORS) étaient comptés ~7 Mo chacun par le navigateur,
   au risque de saturer la place et de faire effacer tout le site (photos, journal). On les retire une fois ;
   ceux gardés par « Hors ligne » sont déjà propres et restent. */
async function dropOpaqueTiles() {
  try {
    const c = await caches.open(TILES);
    for (const k of await c.keys()) {
      if (!/tile\.openstreetmap\.org|server\.arcgisonline\.com/.test(k.url)) continue;
      const r = await c.match(k);
      if (!r || r.type === 'opaque' || !r.ok) await c.delete(k);
    }
  } catch (err) { /* rien de grave : on garde le cache tel quel */ }
}
// délai au-delà duquel on ouvre la version gardée de l'appli (wifi de gare qui ne répond pas, métro à une barre)
const NET_WAIT = 3000;
let slowUntil = 0;  // après un délai dépassé, les fichiers suivants sortent tout de suite de la version gardée (30 s)
const withTimeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('lent')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });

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
    const isTile = /tile\.openstreetmap\.org$|server\.arcgisonline\.com$/.test(url.hostname);
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      // on demande en CORS (réponse lisible, comptée à sa vraie taille) ; si le serveur refuse, l'image s'affiche quand même
      let res = null;
      try { res = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); } catch (err) { /* pas de CORS ou pas de réseau */ }
      if (!res) {
        try { res = await fetch(req); } catch (err) { return new Response('', { status: 504 }); }
        // une photo opaque se garde encore (peu nombreuses), jamais un morceau de carte
        if (!isTile && res.type === 'opaque') { c.put(req, res.clone()); if (Math.random() < 0.02) trimTiles(); }
        return res;
      }
      if (res.ok) { c.put(req, res.clone()); if (Math.random() < 0.02) trimTiles(); }
      return res;
    }));
    return;
  }
  // fichiers de l'appli : réseau d'abord (mises à jour), sinon cache
  if (url.origin === self.location.origin) {
    // réseau d'abord (toujours la dernière version publiée), mais au bout de 3 s sans réponse on ouvre la version gardée ;
    // la réponse du réseau, si elle arrive plus tard, met quand même le cache à jour pour la fois suivante
    const net = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    });
    const kept = () => caches.match(req, { ignoreSearch: true }).then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : null));
    const wait = Date.now() < slowUntil ? 0 : NET_WAIT;
    e.respondWith(withTimeout(net, wait).catch(async () => { slowUntil = Date.now() + 30000; return (await kept()) || net; })
      .catch(() => kept().then((r) => r || new Response('', { status: 504 }))));
    e.waitUntil(net.catch(() => null));
  }
});
