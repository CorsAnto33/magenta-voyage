'use strict';
/* Magenta Voyage : carte de voyage, temps de trajet, planning par jour.
   Tout est stocké sur le téléphone (localStorage). Services gratuits :
   OpenStreetMap (carte), Nominatim (recherche d'adresses), OSRM via routing.openstreetmap.de (trajets). */

const STORE_KEY = 'mv.data.v1';
const CACHE_KEY = 'mv.routes.v1';
// Couleurs lues dans tokens.css (charte : DESIGN.md). Ne jamais écrire de couleur en dur ici :
// tok('ink'), tok('day-3'), tok('magenta')…
const ROOT_STYLE = getComputedStyle(document.documentElement);
// mémorisé : relire un style calculé après un changement de la page force le navigateur à tout recalculer (saccades du zoom)
const TOK = {}; const tok = (name) => TOK[name] || (TOK[name] = ROOT_STYLE.getPropertyValue('--' + name).trim());
// teintes des jours : --day-1, --day-2… autant qu'il y en a dans tokens.css
const COLORS = [];
for (let i = 1; tok('day-' + i); i++) COLORS.push(tok('day-' + i));
const UNPLANNED = tok('day-none');
const OSRM = 'https://routing.openstreetmap.de/';
const MODES = {
  auto:  { label: 'Pied + train', how: '', auto: true },
  train: { label: 'Train', how: 'en train', transit: true },
  foot:  { label: 'À pied', how: 'à pied', path: 'routed-foot/', profile: 'foot', speed: 4.5 },
  car:   { label: 'Voiture', how: 'en voiture', path: 'routed-car/', profile: 'driving', speed: 60 },
  bike:  { label: 'Vélo', how: 'à vélo', path: 'routed-bike/', profile: 'bike', speed: 15 },
  plane: { label: 'Avion', how: 'en avion', speed: 750 },
};
const NOMINATIM = 'https://nominatim.openstreetmap.org/';
const AUTO_WALK_M = 1500; // en mode Auto : à pied sous 1,5 km, sinon train/transports
const TRANSITOUS = 'https://api.transitous.org/api/';

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const flag = (cc) => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '';
function fmtDur(sec) {
  if (sec == null || isNaN(sec)) return '—';
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return h + ' h' + (r ? ' ' + String(r).padStart(2, '0') : '');
  const d = Math.floor(h / 24);
  return d + ' j ' + (h % 24) + ' h';
}
function fmtDist(m) {
  if (m == null || isNaN(m)) return '';
  return m < 1000 ? Math.round(m) + ' m' : (m < 10000 ? (m / 1000).toFixed(1).replace('.', ',') : Math.round(m / 1000)) + ' km';
}
function haversine(a, b) {
  const R = 6371000, toR = (x) => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function hhmm(totalMin) {
  const m = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}
function frHour(totalMin) { const [h, m] = hhmm(totalMin).split(':'); return (+h) + '\u00a0h' + (m !== '00' ? '\u00a0' + m : ''); }
function parseHHMM(s) { const [h, m] = String(s || '09:00').split(':').map(Number); return (h || 0) * 60 + (m || 0); }
/** Date du jour sur le téléphone (et non en heure de Greenwich : à 23 h à Tokyo, c'est bien aujourd'hui). */
function localISO(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
/** « 9 décembre », avec l'année si ce n'est pas celle en cours (« 14 mars 2025 »). */
function fmtVisit(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}
let toastTimer;
function toast(msg, ms = 2600, undo = null) {
  // une fenêtre ouverte passe par-dessus tout : le message s'affiche alors dans une copie posée dedans
  const dlg = [...document.querySelectorAll('dialog[open]')].pop();
  const t = dlg ? dlg.querySelector('.toast') || dlg.appendChild(Object.assign($('#toast').cloneNode(), { id: '' })) : $('#toast');
  document.querySelectorAll('.toast').forEach((x) => { x.hidden = true; });   // un seul message à la fois : l'ancien perdait sa minuterie et restait affiché
  t.textContent = msg; t.hidden = false;
  if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-undo'; b.textContent = 'Remettre'; b.onclick = () => { t.hidden = true; undo(); }; t.append(' ', b); }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}
/* Ouvre une base de l'appareil à sa version du moment et crée son magasin s'il manque.
   Le carton de déménagement peut avoir monté la base en version 2 : l'ouvrir « en version 1 » échouait (VersionError). */
function openIdb(name, store, make) {
  return new Promise((res, rej) => {
    const go = (v) => {
      const r = indexedDB.open(name, v);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(store)) make(r.result); };
      r.onsuccess = () => { const db = r.result; if (db.objectStoreNames.contains(store)) return res(db); const nv = db.version + 1; db.close(); go(nv); };
      r.onerror = () => rej(r.error);
    };
    go();
  });
}
async function fetchJSON(url, ms = 15000) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

/* ================= state ================= */
function newTrip(name) { return { id: uid(), name, days: [], places: [], updatedAt: Date.now() }; }
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && Array.isArray(s.trips) && s.trips.length) return s;
  } catch (e) { /* ignore */ }
  const t = newTrip('Mon voyage');
  return { trips: [t], currentTripId: t.id, mode: 'auto' };
}
let state = loadState();
function store() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Le téléphone est plein : exportez une sauvegarde.'); }
}
function save() {
  const t = state.trips.find((x) => x.id === state.currentTripId);
  if (t) t.updatedAt = Date.now();   // sert à la synchro : la version la plus récente d'un voyage gagne
  store();
  scheduleSync();
  document.dispatchEvent(new CustomEvent('mv:save'));  // modules annexes (carnet, partage…)
}
const trip = () => state.trips.find((t) => t.id === state.currentTripId) || state.trips[0];
const placeById = (id) => trip().places.find((p) => p.id === id);
const dayById = (id) => trip().days.find((d) => d.id === id);
const dayIndex = (id) => trip().days.findIndex((d) => d.id === id);
const dayColor = (id) => { const i = dayIndex(id); return i < 0 ? UNPLANNED : COLORS[i % COLORS.length]; };
const placesOfDay = (dayId) => trip().places.filter((p) => p.dayId === dayId).sort((a, b) => a.order - b.order);
function dayTitle(d) {
  const i = dayIndex(d.id);
  return 'Jour ' + (i + 1) + (d.label ? ' – ' + d.label : '');
}
function renumber(dayId) { placesOfDay(dayId).forEach((p, i) => (p.order = i)); }
/** Heure d'arrivée (minutes) à chaque lieu de la journée : départ + visites + trajets.
    Un lieu avec une heure prévue (p.at, venue d'un programme collé) n'est jamais affiché plus tôt : on l'attend. */
/* ---- le décalage horaire : les heures du planning sont toujours celles du lieu ----
   Fuseau d'après le pays (p.cc) ; pour les grands pays à plusieurs fuseaux, d'après la longitude. Heure d'été comprise (Intl). */
const TZ_OF = { FR: 'Europe/Paris', GB: 'Europe/London', IE: 'Europe/Dublin', PT: 'Europe/Lisbon', ES: 'Europe/Madrid', BE: 'Europe/Brussels',
  NL: 'Europe/Amsterdam', LU: 'Europe/Luxembourg', DE: 'Europe/Berlin', CH: 'Europe/Zurich', IT: 'Europe/Rome', AT: 'Europe/Vienna',
  MC: 'Europe/Monaco', DK: 'Europe/Copenhagen', NO: 'Europe/Oslo', SE: 'Europe/Stockholm', FI: 'Europe/Helsinki', IS: 'Atlantic/Reykjavik',
  PL: 'Europe/Warsaw', CZ: 'Europe/Prague', HU: 'Europe/Budapest', HR: 'Europe/Zagreb', GR: 'Europe/Athens', TR: 'Europe/Istanbul',
  MA: 'Africa/Casablanca', TN: 'Africa/Tunis', EG: 'Africa/Cairo', AE: 'Asia/Dubai', IL: 'Asia/Jerusalem', IN: 'Asia/Kolkata',
  TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh', SG: 'Asia/Singapore', MY: 'Asia/Kuala_Lumpur', PH: 'Asia/Manila', HK: 'Asia/Hong_Kong',
  MO: 'Asia/Macau', TW: 'Asia/Taipei', CN: 'Asia/Shanghai', KR: 'Asia/Seoul', JP: 'Asia/Tokyo', NZ: 'Pacific/Auckland',
  RE: 'Indian/Reunion', MU: 'Indian/Mauritius', GP: 'America/Guadeloupe', MQ: 'America/Martinique', PF: 'Pacific/Tahiti' };
const tzOffCache = {};
function tzOffset(p, iso) {
  if (!p || p.lat == null) return null;
  const zone = TZ_OF[(p.cc || '').toUpperCase()];
  if (!p.cc) return null;                                   // pays inconnu : on ne touche pas à l'heure
  if (!zone) return Math.round(p.lon / 15) * 60;            // à peu près : 15° de longitude = 1 h
  const day = iso || localISO(new Date()); const k = zone + day;
  if (tzOffCache[k] == null) {
    try {
      const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(new Date(day + 'T12:00:00Z')).find((x) => x.type === 'timeZoneName').value;
      const m = part.match(/GMT([+-])(\d{1,2}):?(\d{2})?/);
      tzOffCache[k] = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0)) : 0;
    } catch (e) { tzOffCache[k] = Math.round(p.lon / 15) * 60; }
  }
  return tzOffCache[k];
}
/** Décalage en minutes entre deux lieux (positif : on avance sa montre). */
function tzShift(a, b, iso) { const x = tzOffset(a, iso), y = tzOffset(b, iso); return x == null || y == null ? 0 : y - x; }
function fmtShift(min) {
  if (!min) return '';
  const h = Math.floor(Math.abs(min) / 60), m = Math.abs(min) % 60;
  return (min > 0 ? '+' : '−') + h + '\u00a0h' + (m ? '\u00a0' + String(m).padStart(2, '0') : '');
}
/** Heures d'arrivée d'une journée, en heure locale de chaque lieu. Un vol dont on connaît l'heure de décollage part à cette heure-là. */
function arrivalsOf(d, list, legs = []) {
  let tmin = parseHHMM(d.start); const out = [];
  const flights = trip()?.flights || {};
  list.forEach((p, i) => {
    if (p.at) tmin = Math.max(tmin, parseHHMM(p.at));
    out.push(tmin);
    tmin += (p.duration || 0);
    const l = legs[i], b = list[i + 1]; if (!l || !b) return;
    const f = (l.how === 'en avion' || l.how === 'en train') && p.id && b.id ? flights[p.id + '>' + b.id] : null;
    // atterrissage recopié du billet, déjà en heure locale : 30 min pour sortir de l'aéroport, sauf si le lieu est l'aéroport
    if (f?.arr && l.how === 'en avion') { tmin = Math.max(tmin, parseHHMM(f.arr)) + (isAirport(b) ? 0 : 30); return; }
    if (f?.dep && l.how === 'en train') tmin = Math.max(tmin, parseHHMM(f.dep)) + l.dur / 60;   // le train part à l'heure du billet
    else if (f?.dep) {
      // décollage connu : on part à l'heure du billet ; l'estimation garde 30 min pour sortir de l'aéroport d'arrivée
      tmin = Math.max(tmin, parseHHMM(f.dep)) + (l.manual ? l.dur / 60 : Math.max(30, l.dur / 60 - 90));
    } else tmin += l.dur / 60;
    tmin += tzShift(p, b, d.date);
  });
  return { arrivals: out, end: tmin };
}
const isAirport = (p) => /a[ée]roport|airport|arriv/i.test(p.name || '');
/** « Arrivée à … » : la note de l'agenda à l'heure d'atterrissage, tenue à jour par le billet d'avion (x.flight = trajet).
    Une note « Arrivée à » écrite à la main le même jour est reprise plutôt que doublée. */
function syncArrivalSlot(a, b, f) {
  const d = dayById(a.dayId); if (!d) return;
  const k = a.id + '>' + b.id;
  const x = (d.slots || []).find((s) => s.flight === k || (!s.flight && /^arriv/i.test(s.text)));
  // pas d'heure d'atterrissage, ou le lieu d'arrivée est déjà l'aéroport (il porte l'heure) : pas de note
  if (!f?.arr || isAirport(b)) { if (x && (x.flight === k || f?.arr)) d.slots = d.slots.filter((s) => s !== x); return; }
  const y = x || { id: uid(), kind: 'travel' };
  Object.assign(y, { flight: k, at: f.arr, text: f.to ? 'Arrivée à ' + f.to : y.text || 'Arrivée à ' + (b.city || b.name) });
  delete y.end;
  if (!x) (d.slots ||= []).push(y);
}
/** Les notes au crayon d'une journée (repas, trajets, lignes sans lieu), dans l'ordre des heures. */
const slotsOf = (d) => (d.slots || []).slice().sort((a, b) => parseHHMM(a.at) - parseHHMM(b.at));
// une heure prévue n'a plus de sens quand on change l'ordre des visites à la main
const forgetTimes = (dayId) => { if (dayId) placesOfDay(dayId).forEach((x) => delete x.at); };

/* ================= routing (with cache) ================= */
let routeCache = {};
try { routeCache = JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch (e) { routeCache = {}; }
function saveCache() {
  const keys = Object.keys(routeCache);
  if (keys.length > 3000) keys.slice(0, keys.length - 2500).forEach((k) => delete routeCache[k]);
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(routeCache)); } catch (e) { routeCache = {}; }
}
const ck = (mode, a, b) => mode + ':' + a.lat.toFixed(5) + ',' + a.lon.toFixed(5) + '>' + b.lat.toFixed(5) + ',' + b.lon.toFixed(5);
function estimate(a, b, mode) {
  const d = haversine(a, b);
  if (mode === 'plane') return { dur: d / (MODES.plane.speed / 3.6) + (d > 30000 ? 2 * 3600 : 0), dist: d, approx: true, straight: true };
  if (mode === 'train') {
    // vitesse moyenne selon la distance : métro/RER, intercités, grande vitesse (Shinkansen, CRH…)
    const kmh = d < 30000 ? 30 : d < 150000 ? 80 : d < 600000 ? 170 : 230;
    return { dur: (d * 1.15) / (kmh / 3.6) + 20 * 60, dist: d * 1.15, approx: true, straight: true };
  }
  const road = d * 1.3;
  return { dur: road / (MODES[mode].speed / 3.6), dist: road, approx: true, straight: true };
}
const coordStr = (pts) => pts.map((p) => p.lon.toFixed(6) + ',' + p.lat.toFixed(6)).join(';');

/** Itinéraire passant par plusieurs points : renvoie {legs:[{dur,dist,approx}], geom:[[lat,lon]...]|null} */
async function routeMulti(points, mode, withGeom = true) {
  if (points.length < 2) return { legs: [], geom: null };
  const fallback = () => ({
    legs: points.slice(1).map((p, i) => estimate(points[i], p, mode)),
    geom: null,
  });
  if (mode === 'plane') return fallback();
  const allCached = points.slice(1).every((p, i) => routeCache[ck(mode, points[i], p)]);
  if (allCached && !withGeom) return { legs: points.slice(1).map((p, i) => routeCache[ck(mode, points[i], p)]), geom: null };
  const m = MODES[mode];
  const url = OSRM + m.path + 'route/v1/' + m.profile + '/' + coordStr(points) +
    '?steps=false&alternatives=false&overview=' + (withGeom ? 'full&geometries=geojson' : 'false');
  try {
    const j = await fetchJSON(url);
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.code);
    const r = j.routes[0];
    const legs = r.legs.map((l, i) => {
      const v = { dur: l.duration, dist: l.distance };
      routeCache[ck(mode, points[i], points[i + 1])] = v;
      return v;
    });
    saveCache();
    return { legs, geom: r.geometry ? r.geometry.coordinates.map(([lo, la]) => [la, lo]) : null };
  } catch (e) {
    // pas de route (ex. traversée d'une mer) ou pas de réseau : on tente segment par segment
    if (points.length > 2) {
      const legs = [];
      for (let i = 1; i < points.length; i++) legs.push((await routeMulti([points[i - 1], points[i]], mode, false)).legs[0]);
      return { legs, geom: null };
    }
    return fallback();
  }
}
/** Train / transports en commun via Transitous (gratuit, horaires réels quand disponibles). */
async function routeTransit(a, b) {
  const key = ck('train', a, b);
  if (routeCache[key]) return routeCache[key];
  const q = 'fromPlace=' + a.lat.toFixed(6) + ',' + a.lon.toFixed(6) + '&toPlace=' + b.lat.toFixed(6) + ',' + b.lon.toFixed(6) +
    '&numItineraries=3&maxPreTransitTime=1800&maxPostTransitTime=1800';
  for (const v of ['v5', 'v4']) {
    try {
      const j = await fetchJSON(TRANSITOUS + v + '/plan?' + q, 20000);
      const its = (j.itineraries || []).filter((it) => (it.legs || []).some((l) => l.mode && l.mode !== 'WALK'));
      if (!its.length) break;
      const best = its.reduce((x, y) => (y.duration < x.duration ? y : x));
      const modes = [...new Set(best.legs.map((l) => l.mode).filter((m) => m !== 'WALK'))];
      const r = { dur: best.duration, dist: haversine(a, b), transfers: best.transfers ?? Math.max(0, modes.length - 1), via: modes.join(', ') };
      routeCache[key] = r; saveCache();
      return r;
    } catch (e) { /* version suivante ou estimation */ }
  }
  return estimate(a, b, 'train');
}
const overrideKey = (mode, a, b) => mode + ':' + a.id + '>' + b.id;
function withOverrides(points, legs, mode) {
  const ov = trip().legOverrides || {};
  return legs.map((l, i) => {
    const a = points[i], b = points[i + 1];
    const m = a?.id && b?.id ? ov[overrideKey(mode, a, b)] : null;
    return m != null ? { ...l, dur: m * 60, approx: false, manual: true } : l;
  });
}
/* ---- le moyen de transport de chaque trajet ----
   Par défaut, celui choisi en haut (« Se déplacer »). Un trajet peut en avoir un autre :
   trip.legModes[« idA>idB »] = 'plane', 'train'… (synchronisé avec le voyage). En « Pied + train »,
   au-delà de 1 000 km on prend l'avion. */
const AUTO_PLANE_M = 1000000;
const legKey = (a, b) => a.id + '>' + b.id;
function legModeOf(a, b, mode = state.mode) {
  const m = a?.id && b?.id && trip()?.legModes?.[legKey(a, b)];
  const r = m && MODES[m] ? m : mode;
  // personne ne marche 20 km entre deux visites : un « à pied » choisi par erreur repasse en Pied + train
  return r === 'foot' && a && b && haversine(a, b) > 20000 ? 'auto' : r;
}
const legIsPlane = (a, b, mode) => { const m = legModeOf(a, b, mode); return m === 'plane' || (MODES[m]?.auto && haversine(a, b) >= AUTO_PLANE_M); };
// ce qui roule ou vole sur la ficelle : 'plane', 'train' (en « Pied + train », dès 1,5 km) ou rien
const legRide = (a, b) => { const m = legModeOf(a, b); if (legIsPlane(a, b)) return 'plane';
  return m === 'train' || (MODES[m]?.auto && haversine(a, b) >= AUTO_WALK_M) ? 'train' : ''; };
async function legsForMode(points, mode, withGeom) {
  let r;
  if (MODES[mode].transit || MODES[mode].auto) {
    const legs = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]; const d = haversine(a, b);
      if (MODES[mode].auto && d < AUTO_WALK_M) legs.push({ ...(await routeOne(a, b, 'foot')), how: 'à pied' });
      else if (MODES[mode].auto && d >= AUTO_PLANE_M) legs.push({ ...estimate(a, b, 'plane'), how: 'en avion' });
      else legs.push({ ...(await routeTransit(a, b)), how: 'en train' });
    }
    r = { legs, geom: null };
  } else {
    r = await routeMulti(points, mode, withGeom);
    r = { ...r, legs: r.legs.map((l) => ({ ...l, how: MODES[mode].how })) };
  }
  return { ...r, legs: withOverrides(points, r.legs, mode) };
}
/** Trajets d'une liste de lieux, en tenant compte des durées saisies à la main et du moyen choisi pour chaque trajet. */
async function legsFor(points, mode, withGeom = false) {
  if (points.length < 2) return { legs: [], geom: null };
  const modes = points.slice(1).map((p, i) => legModeOf(points[i], p, mode));
  if (modes.every((m) => m === mode)) return legsForMode(points, mode, withGeom);
  // des trajets d'un autre moyen (ex. l'avion pour un seul trajet) : on calcule par tronçons du même moyen
  const legs = [], geom = []; let geomOk = withGeom;
  for (let i = 0; i < modes.length;) {
    let j = i; while (j + 1 < modes.length && modes[j + 1] === modes[i]) j++;
    const r = await legsForMode(points.slice(i, j + 2), modes[i], withGeom);
    legs.push(...r.legs);
    if (r.geom) geom.push(...(geom.length ? r.geom.slice(1) : r.geom)); else geomOk = false;
    i = j + 1;
  }
  return { legs, geom: geomOk ? geom : null };
}
async function routeOne(a, b, mode) { return (await routeMulti([a, b], mode, false)).legs[0]; }

/** Temps depuis un lieu vers une liste de lieux (OSRM table, sinon estimation). */
async function routeFromOne(src, targets, mode) {
  if (!targets.length) return [];
  if (MODES[mode].transit || MODES[mode].auto) {
    const out = [];
    for (const t of targets) out.push((await legsFor([src, t], mode)).legs[0]);
    return out;
  }
  if (mode !== 'plane') {
    const missing = targets.filter((t) => !routeCache[ck(mode, src, t)]);
    if (missing.length) {
      const m = MODES[mode];
      for (let i = 0; i < missing.length; i += 90) {
        const chunk = missing.slice(i, i + 90);
        const url = OSRM + m.path + 'table/v1/' + m.profile + '/' + coordStr([src, ...chunk]) + '?sources=0&annotations=duration,distance';
        try {
          const j = await fetchJSON(url, 20000);
          if (j.code !== 'Ok') throw new Error(j.code);
          chunk.forEach((t, k) => {
            const dur = j.durations[0][k + 1], dist = j.distances?.[0]?.[k + 1];
            if (dur != null) routeCache[ck(mode, src, t)] = { dur, dist };
          });
        } catch (e) { /* estimations plus bas */ }
      }
      saveCache();
    }
  }
  return targets.map((t) => withOverrides([src, t], [(mode !== 'plane' && routeCache[ck(mode, src, t)]) || estimate(src, t, mode)], mode)[0]);
}

/* ================= geocoding ================= */
function placeFromNominatim(r) {
  const a = r.address || {};
  const nd = r.namedetails || {};
  // en Chine / au Japon le nom local est en caractères : on préfère le nom français ou anglais, avec le nom local entre parenthèses
  const intl = nd['name:fr'] || nd['name:en'];
  const local = r.name || (r.display_name || '').split(',')[0] || 'Lieu';
  const name = intl && intl !== local ? intl + ' (' + local + ')' : local;
  return {
    name, address: r.display_name || '', lat: +r.lat, lon: +r.lon,
    country: a.country || '', cc: (a.country_code || '').toUpperCase(),
    city: a.city || a.town || a.village || a.municipality || a.county || '',
    local: nd.name || r.name || '', osm: r.osm_type && r.osm_id ? r.osm_type + '/' + r.osm_id : '',
    // ligne courte pour choisir dans une liste : rue, quartier, ville (sans le comté, le code postal ni le pays)
    where: [...new Set([a.road && a.house_number ? a.house_number + ' ' + a.road : a.road || a.pedestrian,
      a.neighbourhood || a.suburb || a.quarter || a.city_district, a.city || a.town || a.village])].filter((x) => x && x !== local && x !== intl).join(', '),
  };
}
async function geocodeFR(q) {
  // base nationale des adresses (IGN / Géoplateforme) : gratuite, sans clé, précise au numéro de rue
  const j = await fetchJSON('https://data.geopf.fr/geocodage/search?limit=6&q=' + encodeURIComponent(q), 8000);
  return (j.features || []).filter((f) => f.properties.score > 0.45).map((f) => {
    const pr = f.properties;
    return { name: pr.type === 'municipality' ? pr.city : pr.name, address: pr.label,
      lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], country: 'France', cc: 'FR', city: pr.city || '', precise: pr.type === 'housenumber' };
  });
}
async function geocodeAll(q, near) {
  // « Flat 12 Fontenoy House, Kennington Lane » : les services ne connaissent ni l'appartement ni toujours l'immeuble,
  // on retente sans « Flat 12 », puis sans le début, jusqu'à la rue ; l'adresse complète reste écrite (pour le taxi)
  const parts = q.split(','), tries = [q, q.replace(/^\s*(flat|apartment|apt\.?|unit|suite|room|studio|appartement|appt\.?)\s+\w+\s*,?/i, ''), ...parts.slice(1).map((_, i) => parts.slice(i + 1).join(','))];
  for (const t of new Set(tries.map((x) => x.trim()).filter(Boolean))) {
    const out = await geocodeOnce(t, near);
    if (!out.length) continue;
    if (t !== q) {
      const lost = q.trim().slice(0, -t.length).replace(/[\s,]+$/, '');
      for (const r of out) { r.address = lost + ', ' + r.address; r.approx = true; if (parts.length > t.split(',').length) { r.where = [r.name, r.where].filter(Boolean).join(', '); r.name = q.split(',')[0].trim(); } }
    }
    return out;
  }
  return [];
}
async function geocodeOnce(q, near) {
  const [fr, osm] = await Promise.allSettled([geocodeFR(q), geocode(q, near)]);
  const a = fr.status === 'fulfilled' ? fr.value : [], b = osm.status === 'fulfilled' ? osm.value : [];
  if (fr.status === 'rejected' && osm.status === 'rejected') throw new Error('offline');
  // un numéro dans la recherche : les adresses exactes françaises passent devant
  const first = /\d/.test(q) ? [...a.filter((x) => x.precise), ...b, ...a.filter((x) => !x.precise)] : [...b, ...a];
  const out = [], key = (r) => (r.name + '|' + (r.where || r.address)).toLowerCase();
  // le même endroit renvoyé deux fois (bâtiment + adresse, ou les deux services) : on n'en garde qu'un
  for (const r of first) if (!out.some((o) => haversine(o, r) < 40 || key(o) === key(r))) out.push(r);
  // à côté de quel lieu du voyage : de quoi reconnaître la bonne boutique d'une enseigne
  const mine = trip().places.filter((p) => p.id !== near?.id);
  for (const r of out) for (const p of mine) { const d = haversine(p, r); if (!r.near || d < r.near.d) r.near = { d, name: p.name }; }
  // les résultats du même nom (une enseigne à plusieurs adresses) se suivent, le plus proche d'abord
  const nm = (r) => r.name.toLowerCase(), at = {};
  out.forEach((r, i) => { at[nm(r)] ??= i; });
  out.sort((a, b) => at[nm(a)] - at[nm(b)] || (a.near?.d ?? 0) - (b.near?.d ?? 0));
  return out.slice(0, 8);
}
/** Un résultat de recherche à choisir : nom, puis rue et quartier, puis à quelle distance d'un lieu du voyage. */
function resultHTML(r) {
  const n = !r.near || r.near.d >= 200000 ? '' : r.near.d < 40 ? ` · déjà dans le voyage (${esc(r.near.name)})` : ` · à ${fmtDist(r.near.d)} de ${esc(r.near.name)}`;
  return `${esc(r.name)}<small>${r.approx ? 'Au plus près : ' : ''}${esc(r.where || r.address)}${n}</small>`;
}
async function geocode(q, near) {
  // les résultats proches passent devant : autour du lieu qu'on modifie, sinon du voyage (médiane : un lieu égaré ne tire pas tout), sinon de la carte
  const ps = trip().places, med = (k) => ps.map((p) => p[k]).sort((a, b) => a - b)[ps.length >> 1];
  const c = near ? { lat: near.lat, lng: near.lon } : ps.length ? { lat: med('lat'), lng: med('lon') } : map.getCenter();
  const url = NOMINATIM + 'search?format=jsonv2&addressdetails=1&namedetails=1&limit=8&accept-language=fr&q=' + encodeURIComponent(q) +
    '&viewbox=' + [c.lng - 5, c.lat + 5, c.lng + 5, c.lat - 5].map((x) => x.toFixed(3)).join(',');
  return (await fetchJSON(url)).map(placeFromNominatim);
}
async function reverse(lat, lon) {
  const url = NOMINATIM + 'reverse?format=jsonv2&addressdetails=1&namedetails=1&zoom=18&accept-language=fr&lat=' + lat + '&lon=' + lon;
  const r = await fetchJSON(url);
  if (r.error) throw new Error(r.error);
  return placeFromNominatim(r);
}

/* ================= map ================= */
const map = L.map('map', { zoomControl: false, worldCopyJump: true, tapHold: true }).setView([46.6, 2.4], 5);
// fond « Normal » : OpenStreetMap (gratuit, sans clé), adouci à l'aquarelle en CSS
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
// Esri range ses morceaux en {z}/{y}/{x} : photos, puis routes et noms de rues, puis villes et quartiers
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const SAT_URLS = [ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
  ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'];
const baseLayers = {
  'Normal': L.tileLayer(OSM_URL, { maxZoom: 19, attribution: '© OpenStreetMap', className: 'wc-tiles' }),
  // vue du ciel (photos Esri, gratuites et sans clé), avec les noms des rues et des quartiers par-dessus pour se repérer
  'Satellite': L.layerGroup(SAT_URLS.map((u, i) => L.tileLayer(u, {
    maxZoom: 19, maxNativeZoom: 18, className: i ? 'sat-labels' : 'sat-tiles',
    attribution: i ? '' : 'Photos © Esri, Maxar, Earthstar Geographics',
  }))),
};
// fond inconnu (anciens noms « Aquarelle » et « Détaillée », changés le 9/12) : retour au fond normal
if (!baseLayers[localStorage.getItem('mv.layer')]) localStorage.setItem('mv.layer', 'Normal');
baseLayers[localStorage.getItem('mv.layer')].addTo(map);
L.control.layers(baseLayers, null, { position: 'topright' }).addTo(map);
const syncSatClass = () => map.getContainer().classList.toggle('map-sat', localStorage.getItem('mv.layer') === 'Satellite');
map.on('baselayerchange', (e) => { localStorage.setItem('mv.layer', e.name); syncSatClass(); window.MVInfo?.refreshOffline?.(); });
syncSatClass();
// garde le sélecteur de fond de carte sous la barre du haut (voyage + recherche + invitation à installer), quelle que soit la largeur
function syncTopbarBottom() {
  const els = ['#tripBtn', '#searchForm', '#installHint'].map((s) => document.querySelector(s)).filter((e) => e && !e.hidden);
  const bottom = Math.max(0, ...els.map((e) => e.getBoundingClientRect().bottom));
  if (bottom) document.documentElement.style.setProperty('--topbar-bottom', Math.round(bottom) + 'px');
}
if ('ResizeObserver' in window) new ResizeObserver(syncTopbarBottom).observe(document.querySelector('.topbar'));
window.addEventListener('resize', syncTopbarBottom);
syncTopbarBottom();
map.attributionControl.setPrefix('');
// les punaises rapetissent quand on dézoome (taille 1 dès le zoom 12, 40 % au zoom 4 et moins)
function pinScaleFor(z) { return Math.max(0.4, Math.min(1, 0.4 + (z - 4) * 0.075)); }
function syncPinScale(m) {
  const k = pinScaleFor(m.getZoom());
  m.getContainer().style.setProperty('--pin-scale', k.toFixed(3));
  m.getContainer().classList.toggle('pins-small', k < 0.62);
}
map.on('zoom zoomend', () => syncPinScale(map));
// pendant un zoom, les effets aquarelle (bords, flous) sont coupés : les redessiner à chaque image fait saccader les téléphones
map.on('zoomstart zoomend', (e) => map.getContainer().classList.toggle('map-zooming', e.type === 'zoomstart'));
syncPinScale(map);
const markersLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
let markerById = {};
let tempMarker = null;

// punaise plantée dans la carte : tête ronde à l'aquarelle, aiguille un peu penchée, ombre portée sur le papier.
// La pointe de l'aiguille (24, 56) est le point exact du lieu.
const PIN_HEAD = { cx: 17, cy: 15, r: 12.5 };
const plantedAt = {}; // id du lieu -> heure où on vient de le planter (animation)
const pinLean = {};  // id du lieu -> inclinaison en degrés : deux lieux à la même adresse sont plantés de biais dans le même trou
function pinIcon(color, label, selected, done, plantId, lean = 0) {
  const t = plantId && plantedAt[plantId];
  const since = t ? Date.now() - t : Infinity;
  const plant = plantId === true || since < 700;
  const style = (plant && plantId !== true ? `animation-delay:-${since}ms;` : '') + (lean ? `rotate:${lean}deg` : '');
  const { cx, cy, r } = PIN_HEAD;
  return L.divIcon({
    className: '', iconSize: [40, 60], iconAnchor: [24, 56], popupAnchor: [-7, -48],
    html: `<div class="wc-pin${selected ? ' selected' : ''}${done ? ' done' : ''}${plant ? ' plant' : ''}${lean ? ' lean' : ''}"${style ? ` style="${style}"` : ''}><svg viewBox="0 0 40 60" width="40" height="60" aria-hidden="true">
      <g class="pin-shadow" filter="url(#pin-soft)">
        <path d="M24 56 L36 50" stroke="${tok('ink')}" stroke-opacity=".28" stroke-width="1.6" stroke-linecap="round"/>
        <ellipse cx="36" cy="49" rx="8.5" ry="4.6" transform="rotate(-18 36 49)" fill="${tok('ink')}" fill-opacity=".2"/>
      </g>
      <g class="pin-body">
        <path d="M18.1 26 L24 56 L19.7 26Z" fill="${tok('pin-needle')}" stroke="${tok('pin-needle')}" stroke-width=".9" stroke-linejoin="round"/>
        <path d="M18.9 27 L23.4 53" stroke="${tok('shine')}" stroke-opacity=".55" stroke-width=".5"/>
        <ellipse cx="18.6" cy="26.3" rx="4.6" ry="2" fill="${color}" stroke="${tok('ink')}" stroke-opacity=".25" stroke-width=".9"/>
        <circle class="pin-head" cx="${cx}" cy="${cy}" r="${r}" fill="${color}" fill-opacity=".92" stroke="${color}" stroke-width="2" filter="url(#wc-edge)"/>
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#pin-shade)"/>
        <ellipse cx="11.6" cy="9.4" rx="4.2" ry="2.6" transform="rotate(-35 11.6 9.4)" fill="${tok('shine')}" fill-opacity=".75" filter="url(#pin-soft-sm)"/>
        <circle cx="${cx}" cy="${cy}" r="${r + 0.6}" fill="none" stroke="${tok('ink')}" stroke-opacity=".28" stroke-width="1.1" filter="url(#wc-edge)"/>
      </g>
    </svg><span class="num">${esc(label)}</span></div>`,
  });
}
const popImg = {};   // photo de la bulle de chaque punaise
function popupHtml(p) {
  const d = p.dayId && dayById(p.dayId);
  return `<div class="pop-photo" data-pp="${p.id}" data-act="view" data-id="${p.id}">${popImg[p.id] ? `<img src="${esc(popImg[p.id])}" alt="">` : ''}</div><b class="pop-name" data-act="view" data-id="${p.id}">${esc(p.name)}</b><br>${dayPick(p)}${p.duration ? '<span class="muted"> · visite ' + fmtDur(p.duration * 60) + '</span>' : ''}
    <div><label class="visit-check pop-visit"><input type="checkbox" data-visit="${p.id}" ${p.done ? 'checked' : ''}><span class="box"></span>${p.done ? 'Visité' : 'Pas encore visité'}</label></div>
    <div class="popup-actions">
      <button class="btn small" data-act="go" data-id="${p.id}">Y aller</button>
      <button class="btn small light" data-act="view" data-id="${p.id}">Voir la fiche</button>
    </div>`;
}
function renderMarkers() {
  markersLayer.clearLayers(); markerById = {};
  const spot = {};
  for (const p of trip().places) (spot[p.lat.toFixed(4) + ',' + p.lon.toFixed(4)] ||= []).push(p.id);
  // en éventail autour de la pente naturelle de l'aiguille (tête à gauche de la pointe) : les têtes s'écartent autant de chaque côté
  const tilt = Math.atan2(24 - PIN_HEAD.cx, 56 - PIN_HEAD.cy) * 180 / Math.PI;
  for (const ids of Object.values(spot)) ids.forEach((id, i) => { pinLean[id] = ids.length > 1 ? tilt + (i - (ids.length - 1) / 2) * (ids.length > 2 ? 28 : 40) : 0; });
  for (const p of trip().places) {
    const label = p.dayId ? String(placesOfDay(p.dayId).indexOf(p) + 1) : '';
    const m = L.marker([p.lat, p.lon], { icon: pinIcon(dayColor(p.dayId) === UNPLANNED ? tok('pin-unplaced') : dayColor(p.dayId), label, p.id === selectedFrom, p.done, p.id, pinLean[p.id]), title: p.name });
    m.bindPopup(() => popupHtml(p), { maxWidth: 260, minWidth: 220, autoPanPaddingTopLeft: [12, 110] });   // la bulle ne passe plus sous la barre de recherche
    m.on('popupopen', async () => {
      const r = await photosFor(p);
      const img = r.wiki?.img || r.photos[0]?.src || r.street?.[0]?.small;
      // update() refait la bulle avec popupHtml : la photo doit y être, sinon elle s'efface aussitôt
      if (img && popImg[p.id] !== img) { popImg[p.id] = img; if (m.isPopupOpen()) m.getPopup().update(); }
    });
    m.on('contextmenu', (e) => { L.DomEvent.stop(e); placeMenu(p); });   // appui long sur la punaise : le petit menu, pas « ajouter un point »
    m.addTo(markersLayer); markerById[p.id] = m;
  }
  renderYarn();
}
function fitAll(pad = true) {
  const pts = trip().places.map((p) => [p.lat, p.lon]);
  if (!pts.length) return;
  if (pts.length === 1) map.setView(pts[0], 14);
  else map.fitBounds(pts, { padding: pad ? [40, 40] : [0, 0], paddingBottomRight: [0, sheetPx()] , maxZoom: 15 });
}
// sur ordinateur (desktop.css) le carnet est à côté de la carte, pas dessus : rien à compenser
function sheetPx() { if (matchMedia('(min-width: 900px)').matches) return 0; return Math.min($('#sheet').getBoundingClientRect().height, window.innerHeight * 0.6); }
function focusPlace(p, open = true) {
  const target = map.project([p.lat, p.lon], Math.max(map.getZoom(), 14)).add([0, sheetPx() / 2]);
  map.flyTo(map.unproject(target, Math.max(map.getZoom(), 14)), Math.max(map.getZoom(), 14), { duration: 0.6 });
  if (open) setTimeout(() => markerById[p.id]?.openPopup(), 650);
}
/* ---- la ficelle rouge : tendue de punaise en punaise, comme sur un tableau en liège ----
   Chaque jour du planning a sa ficelle, toujours visible. Elle est nouée sur l'aiguille (calque « yarn », décalé
   vers le haut par objets.css) et son ombre floue tombe sur la carte (calque « yarnShadow »).
   Le fil est dessiné en pixels à chaque zoom : il s'affaisse un peu entre deux punaises, ses deux brins torsadés
   sont des petits traits en biais, plus clairs, le long d'une âme plus foncée ; un nœud entoure chaque aiguille. */
map.createPane('yarnShadow').style.zIndex = 450;   // au-dessus des tuiles, sous les punaises
map.createPane('yarn').style.zIndex = 590;         // juste sous les punaises : la tête cache le nœud
const yarnLayer = L.layerGroup().addTo(map);
const freeYarn = L.layerGroup();                   // ficelle d'un itinéraire libre (onglet Trajets)
let yarnSeen = new Set();   // tronçons déjà tendus : seuls les nouveaux se déroulent
let yarnSegs = [];          // [{ layer, a, b, until, ride, day }] pour les redessiner à chaque zoom
function yarnShape(a, b, fly) {
  const k = pinScaleFor(map.getZoom());
  const w = (parseFloat(tok('yarn-weight')) || 2.6) * Math.max(0.65, k);
  // punaise de biais : le nœud a tourné avec l'aiguille autour de la pointe
  const knot = (p) => { const t = (pinLean[p.id] || 0) * Math.PI / 180, x = parseFloat(tok('yarn-knot-x')), y = parseFloat(tok('yarn-knot-y'));
    return map.latLngToLayerPoint([p.lat, p.lon]).add([(x * Math.cos(t) - y * Math.sin(t) - x) * k, (x * Math.sin(t) + y * Math.cos(t) - y) * k]); };
  const A = knot(a), B = knot(b);
  const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
  if (len < 2) return null;
  // affaissement : plus marqué pour un fil couché que pour un fil presque vertical
  // un vol : la ficelle est bien tendue (l'avion en papier y est accroché)
  const sag = Math.min(len * 0.045, 18 * k) * (0.3 + 0.7 * Math.abs(dx) / len) * (fly ? 0.25 : 1);
  const C = L.point((A.x + B.x) / 2, (A.y + B.y) / 2 + sag * 2);
  const at = (t) => { const u = 1 - t; return L.point(u * u * A.x + 2 * u * t * C.x + t * t * B.x, u * u * A.y + 2 * u * t * C.y + t * t * B.y); };
  // points tous les ~3 px, avec la distance parcourue
  const n = Math.max(4, Math.ceil(len / 3)); let pts = []; let dist = 0;
  for (let i = 0; i <= n; i++) { const p = at(i / n); if (i) dist += p.distanceTo(pts[i - 1].p); pts.push({ p, d: dist }); }
  // seul le morceau à l'écran (plus une marge d'un écran) est dessiné : zoomé de près, un fil fait des dizaines de milliers de px
  const sz = map.getSize(), o0 = map.containerPointToLayerPoint([0, 0]);
  const view = L.bounds(o0.subtract(sz), o0.add(sz.multiplyBy(2)));
  const i0 = pts.findIndex((x) => view.contains(x.p)); if (i0 < 0) return null;
  let i1 = pts.length - 1; while (!view.contains(pts[i1].p)) i1--;
  pts = pts.slice(Math.max(0, i0 - 1), i1 + 2);
  const ll = (p) => map.layerPointToLatLng(p);
  const curve = pts.map((x) => ll(x.p));
  // brins : un petit trait en biais tous les « pas » de torsade
  const pitch = w * 1.35; const strands = []; const hi = [];
  let j = 1;
  for (let d = pitch * 0.6 + Math.max(0, Math.ceil((pts[0].d - pitch * 0.6) / pitch)) * pitch; d < Math.min(dist - pitch * 0.4, pts.at(-1).d); d += pitch) {
    while (j < pts.length - 1 && pts[j].d < d) j++;
    const p0 = pts[j - 1].p, p1 = pts[j].p; const seg = p0.distanceTo(p1) || 1;
    const ux = (p1.x - p0.x) / seg, uy = (p1.y - p0.y) / seg; const nx = -uy, ny = ux;
    const c = pts[j].p; const h = w * 0.42, s2 = pitch * 0.32;
    strands.push([ll(L.point(c.x - ux * s2 + nx * h, c.y - uy * s2 + ny * h)), ll(L.point(c.x + ux * s2 - nx * h, c.y + uy * s2 - ny * h))]);
  }
  // reflet mat sur le haut du fil (lumière venant d'en haut à gauche)
  for (let i = 0; i < pts.length; i += 2) {
    const q = pts[Math.min(i + 1, pts.length - 1)].p, p = pts[i].p; const sl = p.distanceTo(q) || 1;
    const nx = -(q.y - p.y) / sl, ny = (q.x - p.x) / sl; const sgn = ny > 0 ? -1 : 1;
    hi.push(ll(L.point(p.x + sgn * nx * w * 0.22, p.y + sgn * ny * w * 0.22)));
  }
  const mid = at(0.5), d1 = at(0.52);
  return { w, curve, strands, hi, knots: [ll(A), ll(B)], mid: ll(mid), angle: Math.atan2(d1.y - mid.y, d1.x - mid.x) * 180 / Math.PI, len };
}
/* l'avion en papier plié, accroché au milieu de la ficelle d'un vol ; le petit train en bois, posé sur celle d'un trajet en train */
const PAPER_PLANE = `<svg viewBox="0 0 34 22" aria-hidden="true"><path class="pp-top" d="M2 2.5 32 11 13 11z"/><path class="pp-under" d="M2 19.5 32 11 13 11z"/><path class="pp-keel" d="M13 11 32 11 9.5 14.5z"/></svg>`;
const TOY_TRAIN = `<svg viewBox="0 0 40 26" aria-hidden="true"><rect class="tt-wood" x="1" y="17" width="37" height="3.5" rx="1"/>
<rect class="tt-paint" x="2.5" y="4.5" width="12" height="13" rx="1.5"/><rect class="tt-glass" x="5" y="7" width="7" height="5" rx="1"/><rect class="tt-wood" x="1" y="2.5" width="15" height="3" rx="1"/>
<rect class="tt-paint" x="14" y="9" width="21" height="8.5" rx="3"/><rect class="tt-shine" x="16" y="10.2" width="17" height="1.6" rx=".8"/><rect class="tt-band" x="21" y="9" width="2" height="8.5"/>
<rect class="tt-wood" x="27" y="4.5" width="4.5" height="5"/><rect class="tt-paint" x="26" y="2.5" width="6.5" height="2.5" rx="1"/><rect class="tt-wood" x="37" y="15" width="2.5" height="3" rx=".8"/>
<circle class="tt-wheel" cx="7.5" cy="22" r="4"/><circle class="tt-wheel" cx="18" cy="22" r="4"/><circle class="tt-wheel" cx="30" cy="22" r="4"/>
<circle class="tt-hub" cx="7.5" cy="22" r="1.3"/><circle class="tt-hub" cx="18" cy="22" r="1.3"/><circle class="tt-hub" cx="30" cy="22" r="1.3"/></svg>`;
// une laine par jour : la teinte du jour (--day-N), assez soutenue pour se voir sur la carte (--yarn-day*) ; sans jour, la ficelle rouge
const hueOf = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  return d ? (60 * (mx === r ? (g - b) / d + 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4)) % 360 : 0; };
const woolOf = (day) => day ? [`hsl(${hueOf(day)}, ${tok('yarn-day')})`, `hsl(${hueOf(day)}, ${tok('yarn-day-core')})`] : [tok('yarn'), tok('yarn-dark')];
function drawYarn(layer, a, b, animate, ride, day) {
  const g = yarnShape(a, b, ride === 'plane'); if (!g) return;
  const [wool, core] = woolOf(day);
  const o = { interactive: false, lineCap: 'round', lineJoin: 'round', smoothFactor: 0 };
  const parts = [
    L.polyline(g.curve, { ...o, pane: 'yarnShadow', color: tok('ink'), weight: g.w + 1, opacity: 0.2, className: 'yarn-shadow' }),
    L.polyline(g.curve, { ...o, pane: 'yarn', color: core, weight: g.w, opacity: 1, className: 'yarn' }),
    L.polyline(g.strands, { ...o, pane: 'yarn', color: wool, weight: Math.max(0.9, g.w * 0.42), opacity: 1, className: 'yarn-strands' }),
    L.polyline(g.hi, { ...o, pane: 'yarn', color: tok('shine'), weight: Math.max(0.5, g.w * 0.2), opacity: 0.22, className: 'yarn-strands' }),
  ];
  // le nœud autour de chaque aiguille
  for (const p of g.knots) parts.push(L.circleMarker(p, { ...o, pane: 'yarn', radius: g.w * 0.75, weight: Math.max(0.8, g.w * 0.35), color: wool, fillColor: core, fillOpacity: 1, className: 'yarn-strands' }));
  for (const l of parts) {
    l.addTo(layer);
    if (animate) { const el = l.getElement(); el.classList.add('yarn-new'); if (!el.classList.contains('yarn-strands')) el.setAttribute('pathLength', '1'); }
  }
  if (ride === 'plane' ? g.len > 60 : ride && g.len > 90) {
    // l'avion suit le sens du vol, le train roule vers où il va ; s'il irait la tête en bas, on le retourne comme on l'aurait posé
    const flip = Math.abs(g.angle) > 90; const s = Math.max(1.1, Math.min(1.6, 1.6 * pinScaleFor(map.getZoom())));
    const [cls, w, h, svg] = ride === 'plane' ? ['paper-plane', 34, 22, PAPER_PLANE] : ['toy-train', 40, 26, TOY_TRAIN];
    L.marker(g.mid, { pane: 'yarn', interactive: false, keyboard: false,
      icon: L.divIcon({ className: cls + (animate ? ' pp-new' : ''), iconSize: [w, h], iconAnchor: ride === 'plane' ? [17, 11] : [20, 25],
        html: `<span style="transform: rotate(${g.angle.toFixed(1)}deg) scale(${s.toFixed(2)}, ${(flip ? -s : s).toFixed(2)})">${svg}</span>` }) }).addTo(layer);
  }
}
let yarnView = null;        // zoom et zone (en px) déjà couverts par le dernier dessin du fil
function paintYarn() {
  const b = map.getPixelBounds(), sz = map.getSize(); yarnView = { z: map.getZoom(), b: L.bounds(b.min.subtract(sz), b.max.add(sz)) };
  yarnLayer.clearLayers(); freeYarn.clearLayers();
  const now = Date.now();
  for (const s of yarnSegs) drawYarn(s.layer, s.a, s.b, now < s.until, s.ride, s.day);
}
function renderYarn(replayDayId) {
  const seen = new Set(); const now = Date.now();
  yarnSegs = yarnSegs.filter((s) => s.layer === freeYarn);
  for (const d of trip().days) {
    const list = placesOfDay(d.id);
    for (let i = 1; i < list.length; i++) {
      const key = list[i - 1].id + '>' + list[i].id; seen.add(key);
      const anim = d.id === replayDayId || !yarnSeen.has(key);
      yarnSegs.push({ layer: yarnLayer, a: list[i - 1], b: list[i], until: anim ? now + 1200 : 0, ride: legRide(list[i - 1], list[i]), day: dayColor(d.id) });
    }
  }
  yarnSeen = seen;
  paintYarn();
}
// le fil est dessiné en pixels, pour la partie à l'écran (+ un écran de marge) : on le redessine après un zoom, ou quand on sort de la marge
map.on('moveend viewreset', () => { if (yarnView?.z !== map.getZoom() || !yarnView.b.contains(map.getPixelBounds())) paintYarn(); });
function drawRoute(points, geom, color, straight, dayId) {
  routeLayer.clearLayers();
  yarnSegs = yarnSegs.filter((s) => s.layer !== freeYarn);
  if (points.length < 2) { paintYarn(); return; }
  // un jour du planning : sa ficelle est déjà là, on la retend ; un itinéraire libre : une ficelle à part
  if (!dayId) {
    freeYarn.addTo(routeLayer);
    for (let i = 1; i < points.length; i++) yarnSegs.push({ layer: freeYarn, a: points[i - 1], b: points[i], until: Date.now() + 1200, ride: legRide(points[i - 1], points[i]) });
  }
  map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [40, 40], paddingBottomRight: [0, sheetPx()], maxZoom: 16, animate: false });
  if (dayId) renderYarn(dayId); else paintYarn();
}

// clic sur les boutons des popups
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !b.closest('.leaflet-popup')) return;
  const p = placeById(b.dataset.id); if (!p) return;
  map.closePopup();
  if (b.dataset.act === 'view') showPlace(p);
  if (b.dataset.act === 'go') window.mvNav?.start(p);
  if (b.dataset.act === 'add-temp') addTempPlace();
});
// le jour et la case « visité », changés sur place (bulle de la punaise, fiche du lieu) : pas besoin de passer par « Modifier »
document.addEventListener('change', (e) => {
  const s = e.target.closest('[data-pday], [data-visit]'); if (!s) return;
  const p = placeById(s.dataset.pday || s.dataset.visit); if (!p) return;
  if (s.dataset.visit) { setVisited(p, s.checked); save(); renderAll(); if (!s.closest('.leaflet-popup')) toast(p.name + (s.checked ? ' : visité' : ' : pas encore visité')); return; }   // dans la bulle, la case cochée suffit (le mot cacherait la bulle)
  movePlaceToDay(p, s.value === '__new' ? addDay().id : s.value || null);
  toast(p.name + ' : ' + (p.dayId ? dayTitle(dayById(p.dayId)) : 'pas encore placé'));
});

// appui long (ou clic droit) sur la carte = ajouter un point
let tempPlace = null;
map.on('contextmenu', async (e) => {
  const { lat, lng } = e.latlng;
  if (tempMarker) tempMarker.remove();
  tempPlace = { name: 'Point sur la carte', address: '', lat, lon: lng, country: '', cc: '', city: '' };
  tempMarker = L.marker([lat, lng], { icon: pinIcon(tok('pin-new'), '+', false, false, true) }).addTo(map)
    .bindPopup(tempPopup()).openPopup();
  tempMarker.on('popupclose', () => setTimeout(() => { if (tempMarker && !tempMarker.isPopupOpen()) { tempMarker.remove(); tempMarker = null; } }, 300));
  try {
    const r = await reverse(lat, lng);
    tempPlace = { ...r, lat, lon: lng };
    if (tempMarker) tempMarker.setPopupContent(tempPopup());
  } catch (err) { /* garde le nom générique */ }
});
function tempPopup() {
  return `<b>${esc(tempPlace.name)}</b><br><span class="muted">${esc(tempPlace.address || 'Recherche de l\'adresse…')}</span>
    <div class="popup-actions"><button class="btn small" data-act="add-temp" data-id="__temp">Ajouter ce lieu</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act="add-temp"]'); if (!b) return;
  addTempPlace();
});
function addTempPlace() {
  if (!tempPlace) return;
  const p = addPlace(tempPlace);
  if (tempMarker) { tempMarker.remove(); tempMarker = null; }
  tempPlace = null;
  setTimeout(() => markerById[p.id]?.openPopup(), 100);
}
// placeById('__temp') n'existe pas : le gestionnaire générique l'ignore, celui-ci s'en charge.

function startMove(p, m = markerById[p.id]) {  // p : lieu ou logement (trip.stays)
  if (!m) return;
  m.dragging.enable();
  m.getElement()?.classList.add('moving');
  toast('Faites glisser le point à la bonne place', 4000);
  if (map.latLngToContainerPoint(m.getLatLng()).y < 260) map.panBy([0, -90]);  // sinon le message cache le point
  m.once('dragend', async () => {
    m.dragging.disable(); m.getElement()?.classList.remove('moving');
    const ll = m.getLatLng(); p.lat = ll.lat; p.lon = ll.lng;
    plantedAt[p.id] = Date.now();
    save(); renderAll(); toast('Point déplacé');
    try { const r = await reverse(ll.lat, ll.lng); p.address = r.address; p.city ||= r.city; p.country ||= r.country; p.cc ||= r.cc; save(); } catch (e) { /* adresse inchangée */ }
  });
}

/* ================= actions ================= */
function addPlace(data, dayId = null) {
  const t = trip();
  const p = { id: uid(), name: data.name, address: data.address, lat: data.lat, lon: data.lon, country: data.country, cc: data.cc, city: data.city,
    dayId, order: dayId ? placesOfDay(dayId).length : 0, duration: 60, note: '', done: false };
  plantedAt[p.id] = Date.now();
  t.places.push(p); save(); renderAll();
  toast(p.name + ' ajouté' + (dayId ? ' au ' + dayTitle(dayById(dayId)) : ''));
  return p;
}
function movePlaceToDay(p, dayId) {
  const old = p.dayId;
  p.dayId = dayId || null; delete p.at;
  p.order = dayId ? placesOfDay(dayId).filter((x) => x !== p).length : 0;
  if (old) renumber(old);
  save(); renderAll();
}
function moveInDay(p, delta) {
  const list = placesOfDay(p.dayId); const i = list.indexOf(p); const j = i + delta;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, k) => (x.order = k)); forgetTimes(p.dayId); save(); renderAll();
}
function optimizeDay(dayId) {
  const list = placesOfDay(dayId); if (list.length < 3) return;
  const res = [list[0]]; const rest = list.slice(1);
  while (rest.length) {
    const last = res[res.length - 1];
    let bi = 0; rest.forEach((p, i) => { if (haversine(last, p) < haversine(last, rest[bi])) bi = i; });
    res.push(rest.splice(bi, 1)[0]);
  }
  res.forEach((p, i) => (p.order = i)); forgetTimes(dayId); save(); renderAll();
  toast('Visites remises dans l\'ordre le plus court, en partant du premier lieu');
}
function addDay() {
  const t = trip(); const last = t.days[t.days.length - 1];
  let date = '';
  if (last?.date) { const d = new Date(last.date + 'T12:00:00'); d.setDate(d.getDate() + 1); date = d.toISOString().slice(0, 10); }
  const d = { id: uid(), date, label: '', start: '09:00' };
  t.days.push(d); save(); renderAll(); return d;
}

/* ================= photos (Wikipedia + Wikimedia Commons, gratuits, sans clé) ================= */
const PHOTO_KEY = 'mv.photos.v4';
// jeton client Mapillary (gratuit, prévu pour être public dans une app)
const MAPILLARY_TOKEN = 'MLY|29860133336957777|37a8f582aac09125f7beb16d8deab96d';
let photoCache = {};
try { photoCache = JSON.parse(localStorage.getItem(PHOTO_KEY)) || {}; } catch (e) { photoCache = {}; }
const stripTags = (h) => { const d = document.createElement('div'); d.innerHTML = h || ''; return (d.textContent || '').trim(); };
async function photosFor(p) {
  const key = p.lat.toFixed(4) + ',' + p.lon.toFixed(4);
  const old = photoCache[key];
  // les liens des vues Mapillary expirent : on rafraîchit après 3 jours quand il y a du réseau
  if (old && (Date.now() - (old.t || 0) < 3 * 86400000 || !navigator.onLine)) return old;
  const coord = p.lat + '|' + p.lon;
  const out = { wiki: null, photos: [], street: [] };
  // Wikipédia, Commons et Mapillary interrogés en même temps
  const results = await Promise.allSettled([
    (async () => {
    // d'abord l'article qui porte le nom du lieu (temples, musées connus…), s'il est bien au même endroit (moins de 2 km)
    const props = '&prop=pageimages|extracts|info|coordinates&inprop=url&exintro=1&explaintext=1&exsentences=2&piprop=thumbnail&pithumbsize=640';
    const near = (x) => { const c0 = x.coordinates?.[0]; return c0 && haversine(p, { lat: c0.lat, lon: c0.lon }) < 2000; };
    let pages = [];
    if (p.name && !/^\d/.test(p.name)) {
      const base = p.name.replace(/\s*\(.*\)\s*$/, '');
      const w0 = await fetchJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=3&gsrsearch=' + encodeURIComponent(base) + props);
      pages = Object.values(w0.query?.pages || {}).filter((x) => x.thumbnail && near(x));
    }
    // sinon l'article le plus proche, dans un rayon d'1 km au plus
    for (const radius of [400, 1000]) {
      if (pages.length) break;
      const w = await fetchJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggscoord=' + coord +
        '&ggsradius=' + radius + '&ggslimit=5' + props);
      pages = Object.values(w.query?.pages || {}).filter((x) => x.thumbnail);
    }
    pages = pages
      .sort((a, b) => haversine(p, { lat: a.coordinates?.[0]?.lat ?? p.lat, lon: a.coordinates?.[0]?.lon ?? p.lon }) - haversine(p, { lat: b.coordinates?.[0]?.lat ?? p.lat, lon: b.coordinates?.[0]?.lon ?? p.lon }));
    if (pages[0]) {
      const c0 = pages[0].coordinates?.[0];
      out.wiki = { title: pages[0].title, img: pages[0].thumbnail.source, text: pages[0].extract || '', url: pages[0].fullurl,
        dist: c0 ? haversine(p, { lat: c0.lat, lon: c0.lon }) : 0 };
    }
    })(),
    (async () => {
    for (const radius of [250, 800]) {
      const c = await fetchJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggsnamespace=6&ggscoord=' + coord +
        '&ggsradius=' + radius + '&ggslimit=16&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=480', 25000);
      out.photos = Object.values(c.query?.pages || {})
        .map((x) => ({ x, i: x.imageinfo?.[0] }))
        .filter(({ i }) => i && /jpeg|png|webp/.test(i.mime || '') && i.thumburl)
        .slice(0, 12)
        .map(({ i }) => ({ src: i.thumburl, page: i.descriptionurl, by: stripTags(i.extmetadata?.Artist?.value).slice(0, 60), lic: i.extmetadata?.LicenseShortName?.value || '' }));
      out.photoRadius = radius;
      if (out.photos.length >= 3) break;
    }
    })(),
    (async () => {
    const d = 0.0012; // environ 130 m autour du lieu
    const m = await fetchJSON('https://graph.mapillary.com/images?access_token=' + encodeURIComponent(MAPILLARY_TOKEN) +
      '&fields=id,thumb_256_url,thumb_1024_url,captured_at,is_pano,geometry&limit=40&bbox=' + [p.lon - d, p.lat - d, p.lon + d, p.lat + d].join(','), 20000);
    out.street = (m.data || []).filter((x) => x.thumb_256_url && x.geometry)
      .map((x) => ({ id: x.id, small: x.thumb_256_url, big: x.thumb_1024_url, pano: !!x.is_pano, year: x.captured_at ? new Date(x.captured_at).getFullYear() : '',
        dist: haversine(p, { lat: x.geometry.coordinates[1], lon: x.geometry.coordinates[0] }) }))
      .sort((a, b) => a.dist - b.dist).slice(0, 10);
    })()
  ]);
  const failed = results.some((x) => x.status === 'rejected');
  if (failed && old) return old;
  out.failed = failed;
  if (!failed) {  // on ne garde en mémoire que les recherches complètes
    out.t = Date.now();
    photoCache[key] = out;
    const keys = Object.keys(photoCache); if (keys.length > 400) delete photoCache[keys[0]];
    try { localStorage.setItem(PHOTO_KEY, JSON.stringify(photoCache)); } catch (e) { /* plein */ }
  }
  return out;
}
const streetViewUrl = (p) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lon}`;
async function fillPhotos(box, p) {
  box.innerHTML = '<div class="muted">Recherche de photos…</div>';
  const r = await photosFor(p);
  if (!box.isConnected) return;
  const sv = `<a class="text-link" href="${streetViewUrl(p)}" target="_blank" rel="noopener">Ouvrir dans Google Street View</a>`;
  const st = r.street || [];
  const streetHtml = st.length ? `<div class="street">
      <a class="street-main" href="https://www.mapillary.com/app/?pKey=${esc(st[0].id)}&focus=photo" target="_blank" rel="noopener">
        <img src="${esc(st[0].big || st[0].small)}" alt="Vue de la rue près du lieu" loading="lazy">
        <span>Se promener dans la rue${st[0].year ? ' (photo de ' + st[0].year + ')' : ''}</span></a>
      ${st.length > 1 ? `<div class="strip">${st.slice(1).map((x) => `<a href="https://www.mapillary.com/app/?pKey=${esc(x.id)}&focus=photo" target="_blank" rel="noopener" title="${x.year || ''}"><img src="${esc(x.small)}" alt="" loading="lazy"></a>`).join('')}</div>` : ''}</div>` : '';
  if (!r.wiki && !r.photos.length && !st.length) {
    box.innerHTML = (r.failed
      ? `<div class="muted">Les photos n'ont pas pu se charger (réseau lent ou coupé).</div><button type="button" class="text-link" id="photosRetry">Réessayer</button>`
      : `<div class="muted">Aucune photo trouvée dans les environs.</div>`) + sv;
    $('#photosRetry', box)?.addEventListener('click', () => fillPhotos(box, p));
    return;
  }
  box.innerHTML = (r.wiki ? `<figure class="wiki"><img src="${esc(r.wiki.img)}" alt="${esc(r.wiki.title)}" loading="lazy">
      <figcaption>${r.wiki.dist > 500 ? `<b>${esc(r.wiki.title)}</b>, à ${fmtDist(r.wiki.dist)}. ` : ''}${esc(r.wiki.text)} <a href="${esc(r.wiki.url)}" target="_blank" rel="noopener">Lire sur Wikipédia</a></figcaption></figure>` : '') +
    (r.photos.length ? `<div class="strip">${r.photos.map((ph) => `<a href="${esc(ph.page)}" target="_blank" rel="noopener" title="${esc(ph.by + (ph.lic ? ', ' + ph.lic : ''))}"><img src="${esc(ph.src)}" alt="" loading="lazy"></a>`).join('')}</div>` : '') +
    (st.length ? streetHtml : sv) +
    // une seule ligne de crédits (licences CC BY-SA : l'auteur est sur la page de chaque photo)
    `<div class="credit">Photos ${[r.photos.length && 'Wikimedia Commons', st.length && 'Mapillary'].filter(Boolean).join(' et ') || 'Wikipédia'}, CC BY-SA. Touchez une photo pour son auteur.</div>`;
}

/* ================= modal ================= */
function openModal(html, onSubmit) {
  // formulaire neuf à chaque fenêtre : les écouteurs posés par la fenêtre d'avant ne la suivent pas
  const dlg = $('#modal'), old = $('#modalForm'), form = old.cloneNode(false); old.replaceWith(form);
  form.innerHTML = html; delete dlg.dataset.dirty;
  // Entrée dans un champ = le bouton principal (le dernier), pas le premier du formulaire (souvent « Annuler »)
  form.onkeydown = (e) => { const b = $$('.modal-actions button', form).at(-1);
    if (e.key === 'Enter' && b && e.target.matches('input:not([type=checkbox], [type=radio], [type=file])')) { e.preventDefault(); form.requestSubmit(b); } };
  form.onsubmit = (e) => {
    const v = e.submitter?.value || 'ok';
    if (v === 'cancel') return;
    const fd = Object.fromEntries(new FormData(form).entries());
    const keep = onSubmit?.(v, fd, form);
    if (keep === false) e.preventDefault();
  };
  dlg.showModal();
  return form;
}
/* ---- toucher à côté d'une fenêtre la ferme (comme son bouton « fermer » ou « Annuler ») ----
   Seulement un vrai toucher : appui et relâché tous deux hors de la fenêtre, sans glisser.
   Une fenêtre où l'on a commencé à écrire ne se ferme pas : elle frémit pour le rappeler. */
(() => {
  let down = null;
  const outside = (dlg, e) => { const r = dlg.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  document.addEventListener('pointerdown', (e) => {
    const dlg = e.target.closest?.('dialog[open]');
    down = dlg && e.target === dlg && outside(dlg, e) ? { dlg, x: e.clientX, y: e.clientY } : null;
  }, true);
  document.addEventListener('click', (e) => {
    const d = down; down = null;
    if (!d || e.target !== d.dlg || !outside(d.dlg, e) || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
    if (d.dlg.dataset.dirty) { d.dlg.classList.remove('nudge'); void d.dlg.offsetWidth; d.dlg.classList.add('nudge'); return; }
    d.dlg.close();
  }, true);
  // on a commencé à écrire dans une fenêtre : elle ne se ferme plus d'un toucher à côté
  document.addEventListener('input', (e) => { const dlg = e.target.closest?.('dialog'); if (dlg && !e.target.matches('[data-pday]')) dlg.dataset.dirty = '1'; }, true);
  document.addEventListener('close', (e) => { if (e.target.matches?.('dialog')) delete e.target.dataset.dirty; }, true);
})();

/* ---- la corbeille : ce qu'on supprime est froissé en boule et jeté dans une corbeille en osier ----
   La feuille part de l'endroit où elle était (la fenêtre de confirmation), se froisse, décrit une courbe
   et tombe dans la corbeille qui apparaît en bas de l'écran. Décoratif : la suppression est déjà faite. Styles : objets.css. */
function crumple(fromEl, label) {
  if (!fromEl || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = fromEl.getBoundingClientRect(); if (!r.width) return;
  const w = Math.min(r.width, 340), h = Math.min(r.height, 220);
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const bx = window.innerWidth / 2, by = window.innerHeight - 70 - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')) || 0);
  $('.trash-scene')?.remove();
  const o = document.createElement('div'); o.className = 'trash-scene'; o.setAttribute('aria-hidden', 'true');
  o.innerHTML = `<div class="trash-basket" style="left:${bx}px; top:${by}px"><i></i></div>
    <div class="trash-fly" style="left:${cx - w / 2}px; top:${cy - h / 2}px; width:${w}px; height:${h}px; --dx:${bx - cx}px; --dy:${by - cy - 10}px;">
      <div class="trash-paper" style="--sx:${(58 / w).toFixed(3)}; --sy:${(58 / h).toFixed(3)}"><span>${esc(label)}</span></div></div>`;
  document.body.append(o);
  navigator.vibrate?.([0, 260, 10, 520, 16]);
  setTimeout(() => o.remove(), 1700);
}
/** Jeter à la corbeille : la feuille se froisse, et « Remettre » rétablit l'état d'avant pendant quelques secondes. */
function binIt(fromEl, label, onUndo, msg = 'Jeté à la corbeille') {
  crumple(fromEl, label);
  const before = JSON.stringify(state); let after;
  setTimeout(() => { after = JSON.stringify(state); toast(msg, 7000, () => {
    // rien d'autre n'a bougé : on rend l'état d'avant ; sinon on ne remet que ce qui manque, sans effacer le reste
    if (JSON.stringify(state) === after) state = JSON.parse(before); else putBack(state, JSON.parse(before));
    const now = Date.now();
    state.trips.forEach((t) => { t.updatedAt = now; delete state.deleted?.[t.id]; });   // la synchro ne doit pas le rejeter aussitôt
    onUndo?.(); save(); routeLayer.clearLayers(); renderAll(); toast('Remis à sa place');
  }); }, 1300);
}
/** Remet dans `now` les éléments (repérés par id) de `old` qui n'y sont plus, à leur place. */
function putBack(now, old) {
  if (Array.isArray(old)) old.forEach((o, i) => { if (!o?.id) return; const m = now.find((x) => x?.id === o.id); if (m) putBack(m, o); else now.splice(Math.min(i, now.length), 0, o); });
  else if (old && typeof old === 'object') for (const k in old) if (now[k] && typeof now[k] === 'object') putBack(now[k], old[k]); else if (Array.isArray(old[k]) && now[k] == null) now[k] = old[k];
}
/** Supprimer un lieu tout de suite, sans « Êtes-vous sûr ? » : on se rattrape avec « Remettre ». */
function deletePlace(p, fromEl = $('#modal')) {
  binIt(fromEl, p.name, () => window.mvUnkeepPhotos?.(p));
  const t = trip(); t.places = t.places.filter((x) => x !== p);
  window.mvKeepPhotos?.(t, p);   // ses photos restent dans l'album (carnet.js)
  if (p.dayId) renumber(p.dayId); save(); renderAll();
}
function ask(title, text, okLabel = 'Oui', danger = false) {
  return new Promise((res) => {
    openModal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <div class="modal-actions"><button class="btn light" value="cancel">Annuler</button><button class="btn ${danger ? 'danger' : ''}" value="ok">${esc(okLabel)}</button></div>`,
    (v) => {
      if (v === 'ok' && danger) {
        if (/^(Supprimer|Retirer)$/.test(okLabel)) binIt($('#modal'), text || title); else crumple($('#modal'), text || title);
      }
      res(v === 'ok');
    });
    $('#modal').addEventListener('close', () => res(false), { once: true });
  });
}
// le jour d'un lieu, écrit comme du texte mais qu'on change d'un toucher
function dayPick(p) {
  // court (« lun. 14 déc. · Jour 1 ») : le jour et la durée tiennent sur une ligne
  return `<select class="day-pick" data-pday="${p.id}" aria-label="Jour de visite"><option value="">Pas encore placé</option>${trip().days.map((d, i) =>
    `<option value="${d.id}" ${d.id === p.dayId ? 'selected' : ''}>${d.date ? esc(fmtDate(d.date)) + ' · ' : ''}Jour ${i + 1}</option>`).join('')}<option value="__new">Nouveau jour</option></select>`;
}
function dayOptions(selected) {
  return `<option value="">Pas encore placé</option>` + trip().days.map((d) =>
    `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${esc(dayTitle(d))}${d.date ? ' (' + esc(fmtDate(d.date)) + ')' : ''}</option>`).join('') +
    `<option value="__new">Nouveau jour</option>`;
}
/** Fiche d'un lieu : photos, vue de la rue, infos, et accès à la modification. */
function showPlace(p) {
  openModal(`<button class="icon-btn fiche-close" value="cancel" formnovalidate aria-label="Fermer">${icon('close')}</button><h2>${esc(p.name)}</h2>
    <p class="muted" style="margin:calc(-1 * var(--space-2)) 0 0">${dayPick(p)}${p.duration ? ' · ' + esc(fmtDur(p.duration * 60)) + ' de visite' : ''}</p>
    <div id="placeJournal"></div>
    ${p.note ? `<div class="place-note can-copy">${esc(p.note)}</div>` : ''}
    <div class="place-info" id="placeInfo"></div>
    <div class="photos" id="placePhotos"></div>
    ${p.address ? `<p class="muted can-copy" style="margin:0">${esc(p.address)}</p>` : ''}
    <div class="modal-actions">
      <button class="text-link" value="from" formnovalidate>Temps depuis ici</button>
      <span class="grow"></span>
      <button class="btn light" value="edit" formnovalidate>Modifier</button>
      <button class="btn" value="go" formnovalidate>Y aller</button>
    </div>`, (v) => {
    if (v === 'go') window.mvNav?.start(p);   // tout de suite : l'iPhone ne demande la boussole que pendant le toucher
    if (v === 'edit') setTimeout(() => editPlace(p, true), 50);
    if (v === 'from') { selectedFrom = p.id; showTab('times'); setSheet('half'); }
  });
  document.activeElement?.blur();   // sinon la fenêtre met le jour en tête encadré, comme si on l'avait touché
  fillPhotos($('#placePhotos'), p);
  window.mvJournalBox?.(p, $('#placeJournal'));
  window.MVInfo?.fillPlace($('#placeInfo'), p);
}

function editPlace(p, back = false) {
  openModal(`<h2>${esc(p.name)}</h2>
    <label>Nom<input type="text" name="name" value="${esc(p.name)}" required></label>
    <label>Jour de visite<select name="dayId">${dayOptions(p.dayId)}</select></label>
    <div class="row two">
      <label>Heure prévue<input type="time" name="at" value="${esc(p.at || '')}"></label>
      <label>Durée de la visite (minutes)<input type="number" name="duration" min="0" step="5" value="${p.duration ?? 60}"></label>
    </div>
    <label>Notes (horaires, prix, réservation…)<textarea name="note">${esc(p.note)}</textarea></label>
    <div class="visit-row">
      <label style="flex-direction:row;align-items:center;gap:var(--space-4)"><input type="checkbox" name="done" ${p.done ? 'checked' : ''}> Déjà visité, le</label>
      <input type="date" name="visitedAt" aria-label="Date de la visite" value="${esc(p.visitedAt || '')}" max="${localISO()}" ${p.done ? '' : 'disabled'}>
    </div>
    <label>Adresse<span class="row"><input type="search" name="address" class="grow" value="${esc(p.address)}" autocomplete="off" enterkeyhint="search" placeholder="ex. 12 rue de la Paix, Paris"><button type="button" class="btn small light" id="addrFind">Chercher</button></span></label>
    <div class="addr-results" id="addrRes" hidden></div>
    <button class="text-link" value="move" formnovalidate style="align-self:flex-start">Ou déplacer la punaise sur la carte</button>
    <div class="modal-actions">
      <button class="btn danger" value="delete" formnovalidate>Supprimer</button>
      <span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button>
      <button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    if (v === 'delete') return deletePlace(p);
    if (v === 'move') { focusPlace(p, false); setTimeout(() => startMove(p), 700); return; }
    // nouvelle adresse écrite mais pas choisie dans la liste : on cherche d'abord où planter la punaise
    const addr = (fd.address || '').trim();
    if (!picked && addr && addr !== (p.address || '').trim() && !keepText) { findAddr(true); return false; }
    p.name = fd.name.trim() || p.name;
    p.duration = Math.max(0, parseInt(fd.duration, 10) || 0);
    p.note = fd.note || '';
    const at = fd.at || '';
    if (!!fd.done !== !!p.done) delete p.byPhoto;  // cochée ou décochée à la main : plus « par une photo »
    p.visitedAt = fd.done ? (fd.visitedAt || p.visitedAt || localISO()) : null;
    p.done = !!fd.done;
    let dayId = fd.dayId || null;
    if (dayId === '__new') dayId = addDay().id;
    if (dayId !== p.dayId) movePlaceToDay(p, dayId);
    if (at) p.at = at; else delete p.at;
    if (picked) {
      Object.assign(p, { address: picked.address || addr, lat: picked.lat, lon: picked.lon,
        city: picked.city || p.city, country: picked.country || p.country, cc: picked.cc || p.cc });
      if (picked.osm) p.osm = picked.osm; else delete p.osm;      // infos et horaires recherchés à la nouvelle place
      if (picked.local) p.local = picked.local; else delete p.local;
      plantedAt[p.id] = Date.now();
    } else if (addr) p.address = addr;
    save(); renderAll();
    if (picked) { setTimeout(() => focusPlace(p, false), 80); toast('Punaise replantée à la nouvelle adresse'); }
    else if (back) setTimeout(() => showPlace(p), 50);   // ouvert depuis la fiche : on y revient
  });
  /* ---- changer l'adresse : on cherche, on choisit, et la punaise est replantée en enregistrant ---- */
  let picked = null, keepText = false;
  const form = $('#modalForm'), addrIn = $('[name=address]', form), res = $('#addrRes', form);
  const note = (html) => { res.hidden = false; res.innerHTML = `<p class="addr-note">${html}</p>`; };
  async function findAddr(fromSave) {
    const q = addrIn.value.trim(); if (!q) return;
    picked = null; keepText = false;
    note('Recherche…');
    let list;
    try { list = await geocodeAll(q, p); } catch (e) { list = null; }
    const keep = `<button type="button" class="addr-keep" data-keep>Garder ce texte, sans déplacer la punaise</button>`;
    if (!list) res.innerHTML = `<p class="addr-note">Recherche impossible (pas de réseau ?).</p>` + keep;
    else if (!list.length) res.innerHTML = `<p class="addr-note">Rien trouvé. Essayez « numéro, rue, ville ».</p>` + keep;
    else {
      res.innerHTML = (fromSave ? `<p class="addr-note">Où est cette adresse ? Choisissez-la, la punaise ira s'y planter.</p>` : '') +
        list.map((r, i) => `<button type="button" data-ri="${i}">${resultHTML(r)}</button>`).join('') + keep;
      $$('[data-ri]', res).forEach((b) => b.addEventListener('click', () => {
        picked = list[+b.dataset.ri];
        addrIn.value = picked.address || picked.name;
        const far = haversine(p, picked);
        note(`La punaise sera replantée ici en enregistrant${far > 1000 ? ', à ' + (Math.round(far / 100) / 10).toLocaleString('fr-FR') + ' km de sa place actuelle' : ''}.`);
      }));
    }
    $('[data-keep]', res)?.addEventListener('click', () => { keepText = true; note('L\'adresse sera changée, la punaise reste où elle est.'); });
    if (fromSave) res.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  $('#addrFind', form).addEventListener('click', () => findAddr(false));
  addrIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); findAddr(false); } });
  addrIn.addEventListener('input', () => { picked = null; keepText = false; res.hidden = true; });
  // cocher « Déjà visité » propose la date du jour, qu'on peut changer
  const done = $('#modalForm [name=done]'), when = $('#modalForm [name=visitedAt]');
  done?.addEventListener('change', () => { when.disabled = !done.checked; if (done.checked && !when.value) when.value = localISO(); });
}
function editDay(d) {
  openModal(`<h2>${esc(dayTitle(d))}</h2>
    <label>Date<input type="date" name="date" value="${esc(d.date)}"></label>
    <label>Nom du jour (ex. « Rome centre »)<input type="text" name="label" value="${esc(d.label)}"></label>
    <label>Heure de départ<input type="time" name="start" value="${esc(d.start || '09:00')}"></label>
    <div class="modal-actions">
      <button class="btn danger" value="delete">Supprimer ce jour</button><span class="grow"></span>
      <button class="btn light" value="cancel">Annuler</button><button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    const t = trip();
    if (v === 'delete') {
      setTimeout(async () => {
        if (await ask('Supprimer ce jour ?', 'Les lieux de ce jour redeviennent « non planifiés ».', 'Supprimer', true)) {
          t.places.forEach((p) => { if (p.dayId === d.id) p.dayId = null; });
          t.days = t.days.filter((x) => x !== d); save(); renderAll();
        }
      }, 50);
      return;
    }
    d.date = fd.date; d.label = fd.label.trim(); d.start = fd.start || '09:00';
    save(); renderAll();
  });
}
function openTrips() {
  const list = state.trips.map((t) => `<div class="trip-item ${t.id === state.currentTripId ? 'current' : ''}">
      <div class="grow"><b>${esc(t.name)}</b><div class="muted">${t.places.length} lieux · ${t.days.length} jours</div></div>
      <button class="btn small ghost" value="open:${t.id}">Ouvrir</button>
      <button class="icon-btn" value="rename:${t.id}" aria-label="Renommer">${icon('pencil')}</button>
      <button class="icon-btn" value="del:${t.id}" aria-label="Supprimer">${icon('trash')}</button>
    </div>`).join('');
  openModal(`<h2>Mes voyages</h2>${list}
    <label>Nouveau voyage<input type="text" name="newName" placeholder="ex. Japon 2027"></label>
    <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Fermer</button><button class="btn" value="create">Créer le voyage</button></div>`,
  (v, fd) => {
    const [act, id] = v.split(':');
    if (act === 'create') {
      const t = newTrip(fd.newName?.trim() || 'Nouveau voyage'); state.trips.push(t); state.currentTripId = t.id;
      save(); routeLayer.clearLayers(); renderAll(); return;
    }
    if (act === 'open') { state.currentTripId = id; save(); routeLayer.clearLayers(); renderAll(); setTimeout(fitAll, 100); return; }
    const t = state.trips.find((x) => x.id === id); if (!t) return;
    if (act === 'rename') {
      setTimeout(() => openModal(`<h2>Renommer</h2><label>Nom<input type="text" name="n" value="${esc(t.name)}" required></label>
        <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">OK</button></div>`,
      (v2, f2) => { t.name = f2.n.trim() || t.name; t.updatedAt = Date.now(); store(); scheduleSync(); renderAll(); }), 50);
    }
    if (act === 'del') {
      setTimeout(async () => {
        if (await ask('Supprimer « ' + t.name + ' » ?', 'Tous ses lieux et jours seront effacés' + (state.syncCode ? ', aussi sur vos autres appareils.' : ' de ce téléphone.'), 'Supprimer', true)) {
          state.trips = state.trips.filter((x) => x !== t);
          (state.deleted ||= {})[t.id] = Date.now();
          if (!state.trips.length) state.trips.push(newTrip('Mon voyage'));
          if (state.currentTripId === t.id) state.currentTripId = state.trips[0].id;
          save(); routeLayer.clearLayers(); renderAll();
        }
      }, 50);
    }
  });
}

/* ================= search ================= */
$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#searchInput').value.trim(); const box = $('#searchResults');
  if (!q) { box.hidden = true; return; }
  box.hidden = false; box.innerHTML = '<div class="empty">Recherche…</div>';
  try {
    const res = await geocodeAll(q);
    if (!res.length) { box.innerHTML = '<div class="empty">Aucun résultat. Essayez « nom, ville » ou appuyez longuement sur la carte.</div>'; return; }
    box.innerHTML = res.map((r, i) => `<button type="button" data-i="${i}">${flag(r.cc)} ${resultHTML(r)}</button>`).join('');
    $$('button', box).forEach((b) => b.addEventListener('click', () => {
      const r = res[+b.dataset.i]; box.hidden = true; $('#searchInput').value = ''; $('#searchInput').blur();
      const p = addPlace(r); focusPlace(p);
    }));
  } catch (err) {
    box.innerHTML = '<div class="empty">Recherche impossible (pas de réseau ?).</div>';
  }
});
$('#searchInput').addEventListener('input', () => { if (!$('#searchInput').value) $('#searchResults').hidden = true; });
map.on('click', () => { $('#searchResults').hidden = true; });

/* ================= sheet & tabs ================= */
let currentTab = 'places';
// hauteurs du volet calculées sur la partie vraiment visible de l'écran (la barre d'adresse du navigateur
// mange une partie de 100vh sur Android) : en plein écran, le volet s'arrête juste sous la recherche.
// app Android plein écran : les barres du téléphone passent par-dessus, le volet ne doit pas sauter
let fullVh = 0, fullW = 0;
function sizeSheet() {
  let vh = window.visualViewport?.height || window.innerHeight;
  if (matchMedia('(display-mode: fullscreen)').matches) {
    if (innerWidth !== fullW) { fullW = innerWidth; fullVh = 0; }
    vh = fullVh = Math.max(fullVh, vh);
  }
  const topBottom = $('.search').getBoundingClientRect().bottom + 10;
  const root = document.documentElement.style;
  root.setProperty('--sheet-full', Math.max(240, vh - topBottom) + 'px');
  root.setProperty('--sheet-half', Math.round(vh * 0.46) + 'px');
  // volet baissé : juste la poignée et les onglets, rien du contenu ne dépasse dessous
  const safe = parseFloat(getComputedStyle($('.sheet-paper')).paddingBottom) || 0;
  const minH = $('#sheetHandle').offsetHeight + $('.tabs').offsetHeight + safe;
  if (minH > 40) root.setProperty('--sheet-min', Math.ceil(minH) + 'px');
}
function setSheet(s) {
  sizeSheet();
  $('#sheet').dataset.state = s;
  const base = { min: 'var(--sheet-min)', half: 'var(--sheet-half)', full: 'var(--sheet-full)' }[s];
  document.documentElement.style.setProperty('--fab-base', base);
  $$('.fab').forEach((f) => (f.style.display = s === 'full' && innerWidth < 900 ? 'none' : ''));
}
window.addEventListener('resize', () => setSheet($('#sheet').dataset.state));
window.visualViewport?.addEventListener('resize', () => sizeSheet());
$('#sheetHandle').addEventListener('click', () => {
  const s = $('#sheet').dataset.state; setSheet(s === 'min' ? 'half' : s === 'half' ? 'full' : 'half');
});
// glisser vers le haut ou le bas sur la poignée OU sur les onglets
let touchY = null, touchX = null;
for (const el of [$('#sheetHandle'), $('.tabs')]) {
  el.addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; touchX = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (touchY == null) return;
    const dy = e.changedTouches[0].clientY - touchY, dx = e.changedTouches[0].clientX - touchX; touchY = null;
    if (Math.abs(dy) < 30 || Math.abs(dx) > Math.abs(dy)) return;
    e.preventDefault();
    const s = $('#sheet').dataset.state;
    if (dy < 0) setSheet(s === 'min' ? 'half' : 'full');
    else setSheet(s === 'full' ? 'half' : 'min');
  });
}
// chaque onglet garde sa place dans la feuille : on revient là où on en était, et un onglet neuf s'ouvre en haut
const tabScroll = {};
function showTab(name) {
  const body = $('.sheet-body');
  if (body && name !== currentTab) tabScroll[currentTab] = body.scrollTop;
  const back = name !== currentTab;
  currentTab = name;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-panel').forEach((p) => (p.hidden = p.id !== 'tab-' + name));
  if ($('#sheet').dataset.state === 'min') setSheet('half');
  renderTab();
  if (body && back) { const y = tabScroll[name] || 0; body.scrollTop = y; requestAnimationFrame(() => { body.scrollTop = y; }); }
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#tripBtn').addEventListener('click', openTrips);
$('#fitBtn').addEventListener('click', () => { routeLayer.clearLayers(); fitAll(); });
$('#locateBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Position non disponible');
  navigator.geolocation.getCurrentPosition((pos) => {
    const ll = [pos.coords.latitude, pos.coords.longitude];
    L.circleMarker(ll, { radius: 8, color: tok('shine'), weight: 3, fillColor: tok('gps'), fillOpacity: 1 }).addTo(routeLayer);
    map.flyTo(ll, 15);
  }, () => toast('Impossible d\'obtenir votre position'), { enableHighAccuracy: true, timeout: 10000 });
});

/* ================= rendering ================= */
function renderAll() {
  $('#tripName').textContent = trip().name;
  document.title = trip().name + ' · Maggie Monde';
  renderMarkers(); renderTab();
}
function renderTab() {
  // les onglets ajoutés par d'autres fichiers (ex. carnet.js) s'inscrivent dans window.mvTabs
  (({ places: renderPlaces, plan: renderPlan, times: renderTimes, more: renderMore })[currentTab] || window.mvTabs?.[currentTab])?.();
}
function modeChips(onChange) {
  // le moyen « par défaut » ; chaque trajet peut en avoir un autre (choisi sur le trajet lui-même). L'avion se choisit trajet par trajet.
  const html = `<div class="modes"><span class="modes-label">Par défaut</span>${Object.entries(MODES).filter(([k]) => k !== 'plane' || state.mode === 'plane').map(([k, m]) =>
    `<button class="mode ${state.mode === k ? 'active' : ''}" data-mode="${k}" aria-pressed="${state.mode === k}">${m.label}</button>`).join('')}</div>`;
  setTimeout(() => $$('[data-mode]').forEach((b) => b.addEventListener('click', () => { state.mode = b.dataset.mode; save(); onChange(); })), 0);
  return html;
}
function placeRow(p, extraRight = '', showDay = true) {
  const label = p.dayId ? placesOfDay(p.dayId).indexOf(p) + 1 : '';
  const d = p.dayId && dayById(p.dayId);
  return `<div class="place ${p.done ? 'done' : ''}" data-pid="${p.id}">
    <div class="dot${p.dayId ? '' : ' none'}" style="${p.dayId ? 'background:' + dayColor(p.dayId) : ''}">${label}</div>
    <div class="info" data-focus="${p.id}"><div class="name">${esc(p.name)}</div>
      <div class="sub">${esc([showDay ? (d ? dayTitle(d) : 'pas encore placé') : '', p.city || p.country].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '))}</div></div>
    ${extraRight}
    <button class="icon-btn" data-edit="${p.id}" aria-label="Modifier">${icon('pencil')}</button>
  </div>`;
}
function bindRows(root) {
  $$('[data-focus]', root).forEach((el) => el.addEventListener('click', () => { const p = placeById(el.dataset.focus); if (p) { focusPlace(p, false); showPlace(p); } }));
  $$('[data-edit]', root).forEach((el) => el.addEventListener('click', () => { const p = placeById(el.dataset.edit); if (p) editPlace(p); }));
  $$('.place[data-pid]', root).forEach(rowGestures);
  // les 3 premières fois, une ligne se pousse d'elle-même : on voit qu'elle se glisse
  const first = $('.place.swipe', root), seen = +localStorage.getItem('mv.swipe.tip') || 0;
  if (first && seen < 3 && !bindRows.peeked && $('#sheet').dataset.state !== 'min' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    bindRows.peeked = true; localStorage.setItem('mv.swipe.tip', seen + 1); first.dataset.hint = 'Visité'; first.classList.add('peek');
  }
}
/* ---- gestes sur une ligne de lieu ----
   Glisser vers la droite = visité (ou plus), vers la gauche = à la corbeille. Pas dans l'agenda : là, glisser tourne les pages.
   Appui long (ou clic droit) = petit menu du lieu, partout. */
function rowGestures(row) {
  const p = placeById(row.dataset.pid); if (!p) return;
  swipeRow(row, {
    hint: (dx) => dx > 0 ? (p.done ? 'Pas encore visité' : 'Visité') : 'À la corbeille',
    right: () => { setVisited(p, !p.done); save(); renderAll(); toast(p.name + (p.done ? ' : visité' : ' : pas encore visité')); },
    left: () => deletePlace(p, row),
    hold: () => placeMenu(p),
  });
}
/** Glisser une ligne (lieu, dépense…) : o.left / o.right à plus de 35 % de sa largeur, o.hold à l'appui long. */
function swipeRow(row, o) {
  const swipe = !row.closest('.agenda');
  if (swipe) row.classList.add('swipe');
  let x0 = null, y0 = 0, dx = 0, moved = false, hold;
  row.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('button, select, a');
    if (e.button || (t && t !== row)) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; moved = false;
    clearTimeout(hold); if (o.hold) hold = setTimeout(() => { x0 = null; o.hold(); }, 550);
  });
  row.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0;
    if (!o.right) dx = Math.min(dx, 0);
    if (!o.left) dx = Math.max(dx, 0);
    if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) > 8) {
      clearTimeout(hold);
      if (!swipe || Math.abs(e.clientY - y0) > Math.abs(e.clientX - x0)) { x0 = null; return; }   // défilement vertical : on laisse faire
      moved = true; row.setPointerCapture(e.pointerId);
    }
    if (!moved) return;
    row.dataset.hint = o.hint(dx);
    row.classList.toggle('far', Math.abs(dx) > row.offsetWidth * .35);
    row.style.transform = `translateX(${dx}px)`;
  });
  const end = () => {
    clearTimeout(hold); if (x0 == null) return; x0 = null;
    const go = moved && Math.abs(dx) > row.offsetWidth * .35;
    row.style.transform = ''; row.classList.remove('far'); delete row.dataset.hint;   // le mot ne traîne pas pendant le retour
    if (moved) { row.dataset.swiped = '1'; setTimeout(() => delete row.dataset.swiped, 300); }   // pas de fiche ouverte à la fin du geste
    if (go) (dx < 0 ? o.left : o.right)();
  };
  row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
  row.addEventListener('click', (e) => { if (row.dataset.swiped) { e.stopPropagation(); e.preventDefault(); } }, true);
  if (o.hold) row.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(hold); x0 = null; o.hold(); });
}
/** Petit menu d'un lieu (appui long sur sa ligne ou sa punaise) : les gestes de tous les jours, sans ouvrir la fiche. */
function placeMenu(p) {
  if ($('#modal').open) return;   // l'appui long et le clic droit arrivent parfois tous les deux
  navigator.vibrate?.(12);
  openModal(`<h2>${esc(p.name)}</h2>
    <p class="muted" style="margin:calc(-1 * var(--space-2)) 0 0">${dayPick(p)}</p>
    <label class="visit-check"><input type="checkbox" data-visit="${p.id}" ${p.done ? 'checked' : ''}><span class="box"></span>${p.done ? 'Visité' : 'Pas encore visité'}</label>
    <div class="modal-actions">
      <button class="text-link danger" value="delete" formnovalidate>Supprimer</button>
      <button class="text-link" value="view" formnovalidate>Voir la fiche</button>
      <span class="grow"></span>
      <button class="btn light" value="edit" formnovalidate>Modifier</button>
      <button class="btn" value="go" formnovalidate>Y aller</button>
    </div>`, (v) => {
    if (v === 'go') window.mvNav?.start(p);
    if (v === 'edit') setTimeout(() => editPlace(p), 50);
    if (v === 'view') setTimeout(() => showPlace(p), 50);
    if (v === 'delete') deletePlace(p);
  });
  document.activeElement?.blur();
  // cocher ici ferme le menu : c'est fait
  $('#modalForm [data-visit]').addEventListener('change', () => setTimeout(() => $('#modal').close(), 350));
}

function renderPlaces() {
  const el = $('#tab-places'); const t = trip();
  if (!t.places.length) {
    el.innerHTML = `<div class="empty-state"><span class="hand">Où part-on ?</span>
      Cherchez un lieu ou une adresse dans la barre en haut,<br>ou appuyez longuement sur la carte pour y poser un point.</div>`;
    return;
  }
  const byCountry = {};
  t.places.forEach((p) => { const k = p.country || 'Autre'; (byCountry[k] ||= { cc: p.cc, list: [] }).list.push(p); });
  const countries = Object.keys(byCountry).sort((a, b) => a.localeCompare(b, 'fr'));
  const visited = t.places.filter((p) => p.done).length;
  el.innerHTML = `<div class="summary">${countries.length} pays, ${t.places.length} lieu${t.places.length > 1 ? 'x' : ''}${visited ? ', ' + visited + ' déjà visité' + (visited > 1 ? 's' : '') : ''}</div>
` + countries.map((c) => `<button class="country-head" data-country="${esc(c)}" title="Voir ce pays sur la carte">${flag(byCountry[c].cc)} ${esc(c)} <span class="count">${byCountry[c].list.length} ${byCountry[c].list.length > 1 ? 'lieux' : 'lieu'}</span></button>` +
      byCountry[c].list.map((p) => placeRow(p)).join('')).join('');
  bindRows(el);
  $$('[data-country]', el).forEach((b) => b.addEventListener('click', () => {
    const pts = byCountry[b.dataset.country].list.map((p) => [p.lat, p.lon]);
    routeLayer.clearLayers();
    map.fitBounds(pts, { padding: [40, 40], paddingBottomRight: [0, sheetPx()], maxZoom: 14 });
  }));
}

/* ================= la fiche du jour =================
   Pendant le voyage (et la veille du départ), une fiche bristol est tenue par un trombone en haut du planning :
   l'heure de départ, le prochain lieu, le prochain billet pas encore composté (voie, voiture, place), la météo et l'hôtel du soir.
   Tout vient de ce qui est déjà saisi ; rien n'est demandé en plus. */
function dayCardDay(t) {
  const today = localISO(), tomorrow = localISO(new Date(Date.now() + 86400000));
  const d = t.days.find((x) => x.date === today);
  if (d) return { d, when: 'Aujourd\'hui' };
  const n = t.days.find((x) => x.date === tomorrow);
  return n ? { d: n, when: 'Demain' } : null;
}
function dayCard(t) {
  const x = dayCardDay(t); if (!x) return '';
  const { d, when } = x; const list = placesOfDay(d.id);
  if (!list.length) return '';
  const dt = new Date(d.date + 'T12:00:00');
  const morning = typeof morningOf === 'function' ? morningOf(d) : null;
  const night = typeof nightOf === 'function' ? nightOf(d) : null;
  // le prochain billet recopié (train ou avion) pas encore composté
  let tk = null;
  for (let i = 0; i < list.length - 1 && !tk; i++) {
    const k = punchKey(list[i], list[i + 1]); const f = t.flights?.[k];
    if (f && (f.dep || f.no || f.gate || f.seat) && !t.punched?.[k]) tk = { i, f, a: list[i], b: list[i + 1], plane: t.legModes?.[k] === 'plane' };
  }
  const next = list.find((p) => !p.done);
  const rows = [];
  rows.push(`<p><span class="dc-k">départ</span>${esc(frHour(parseHHMM(d.start)))}${morning ? ' de ' + esc(morning.name) : ''}</p>`);
  if (next) rows.push(`<p><span class="dc-k">${next === list[0] ? 'premier lieu' : 'prochain lieu'}</span><button type="button" class="dc-go" data-dcfocus="${esc(next.id)}">${esc(next.name)}</button>${next.at ? ' vers ' + esc(frHour(parseHHMM(next.at))) : ''}</p>`);
  if (tk) {
    const f = tk.f;
    const bits = [[tk.plane ? 'vol' : 'train', f.no], [tk.plane ? 'décolle' : 'départ', f.dep && frHour(parseHHMM(f.dep))], ['atterrit', tk.plane && f.arr && frHour(parseHHMM(f.arr))], [tk.plane ? 'porte' : 'voie', f.gate],
      ['voiture', !tk.plane && f.car], ['place', f.seat], ['résa', f.ref]].filter(([, v]) => v);
    rows.push(`<button type="button" class="dc-ticket" data-dcleg="${esc(d.id)}:${tk.i}" aria-label="Voir ce billet dans l'agenda">
      <span class="dc-route">${esc(tk.a.name)} <span aria-hidden="true">→</span> ${esc(tk.b.name)}</span>
      <span class="dc-fields">${bits.map(([n, v]) => `<span><small>${n}</small>${esc(v)}</span>`).join('')}</span></button>`);
  }
  rows.push(`<p class="dc-wx" data-dcwx="${esc(d.id)}" hidden></p>`);
  const tks = (t.tickets || []).filter((x) => x.dayId === d.id);
  if (tks.length) rows.push(`<p><span class="dc-k">billets</span><span class="dc-list">${tks.map((x) => `<button type="button" class="dc-go" data-dctk="${esc(x.id)}">${esc(x.label || 'Billet')}</button>`).join(', ')}</span></p>`);
  if (night) rows.push(`<p><span class="dc-k">${when === "Demain" ? "le soir" : "ce soir"}</span><button type="button" class="dc-go" data-dctaxi="${esc(night.id)}" title="Montrer au taxi">${esc(night.name)}</button>${night.address ? `<span class="dc-addr can-copy">${esc(night.address)}</span>` : ''}</p>`);
  return `<div class="day-card" style="--day:${dayColor(d.id)}"><span class="dc-clip" aria-hidden="true"></span>
    <h4>${when}, ${esc(WEEKDAY[dt.getDay()])} ${dt.getDate()}<small>${esc(dayTitle(d))}, ${list.length} lieu${list.length > 1 ? 'x' : ''}</small></h4>${rows.join('')}</div>`;
}
function bindDayCard(el) {
  const card = $('.day-card', el); if (!card) return;
  $$('[data-dcfocus]', card).forEach((b) => b.addEventListener('click', () => { const p = placeById(b.dataset.dcfocus); if (p) showPlace(p); }));
  $$('[data-dctaxi]', card).forEach((b) => b.addEventListener('click', () => window.MVInfo?.showTaxi((trip().stays || []).find((s) => s.id === b.dataset.dctaxi))));
  $$('[data-dctk]', card).forEach((b) => b.addEventListener('click', () => window.mvPochette?.show(b.dataset.dctk)));
  $$('[data-dcleg]', card).forEach((b) => b.addEventListener('click', () => {
    const [dayId] = b.dataset.dcleg.split(':'); const i = trip().days.findIndex((x) => x.id === dayId);
    if (i >= 0) agendaGo(el, i);
    setTimeout(() => $(`[data-leg="${b.dataset.dcleg}"]`, el)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350);
  }));
  // la météo du jour : recopiée de la ligne météo de la page d'agenda dès qu'elle arrive (info.js)
  const wx = $('[data-dcwx]', card); const src = wx && $(`.agenda [data-wx="${wx.dataset.dcwx}"]`, el);
  if (wx && src) {
    const copy = () => { if (src.textContent.trim()) { wx.innerHTML = '<span class="dc-k">météo</span>' + src.innerHTML; wx.hidden = false; } };
    copy(); new MutationObserver(copy).observe(src, { childList: true, subtree: true, characterData: true });
  }
}
let planToken = 0;
let agendaAt = 0;   // page de l'agenda ouverte (on la garde quand le planning se redessine)
let agendaFor = '';  // voyage + date pour lesquels l'agenda a déjà été ouvert sur « aujourd'hui » (le signet)
const WEEKDAY = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTH = ['janv.', 'févr.', 'mars', 'avril', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/* l'agenda : chaque jour est une page à spirale ; on les feuillette du doigt (défilement horizontal aimanté)
   ou avec les onglets intercalaires de couleur. Autant de pages côte à côte que la place le permet (objets.css). */
function agendaStep(ag) { const p = ag.firstElementChild; return p ? p.offsetWidth + parseFloat(getComputedStyle(ag).columnGap || 0) : 1; }
function agendaSync(ag, root) {
  const i = Math.round(ag.scrollLeft / agendaStep(ag)); agendaAt = i;
  const per = Math.max(1, Math.round(ag.clientWidth / agendaStep(ag)));
  $$('[data-agday]', root).forEach((b) => { const k = +b.dataset.agday; b.classList.toggle('active', k >= i && k < i + per); });
}
function agendaGo(root, i, smooth = true) {
  const ag = $('.agenda', root); if (!ag) return;
  ag.scrollTo({ left: i * agendaStep(ag), behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
}
/* ---- les notes au crayon de l'agenda (day.slots) : repas, trajets, lignes sans lieu d'un programme collé ----
   Chaque note se glisse entre les lieux selon son heure. notes[0] = avant le 1er lieu, notes[i + 1] = après le lieu i. */
const SLOT_ICON = { meal: 'meal', travel: 'route', note: 'pencil' };
function slotHtml(d, x) {
  const when = x.at ? frHour(parseHHMM(x.at)) + (x.end ? ' – ' + frHour(parseHHMM(x.end)) : '') : '';
  return `<button type="button" class="slot slot-${esc(x.kind || 'note')}" data-slot="${d.id}:${x.id}" title="Modifier la note">
    <span class="slot-time">${when}</span>${icon(SLOT_ICON[x.kind] || 'pencil')}<span class="slot-text">${esc(x.text)}${x.note ? ` <i>(${esc(x.note)})</i>` : ''}</span></button>`;
}
function slotNotes(d, list) {
  const out = []; const slots = slotsOf(d); if (!slots.length) return out;
  // heure connue de chaque lieu : la prévue, sinon celle du lieu d'avant
  let key = -1; const keys = list.map((p) => (key = p.at ? parseHHMM(p.at) : key));
  slots.forEach((x) => {
    const t = x.at ? parseHHMM(x.at) : Infinity;
    let i = keys.findIndex((k) => k > t);   // la note va juste avant le premier lieu prévu plus tard
    if (i < 0) i = list.length;
    out[i] = (out[i] || '') + slotHtml(d, x);
  });
  return out;
}
function editSlot(d, x) {
  const isNew = !x; x ||= { id: uid(), at: '', text: '', kind: 'note' };
  openModal(`<h2>${isNew ? 'Une note dans l\'agenda' : 'Note de l\'agenda'}</h2>
    <div class="row pair"><label>Heure<input type="time" name="at" value="${esc(x.at)}"></label><label>Jusqu'à<input type="time" name="end" value="${esc(x.end || '')}"></label></div>
    <label>Ce qui est prévu<input type="text" name="text" value="${esc(x.text)}" required placeholder="Déjeuner, trajet, rendez-vous…"></label>
    <label>Précision<input type="text" name="note" value="${esc(x.note || '')}" placeholder="à confirmer, réservé…"></label>
    <p class="muted" style="margin:0">Une note n'a pas de punaise sur la carte. Pour un vrai lieu, cherchez-le dans la barre en haut.</p>
    <div class="modal-actions">
      ${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Supprimer</button>'}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    if (v === 'delete') {
      setTimeout(async () => {
        if (await ask('Supprimer cette note ?', x.text, 'Supprimer', true)) { d.slots = (d.slots || []).filter((s) => s !== x); save(); renderAll(); }
      }, 50);
      return;
    }
    x.at = fd.at || ''; x.end = fd.end && fd.end > x.at ? fd.end : ''; x.text = fd.text.trim() || x.text; x.note = (fd.note || '').trim();
    if (!x.end) delete x.end;
    if (isNew) (d.slots ||= []).push(x);
    save(); renderAll();
  });
}
function renderPlan() {
  const el = $('#tab-plan'); const t = trip(); const token = ++planToken;
  const unplanned = t.places.filter((p) => !p.dayId);
  el.innerHTML = '<div id="offlineNote"></div>' + dayCard(t) + modeChips(renderPlan) +
    (t.days.length > 1 ? `<nav class="ag-tabs" aria-label="Aller au jour">${t.days.map((d, i) => `<button type="button" data-agday="${i}" style="--day:${dayColor(d.id)}"${d.date === localISO() ? ' class="today" title="Aujourd\'hui"' : ''}>${d.date ? esc(new Date(d.date + 'T12:00:00').getDate() + ' ' + MONTH[new Date(d.date + 'T12:00:00').getMonth()]) : 'Jour ' + (i + 1)}</button>`).join('')}</nav>` : '') +
    '<div class="agenda">' + t.days.map((d) => {
      const list = placesOfDay(d.id);
      const dt = d.date ? new Date(d.date + 'T12:00:00') : null;
      const notes = slotNotes(d, list);
      return `<div class="day${d.date === localISO() ? ' today' : ''}" data-day="${d.id}" style="--day:${dayColor(d.id)}">${d.date === localISO() ? '<span class="signet" aria-hidden="true"></span>' : ''}
        <div class="day-head"><span class="swatch" style="background:${dayColor(d.id)}"></span>
          ${dt ? `<div class="ag-date" aria-hidden="true"><b>${dt.getDate()}</b><span>${WEEKDAY[dt.getDay()]}<br>${MONTH[dt.getMonth()]}</span></div>` : ''}
          <div class="title">${esc(dayTitle(d))}<small>${d.date ? `<span class="ag-full">${esc(fmtDate(d.date))}, </span>` : ''}départ à ${esc(frHour(parseHHMM(d.start)))}</small></div>
          <button class="icon-btn" data-go="${d.id}" aria-label="Démarrer la journée : guidage jusqu'au premier lieu" title="Démarrer la journée">${icon('go')}</button>
          <button class="icon-btn" data-show="${d.id}" aria-label="Voir la journée sur la carte" title="Voir sur la carte">${icon('map')}</button>
          <button class="icon-btn" data-optim="${d.id}" aria-label="Ordre le plus court" title="Ordre le plus court">${icon('route')}</button>
          <button class="icon-btn" data-editday="${d.id}" aria-label="Modifier le jour" title="Modifier le jour">${icon('pencil')}</button>
        </div>
        <div class="day-weather" data-wx="${d.id}"></div>
        <div class="day-body">${notes[0] || ''}${list.length ? list.map((p, i) => (i ? `<div class="leg" data-leg="${d.id}:${i - 1}">⏳ calcul…</div>` : '') +
          placeRow(p, `<span class="arr" data-arr="${p.id}"></span><div class="order-btns">
            <button class="icon-btn" data-up="${p.id}" aria-label="Monter" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
            <button class="icon-btn" data-down="${p.id}" aria-label="Descendre" ${i === list.length - 1 ? 'disabled' : ''}>${icon('down')}</button></div>`, false) + (notes[i + 1] || '')).join('')
          : (d.slots?.length ? '' : '<div class="muted" style="padding:var(--space-3) 0">Rien de prévu ce jour-là. Choisissez un lieu dans « À placer » plus bas.</div>')}
          ${list.length ? `<button class="add-link add-step" data-addstep="${d.id}">+ ajouter une étape</button>` : ''}
          <div class="day-total" data-total="${d.id}"></div>
        </div></div>`;
    }).join('') + '</div>' + tripWalkHtml(t) +
    `<div class="row wrap add-row"><button class="add-link" id="addDayBtn">+ ajouter un jour</button>
      <button class="add-link" id="pasteBtn" title="Une liste écrite ailleurs (notes, message…) : les jours, les heures et les lieux sont lus tout seuls">+ coller un programme</button>
      <button class="add-link" id="icsBtn" title="Chaque visite, train et vol à venir arrive dans l'agenda du téléphone, avec une alarme avant">+ mettre dans l'agenda du téléphone</button></div>
    <h3>À placer${unplanned.length ? ' (' + unplanned.length + ')' : ''}</h3>` +
    (unplanned.length ? unplanned.map((p) => `<div class="place" data-pid="${p.id}">
        <div class="dot none"></div>
        <div class="info" data-focus="${p.id}"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.city || p.country)}</div></div>
        <select class="assign" data-assign="${p.id}" aria-label="Choisir le jour"><option value="">placer au…</option>${trip().days.map((d) => `<option value="${d.id}">${esc(dayTitle(d))}</option>`).join('')}<option value="__new">nouveau jour</option></select>
      </div>`).join('') : '<div class="muted">Tous les lieux ont leur jour.</div>');
  bindRows(el);
  bindDayCard(el);
  const ag = $('.agenda', el);
  if (ag) {
    // le signet : pendant le voyage, l'agenda s'ouvre sur la page d'aujourd'hui (une fois par jour et par voyage,
    // ensuite on garde la page que Magenta feuillette)
    const todayAt = t.days.findIndex((d) => d.date === localISO());
    if (agendaFor !== t.id + localISO()) { agendaFor = t.id + localISO(); if (todayAt >= 0) agendaAt = todayAt; }
    agendaAt = Math.min(agendaAt, Math.max(0, t.days.length - 1));
    requestAnimationFrame(() => { ag.scrollLeft = agendaAt * agendaStep(ag); agendaSync(ag, el); });
    ag.addEventListener('scroll', () => agendaSync(ag, el), { passive: true });
    $$('[data-agday]', el).forEach((b) => b.addEventListener('click', () => agendaGo(el, +b.dataset.agday)));
  }
  $('#addDayBtn').addEventListener('click', () => { agendaAt = trip().days.length; editDay(addDay()); });
  $('#pasteBtn').addEventListener('click', () => window.mvImport?.open());
  $('#icsBtn').addEventListener('click', exportICS);
  $$('[data-slot]', el).forEach((b) => b.addEventListener('click', () => { const [di, si] = b.dataset.slot.split(':'); const d = dayById(di); editSlot(d, (d.slots || []).find((x) => x.id === si)); }));
  $$('[data-editday]', el).forEach((b) => b.addEventListener('click', () => editDay(dayById(b.dataset.editday))));
  $$('[data-optim]', el).forEach((b) => b.addEventListener('click', () => optimizeDay(b.dataset.optim)));
  $$('[data-addstep]', el).forEach((b) => b.addEventListener('click', () => addStep(b.dataset.addstep)));
  $$('[data-go]', el).forEach((b) => b.addEventListener('click', () => window.mvNav?.startDay(b.dataset.go)));
  $$('[data-up]', el).forEach((b) => b.addEventListener('click', () => moveInDay(placeById(b.dataset.up), -1)));
  $$('[data-down]', el).forEach((b) => b.addEventListener('click', () => moveInDay(placeById(b.dataset.down), 1)));
  $$('[data-assign]', el).forEach((s) => s.addEventListener('change', () => {
    let v = s.value; if (!v) return; if (v === '__new') v = addDay().id;
    movePlaceToDay(placeById(s.dataset.assign), v);
  }));
  $$('[data-show]', el).forEach((b) => b.addEventListener('click', async () => {
    const d = dayById(b.dataset.show); const list = placesOfDay(d.id);
    if (!list.length) return toast('Ce jour n\'a pas encore de lieux');
    if (list.length === 1) return focusPlace(list[0]);
    setSheet('min'); toast('Calcul de l\'itinéraire…', 1500);
    const r = await legsFor(list, state.mode, true);
    drawRoute(list, r.geom, dayColor(d.id), !r.geom, d.id);
  }));
  window.MVInfo?.fillWeather(el);
  window.MVInfo?.fillOfflineNote($('#offlineNote', el));
  // calcul des trajets jour par jour
  t.days.forEach(async (d) => {
    const list = placesOfDay(d.id); const totalEl = $(`[data-total="${d.id}"]`, el);
    const visit = list.reduce((s, p) => s + (p.duration || 0) * 60, 0);
    const setArrivals = (legs) => {
      const r = arrivalsOf(d, list, legs); const arrivals = {};
      list.forEach((p, i) => {
        const tmin = r.arrivals[i]; arrivals[p.id] = tmin;
        const a = $(`[data-arr="${p.id}"]`, el); if (!a) return;
        a.textContent = frHour(tmin);
        // en retard sur l'heure prévue du programme : l'heure est soulignée en brique
        const late = p.at && tmin - parseHHMM(p.at) > 10;
        a.classList.toggle('late', !!late);
        a.title = late ? 'Prévu à ' + frHour(parseHHMM(p.at)) + ', mais le trajet fait arriver plus tard' : p.at ? 'Heure prévue' : '';
      });
      // chaque note se range à son heure parmi les heures calculées (pas seulement les heures prévues)
      const body = $(`[data-day="${d.id}"] .day-body`, el);
      if (body) slotsOf(d).forEach((x) => {
        const sb = $(`[data-slot="${d.id}:${x.id}"]`, body); if (!sb || !x.at) return;
        const i = r.arrivals.findIndex((tm) => tm > parseHHMM(x.at));
        body.insertBefore(sb, i < 0 ? $('[data-total]', body) : $(`[data-pid="${list[i].id}"]`, body));
      });
      window.MVInfo?.checkDay(el, d, list, arrivals);  // fermetures et horaires d'ouverture
      return r.end;
    };
    if (list.length < 2) {
      const end = setArrivals([]);
      if (totalEl) totalEl.innerHTML = (list.length ? `<b>${fmtDur(visit)}</b> de visite. Fin vers <b>${frHour(end)}</b>.` : '') + stepsHtml(d, 0);
      return;
    }
    const r = await legsFor(list, state.mode, false);
    if (token !== planToken) return;
    let travel = 0, dist = 0, approx = false, walk = 0;
    r.legs.forEach((l, i) => {
      travel += l.dur; dist += l.dist || 0; approx ||= !!l.approx; if (l.how === 'à pied') walk += l.dist || 0;
      const legEl = $(`[data-leg="${d.id}:${i}"]`, el);
      if (legEl) {
        legEl.innerHTML = legTicket(l, list[i], list[i + 1]) || `<span>${l.approx ? 'environ ' : ''}<b>${fmtDur(l.dur)}</b> ${howPick(list[i], list[i + 1], l, esc(l.how || MODES[state.mode].how))}, ${fmtDist(l.dist)}${legNote(l)}</span>`;
        legEl.insertAdjacentHTML('beforeend', `<button class="leg-edit" aria-label="Changer ce trajet (moyen, durée, billet)">${icon('pencil')}</button>`);
        legEl.querySelector('.leg-edit').addEventListener('click', () => editLeg(list[i], list[i + 1], l));
        bindTicket(legEl); bindHowPick(legEl);
      }
    });
    const end = setArrivals(r.legs);
    if (totalEl) totalEl.innerHTML = `${approx ? 'Environ ' : ''}<b>${fmtDur(travel)}</b> de trajet et <b>${fmtDur(visit)}</b> de visites. Fin de journée vers <b>${frHour(end)}</b>.` +
      stepsHtml(d, walk);
  });
}

/* ---- marche du jour : km et pas du téléphone (app Android), chacun les siens.
   Local : localStorage mvSteps {date: [pas, mètres]}. Partagé : trip.steps[prénom] = {date: [pas, mètres]}, synchronisé avec le voyage. */
const kmTxt = (m) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' km';
const walked = (v) => { const [n, m] = Array.isArray(v) ? v : [+v, 0]; return `<b>${kmTxt(m || n * 0.72)}</b> (${n.toLocaleString('fr-FR')} pas)`; };
function myWalk() {
  let a = {}; try { a = JSON.parse(localStorage.mvSteps || '{}'); } catch (e) {}
  for (const k in a) if (!Array.isArray(a[k])) a[k] = [+a[k], 0];   // pas seuls, d'avant les km
  return { ...a, ...trip()?.walkHand?.[localStorage['mv.me'] || ''] };   // corrigé à la main : passe avant le téléphone
}
/** [[prénom, [pas, mètres]], …] : mes chiffres du téléphone d'abord, puis ceux des autres reçus par la synchro */
function walkersOf(t, pick) {
  const me = localStorage['mv.me'] || '', mine = pick(myWalk());
  return [...(mine ? [[me, mine]] : []), ...Object.entries({ ...t.steps, ...t.walkHand }).filter(([n]) => n !== me).map(([n]) => [n, pick({ ...t.steps?.[n], ...t.walkHand?.[n] })]).filter(([, v]) => v)];
}
// shortcut: sans l'app Android (ou pour un jour pas encore vécu), on compte ~1 400 pas par km marché entre les visites, sans la marche dans les musées ni vers les gares
function stepsHtml(d, walk) {
  const mine = d.date && myWalk()[d.date];   // sous la journée : seulement le propriétaire du téléphone ; tout le monde est en bas du planning
  const hand = d.date && trip()?.walkHand?.[localStorage['mv.me'] || '']?.[d.date];
  const txt = mine ? `${walked(mine)} parcourus ce jour-là, ${hand ? 'noté à la main' : 'd\'après le téléphone'}.`
    : walk ? `Environ <b>${kmTxt(walk)}</b> à pied entre les visites (${(Math.round(walk * 1.4 / 100) * 100).toLocaleString('fr-FR')} pas).` : '';
  const past = d.date && d.date <= localISO();
  const upd = (past && localStorage.mvAndroid === '1' ? ' <a class="text-link" href="intent://pas#Intent;scheme=maggiemonde;package=fr.maggiemonde.app;end">Mettre à jour</a>' : '') +
    (past ? ` <button class="text-link walk-fix" data-date="${d.date}">${mine ? 'Corriger' : 'Noter mes km'}</button>` : '');   // jour mal compté (téléphone oublié…)
  return txt || upd ? `<span class="day-steps">${txt}${upd}</span>` : '';
}
/** En bas du planning, les km de tout le monde : le total de chacun, puis jour par jour. */
function tripWalkHtml(t) {
  const days = t.days.filter((d) => d.date);
  const sum = (a) => days.reduce((s, d) => { const v = a[d.date]; if (!v) return s; const [n, m] = Array.isArray(v) ? v : [+v, 0]; return [s[0] + n, s[1] + (m || n * 0.72)]; }, [0, 0]);
  const rows = walkersOf(t, sum).filter(([, s]) => s[0]); if (!rows.length) return '';
  const name = (n) => esc(n || 'moi');
  return `<details class="trip-walk"><summary>À pied, tout le monde : ${rows.map(([n, s]) => name(n) + ' ' + walked(s)).join(', ')}</summary>
    ${days.map((d) => { const w = walkersOf(t, (a) => a[d.date]); return w.length ? `<p>${esc(fmtDate(d.date))} : ${w.map(([n, v]) => name(n) + ' ' + walked(v)).join(', ')}</p>` : ''; }).join('')}</details>`;
}
/** Corriger à la main les km et les pas d'un jour : gardé dans le voyage (synchronisé), passe avant le téléphone. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('.walk-fix'); if (!b) return;
  const date = b.dataset.date, t = trip(), me = localStorage['mv.me'] || '', v = myWalk()[date], hand = t.walkHand?.[me]?.[date];
  openModal(`<h2>À pied le ${esc(fmtDate(date))}</h2><p class="muted">Si le téléphone n'a pas compté ce jour-là. Un seul des deux suffit.</p>
    <label>Kilomètres<input name="km" type="number" inputmode="decimal" min="0" max="200" step="0.1" value="${v?.[1] ? Math.round(v[1] / 100) / 10 : ''}"></label>
    <label>Pas<input name="pas" type="number" inputmode="numeric" min="0" max="200000" step="1" value="${v?.[0] || ''}"></label>
    <div class="modal-actions">${hand ? '<button class="btn light" value="del" formnovalidate>Reprendre le téléphone</button>' : '<button class="btn light" value="cancel" formnovalidate>Annuler</button>'}<button class="btn" value="ok">Enregistrer</button></div>`,
  (val, fd) => {
    if (val !== 'ok' && val !== 'del') return;
    const mine = { ...t.walkHand?.[me] };
    if (val === 'del') delete mine[date];
    else {
      const km = parseFloat(String(fd.km).replace(',', '.')) || 0, n = parseInt(fd.pas, 10) || 0;
      if (!km && !n) return;
      mine[date] = [n || Math.round(km * 1400), km ? Math.round(km * 1000) : Math.round(n * 0.72)];
    }
    (t.walkHand ||= {})[me] = mine; save(); shareSteps(); renderAll();
  });
});
/** recopie mes chiffres dans le voyage ouvert, pour que les autres téléphones les voient */
function shareSteps() {
  const me = localStorage['mv.me'], t = trip(); if (!me || !t) return;
  const all = myWalk(), mine = { ...(t.steps?.[me] || {}) }; let changed = false;
  t.days.forEach((d) => { const v = all[d.date]; if (v && JSON.stringify(mine[d.date]) !== JSON.stringify(v)) { mine[d.date] = v; changed = true; } });
  if (changed) { (t.steps ||= {})[me] = mine; save(); }
}

/* ---- le billet : chaque trajet en train (ou en avion) du planning a son billet, qu'on composte une fois fait ----
   trip.punched[« idA>idB »] = date du compostage (synchronisé avec le voyage). */
const punchKey = (a, b) => a.id + '>' + b.id;
let justPunched = null;
/* « à pied ▾ » / « TRAIN ▾ » : sur chaque trajet, on choisit son moyen de transport, d'un lieu à l'autre */
const HOW_MODE = { 'à pied': 'foot', 'en train': 'train', 'en avion': 'plane', 'en voiture': 'car', 'à vélo': 'bike' };
function howPick(a, b, l, text, cls = 'how-pick') {
  const curMode = HOW_MODE[l.how] || legModeOf(a, b);
  const opts = ['foot', 'train', 'plane', 'car', 'bike'].map((k) => `<option value="${k}" ${k === curMode ? 'selected' : ''}>${esc(MODES[k].label)}</option>`).join('');
  return `<label class="${cls}">${text}${icon('down')}<select data-legmode="${esc(legKey(a, b))}" aria-label="Moyen de transport de ${esc(a.name)} à ${esc(b.name)}">${opts}</select></label>`;
}
function bindHowPick(root) {
  $$('[data-legmode]', root).forEach((s) => {
    s.addEventListener('click', (e) => e.stopPropagation());
    s.addEventListener('change', () => {
      const t = trip(); const k = s.dataset.legmode; const v = s.value;
      t.legModes ||= {};
      if (v === state.mode) delete t.legModes[k]; else t.legModes[k] = v;
      save(); renderAll();
      toast(v === 'plane' ? 'En avion : touchez le crayon pour recopier le vol et le siège' : 'Ce trajet se fera ' + MODES[v].how, 2600);
    });
  });
}
function legTicket(l, a, b) {
  const how = l.how || MODES[state.mode].how;
  const kind = how === 'en train' ? 'train' : how === 'en avion' ? 'avion' : null;
  if (!kind) return '';
  const k = punchKey(a, b); const at = trip().punched?.[k];
  // ce qu'on a recopié du vrai billet (trip.flights, pour le train comme pour l'avion), imprimé à la machine
  const f = trip().flights?.[k] || {};
  const fields = (kind === 'avion'
    ? [['vol', f.no], ['décolle', f.dep], ['atterrit', f.arr], ['porte', f.gate], ['siège', f.seat], ['résa', f.ref]]
    : [['train', f.no], ['départ', f.dep], ['voie', f.gate], ['voiture', f.car], ['place', f.seat], ['résa', f.ref]]).filter(([, v]) => v);
  const word = kind === 'avion' ? ['embarqué', 'embarquer'] : ['composté', 'composter'];
  const shift = tzShift(a, b, a.dayId && dayById(a.dayId)?.date);
  // les deux heures du billet (chacune en heure locale) : la vraie durée du vol
  const fly = kind === 'avion' && f.dep && f.arr ? (parseHHMM(f.arr) - parseHHMM(f.dep) - shift + 1440) % 1440 : null;
  const stub = at
    ? `<span class="tk-hole"></span><span class="tk-done">${word[0]}<small>${esc(fmtDate(at))}</small></span>`
    : `<span class="tk-todo">${word[1]}</span>`;
  return `<div class="ticket tk-${kind}${at ? ' punched' : ''}${justPunched === k ? ' fresh' : ''}"><div class="ticket-paper">
    <div class="tk-main">${howPick(a, b, l, kind, 'tk-kind how-pick')}
      <span class="tk-route">${esc(a.name)} <span aria-hidden="true">→</span> ${esc(b.name)}</span>
      ${fields.length ? `<span class="tk-fields">${fields.map(([n, v]) => `<span><small>${n}</small>${esc(v)}</span>`).join('')}</span>` : ''}
      ${f.note ? `<span class="tk-note can-copy">${esc(f.note)}</span>` : ''}
      <span class="tk-info">${fly != null ? `vol de <b>${fmtDur(fly * 60)}</b>, ${fmtDist(l.dist)}` : `${l.approx ? 'environ ' : ''}<b>${fmtDur(l.dur)}</b>, ${fmtDist(l.dist)}${legNote(l)}`}</span>
      ${shift ? `<span class="tk-shift">Décalage <b>${fmtShift(shift)}</b> : ${shift > 0 ? 'avancez' : 'reculez'} votre montre</span>` : ''}</div>
    <button type="button" class="tk-stub" data-punch="${esc(k)}" aria-pressed="${!!at}" aria-label="${at ? 'Billet ' + word[0] + '. Toucher pour annuler' : kind === 'avion' ? 'Marquer le vol comme fait' : 'Composter le billet une fois le trajet fait'}">${stub}</button>
  </div></div>`;
}
function bindTicket(root) {
  $$('[data-punch]', root).forEach((b) => b.addEventListener('click', () => {
    const t = trip(); const k = b.dataset.punch; t.punched ||= {};
    if (t.punched[k]) { t.punched[k] = null; justPunched = null; toast('Billet remis comme neuf'); }
    else { t.punched[k] = localISO(); justPunched = k; navigator.vibrate?.(18); }
    save(); renderTab();
    setTimeout(() => { if (justPunched === k) justPunched = null; }, 900);
  }));
}

function legNote(l) {
  if (l.manual) return ', durée corrigée';
  if (l.approx) return ', estimé';
  if (l.via != null) return l.transfers ? ', ' + l.transfers + (l.transfers > 1 ? ' changements' : ' changement') : ', direct';
  return '';
}
/* ---- passer par un lieu du voyage : un lieu d'un autre jour, pas encore placé, ou le logement ---- */
const nearStay = (p) => (trip().stays || []).some((s) => s.lat != null && haversine(p, s) < 40);
function viaOptions(dayId, skip) {
  const t = trip();
  return [...t.places.filter((p) => !skip.includes(p)).map((p) => `<option value="${p.id}">${esc(p.name)}${p.dayId === dayId ? '' : p.dayId ? ', ' + esc(dayTitle(dayById(p.dayId))) : ', pas encore placé'}</option>`),
    ...(t.stays || []).filter((s) => s.lat != null).map((s) => `<option value="s:${s.id}">${esc(s.name)}, logement</option>`)].join('');
}
// le glisse à la position i du jour ; le logement (ou un lieu planté à son adresse) est recopié : on y repasse chaque jour
function insertVia(dayId, i, val) {
  const t = trip(); const s = (t.stays || []).find((x) => 's:' + x.id === val); let x = placeById(val);
  if (s || (x && x.dayId && x.dayId !== dayId && nearStay(x))) {
    const o = s || x; x = { id: uid(), name: o.name, address: o.address, lat: o.lat, lon: o.lon, country: o.country, cc: o.cc, city: o.city, duration: 30, note: '', done: false };
    t.places.push(x); plantedAt[x.id] = Date.now();
  }
  const old = x.dayId; x.dayId = dayId; delete x.at;
  const list = placesOfDay(dayId).filter((p) => p !== x); list.splice(i, 0, x);
  list.forEach((p, k) => (p.order = k)); if (old && old !== dayId) renumber(old); forgetTimes(dayId);
  return x;
}
function addStep(dayId) {
  const list = placesOfDay(dayId);
  openModal(`<h2>Une étape de plus</h2>
    <p class="muted" style="margin:0">Après ${esc(list[list.length - 1].name)}, en fin de journée.</p>
    <label>Aller à<select name="via" required><option value="">Choisir un lieu du voyage…</option>${viaOptions(dayId, list)}</select></label>
    <div class="modal-actions"><span class="grow"></span><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Ajouter</button></div>`,
  (v, fd) => { const x = insertVia(dayId, list.length, fd.via); save(); renderAll(); toast(x.name + ' ajouté en fin de journée', 2600); });
}
function editLeg(a, b, l) {
  const t = trip(); t.legOverrides ||= {};
  const lk = legKey(a, b); const effMode = legModeOf(a, b);
  const chosen = t.legModes?.[lk] === effMode ? effMode : '';  // un choix écarté (ex. 49 km à pied) n'est plus proposé
  const cur = t.legOverrides[overrideKey(effMode, a, b)];
  const f = t.flights?.[lk] || {};
  // quel billet pour ce moyen : 'avion', 'train' ou aucun
  const ticketOf = (m) => {
    const d = haversine(a, b);
    if (m === 'plane' || (MODES[m].auto && d >= AUTO_PLANE_M)) return 'avion';
    if (m === 'train' || (MODES[m].auto && d >= AUTO_WALK_M)) return 'train';
    return null;
  };
  const kind0 = ticketOf(effMode); const plane = kind0 === 'avion';
  const TL = { avion: { legend: 'Recopié du billet d\'avion', no: ['Vol', 'BA 2763'], dep: 'Décolle à', gate: ['Porte', 'plus tard'], seat: ['Siège', '14A'] },
    train: { legend: 'Recopié du billet de train', no: ['Train', 'Eurostar 9014'], dep: 'Départ à', gate: ['Voie', 'plus tard'], seat: ['Place', '61'] } };
  const gmMode = effMode === 'foot' ? 'walking' : effMode === 'bike' ? 'bicycling' : effMode === 'car' ? 'driving' : 'transit';
  const gm = `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lon}&destination=${b.lat},${b.lon}&travelmode=${gmMode}`;
  const opts = `<option value="">${esc(MODES[state.mode].label)}, comme les autres trajets</option>` +
    Object.entries(MODES).filter(([k, m]) => k !== state.mode && !m.auto).map(([k, m]) => `<option value="${k}" ${chosen === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  // un lieu d'un autre jour, pas encore placé ou le logement, à glisser entre les deux (seulement dans un jour du planning)
  const vias = a.dayId && a.dayId === b.dayId && b.order === a.order + 1 && viaOptions(a.dayId, [a, b]);
  const form = openModal(`<h2>Ce trajet</h2>
    <p class="muted" style="margin:0">${esc(a.name)} → ${esc(b.name)}<br>Calculé : ${l.approx && !l.manual ? 'environ ' : ''}${fmtDur(l.dur)} ${l.how || MODES[state.mode].how}</p>
    <label>Comment<select name="how">${opts}</select></label>
    ${vias ? `<label>Passer par un lieu du voyage<select name="via"><option value="">Non, aller directement</option>${vias}</select></label>` : ''}
    <fieldset class="flight" ${kind0 ? '' : 'hidden'}><legend data-t="legend">${TL[kind0 || 'train'].legend}</legend>
      <label><span data-t="no">${TL[kind0 || 'train'].no[0]}</span><input type="text" name="no" value="${esc(f.no || '')}" placeholder="${TL[kind0 || 'train'].no[1]}" autocomplete="off" autocapitalize="characters"></label>
      <label><span data-t="dep">${TL[kind0 || 'train'].dep}</span><input type="time" name="dep" value="${esc(f.dep || '')}"></label>
      <label class="only-plane" ${kind0 === 'avion' ? '' : 'hidden'}>Atterrit à (heure de là-bas)<input type="time" name="arr" value="${esc(f.arr || '')}"></label>
      <label class="only-plane" ${kind0 === 'avion' ? '' : 'hidden'}>Aéroport d'arrivée<input type="text" name="to" value="${esc(f.to || '')}" placeholder="Londres Gatwick" autocomplete="off"></label>
      <label><span data-t="gate">${TL[kind0 || 'train'].gate[0]}</span><input type="text" name="gate" value="${esc(f.gate || '')}" placeholder="plus tard" autocomplete="off"></label>
      <label class="only-train" ${kind0 === 'avion' ? 'hidden' : ''}>Voiture<input type="text" name="car" value="${esc(f.car || '')}" placeholder="12" autocomplete="off"></label>
      <label><span data-t="seat">${TL[kind0 || 'train'].seat[0]}</span><input type="text" name="seat" value="${esc(f.seat || '')}" placeholder="${TL[kind0 || 'train'].seat[1]}" autocomplete="off" autocapitalize="characters"></label>
      <label>Réservation<input type="text" name="ref" value="${esc(f.ref || '')}" placeholder="ABC123" autocomplete="off" autocapitalize="characters"></label>
      <label class="wide">Note<input type="text" name="note" value="${esc(f.note || '')}" placeholder="ex. quai fermé 30 min avant, passeport à montrer" autocomplete="off"></label>
    </fieldset>
    <label>Durée en minutes, porte à porte (ex. horaire du billet)<input type="number" name="min" min="0" step="1" value="${cur ?? ''}" placeholder="${Math.round(l.dur / 60)}"></label>
    <p class="muted" style="margin:0" data-check>${plane ? 'L\'estimation compte 2 h d\'aéroport en plus du vol. Pour l\'heure exacte : le billet ou l\'appli de la compagnie.' : `Pour vérifier : <a href="${gm}" target="_blank" rel="noopener">Google Maps</a> (hors Chine) ou l'appli de la compagnie.`}</p>
    <div class="modal-actions">${cur != null ? '<button class="btn danger" value="reset" formnovalidate>Revenir au calcul</button>' : ''}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button></div>`,
  (v, fd) => {
    if (fd.how) (t.legModes ||= {})[lk] = fd.how; else if (t.legModes) delete t.legModes[lk];
    const key = overrideKey(legModeOf(a, b), a, b);
    if (v === 'reset') delete t.legOverrides[key];
    else if (fd.min !== '') t.legOverrides[key] = Math.max(0, parseInt(fd.min, 10) || 0);
    else if (fd.how !== chosen) delete t.legOverrides[key];
    const kind = ticketOf(legModeOf(a, b));
    if (kind) {
      const up = (x) => (x || '').trim().toUpperCase();
      const nf = { no: up(fd.no), dep: fd.dep || '', gate: (fd.gate || '').trim(), seat: up(fd.seat), ref: up(fd.ref), note: (fd.note || '').trim() };
      if (kind === 'train') nf.car = (fd.car || '').trim();
      else { nf.arr = fd.arr || ''; nf.to = (fd.to || '').trim(); }
      for (const x of Object.keys(nf)) if (!nf[x]) delete nf[x];
      t.flights ||= {};
      if (Object.keys(nf).length) t.flights[lk] = nf; else delete t.flights[lk];
    }
    if (kind !== 'train') syncArrivalSlot(a, b, kind && t.flights[lk]);
    if (fd.via) { const x = insertVia(a.dayId, placesOfDay(a.dayId).indexOf(a) + 1, fd.via); toast(x.name + ' ajouté entre ' + a.name + ' et ' + b.name, 2600); }
    save(); renderAll();
  });
  // un billet (train, avion) : ses cases apparaissent, avec les bons mots
  const sel = $('select[name="how"]', form);
  sel.addEventListener('change', () => {
    const m = sel.value || state.mode;
    const kind = ticketOf(m);
    $('.flight', form).hidden = !kind;
    $('[data-check]', form).hidden = kind === 'avion';
    if (!kind) return;
    const tl = TL[kind];
    $('[data-t="legend"]', form).textContent = tl.legend;
    for (const n of ['no', 'gate', 'seat']) { $(`[data-t="${n}"]`, form).textContent = tl[n][0]; if (n !== 'gate') $(`[name="${n}"]`, form).placeholder = tl[n][1]; }
    $('[data-t="dep"]', form).textContent = tl.dep;
    $('.only-train', form).hidden = kind !== 'train';
    $$('.only-plane', form).forEach((x) => { x.hidden = kind !== 'avion'; });
  });
}

let selectedFrom = null, steps = [null, null], timesToken = 0;
function placeSelect(name, selected) {
  return `<select name="${name}" class="grow"><option value="">Choisir un lieu…</option>${trip().places.map((p) =>
    `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
}
function renderTimes() {
  const el = $('#tab-times'); const t = trip(); const token = ++timesToken;
  if (t.places.length < 2) { el.innerHTML = '<div class="empty-state">Ajoutez au moins 2 lieux pour comparer les temps de trajet.</div>'; return; }
  el.innerHTML = modeChips(renderTimes) + `
    <h3>Itinéraire en plusieurs étapes</h3>
    <div id="steps">${steps.map((id, i) => `<div class="step-row" data-i="${i}">
        <span class="step-n">${i === 0 ? 'départ' : i === steps.length - 1 ? 'arrivée' : 'étape ' + i}</span>
        ${placeSelect('step' + i, id)}
        <span class="order-btns">
          <button class="icon-btn" data-sup="${i}" aria-label="Monter" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
          <button class="icon-btn" data-sdown="${i}" aria-label="Descendre" ${i === steps.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
          <button class="icon-btn" data-sdel="${i}" aria-label="Retirer cette étape" ${steps.length <= 2 ? 'disabled' : ''}>${icon('trash')}</button>
        </span>
        <div class="leg step-leg" data-sleg="${i}"></div>
      </div>`).join('')}</div>
    <div class="row wrap" style="gap:var(--space-2) var(--space-8)">
      <button class="add-link" id="addStep">+ ajouter une étape</button>
      <button class="text-link" id="optSteps">Ordre le plus court</button>
    </div>
    <div id="abResult"></div>
    <h3>Depuis un lieu vers tous les autres</h3>
    <div class="row">${placeSelect('from', selectedFrom)}</div>
    <div id="fromList" class="from-list"></div>
    <p class="muted note">« Pied + train » marche sous 1,5 km, prend le train au-delà, et l'avion à plus de 1 000 km. Les horaires de train viennent de Transitous quand ils existent. Sinon (en Chine par exemple), la durée est estimée d'après la distance. L'avion compte 2 h d'aéroport en plus du vol. Le crayon d'un trajet permet d'en changer le moyen (l'avion pour un seul trajet, par exemple) et de mettre la durée exacte du billet.</p>`;
  const sf = $('select[name="from"]', el);
  // on oublie les étapes qui n'existent plus (lieu supprimé, autre voyage)
  steps = steps.map((id) => (id && placeById(id) ? id : null));
  const doSteps = async () => {
    const box = $('#abResult', el);
    $$('[data-sleg]', el).forEach((x) => (x.innerHTML = ''));
    const pts = steps.map(placeById);
    const filled = pts.map((x, i) => ({ x, i })).filter((o) => o.x);
    if (filled.length < 2) { box.innerHTML = '<div class="muted">Choisissez au moins un départ et une arrivée.</div>'; return; }
    box.innerHTML = '<div class="muted">Calcul…</div>';
    const list = filled.map((o) => o.x);
    const r = await legsFor(list, state.mode, true);
    if (token !== timesToken) return;
    let total = 0, dist = 0, approx = false;
    r.legs.forEach((l, k) => {
      total += l.dur; dist += l.dist || 0; approx ||= !!l.approx;
      const legEl = $(`[data-sleg="${filled[k].i}"]`, el);
      if (legEl) {
        legEl.innerHTML = `<span>${l.approx ? 'environ ' : ''}<b>${fmtDur(l.dur)}</b> ${howPick(list[k], list[k + 1], l, esc(l.how || MODES[state.mode].how))} jusqu'à ${esc(list[k + 1].name)}, ${fmtDist(l.dist)}${legNote(l)}</span><button class="leg-edit" aria-label="Changer ce trajet (moyen, durée, billet)">${icon('pencil')}</button>`;
        legEl.querySelector('button').addEventListener('click', () => editLeg(list[k], list[k + 1], l)); bindHowPick(legEl);
      }
    });
    const stay = list.slice(1, -1).reduce((a, x) => a + (x.duration || 0) * 60, 0);
    box.innerHTML = `<div class="result-card"><div class="big">${approx ? 'environ ' : ''}${fmtDur(total)}</div>
      <div>de trajet pour ${list.length - 1} trajet${list.length > 2 ? 's' : ''}, ${fmtDist(dist)}</div>
      ${stay ? `<div class="muted">Avec les visites prévues aux étapes : ${fmtDur(total + stay)}</div>` : ''}
      <div class="popup-actions"><button class="text-link" id="stepsToDay">Faire un jour de ce trajet</button></div></div>`;
    $('#stepsToDay', box).addEventListener('click', () => {
      const d = addDay();
      list.forEach((x, k) => { const old = x.dayId; x.dayId = d.id; x.order = k; if (old && old !== d.id) renumber(old); });
      save(); renderAll(); toast('Étapes placées dans le ' + dayTitle(d));
    });
    drawRoute(list, r.geom, tok('route-free'), !r.geom);
  };
  steps.forEach((_, i) => $(`select[name="step${i}"]`, el).addEventListener('change', (e) => { steps[i] = e.target.value || null; doSteps(); }));
  const move = (i, j) => { [steps[i], steps[j]] = [steps[j], steps[i]]; renderTimes(); };
  $$('[data-sup]', el).forEach((b) => b.addEventListener('click', () => move(+b.dataset.sup, +b.dataset.sup - 1)));
  $$('[data-sdown]', el).forEach((b) => b.addEventListener('click', () => move(+b.dataset.sdown, +b.dataset.sdown + 1)));
  $$('[data-sdel]', el).forEach((b) => b.addEventListener('click', () => { steps.splice(+b.dataset.sdel, 1); renderTimes(); }));
  $('#addStep', el).addEventListener('click', () => { steps.push(null); renderTimes(); });
  $('#optSteps', el).addEventListener('click', () => {
    // le départ reste le même ; on enchaîne ensuite le lieu le plus proche à chaque fois
    const ids = steps.filter((id) => id && placeById(id));
    if (ids.length < 3) return toast('Il faut au moins 3 étapes pour changer l\'ordre');
    const res = [ids[0]]; const rest = ids.slice(1);
    while (rest.length) {
      const last = placeById(res[res.length - 1]);
      let bi = 0; rest.forEach((id, k) => { if (haversine(last, placeById(id)) < haversine(last, placeById(rest[bi]))) bi = k; });
      res.push(rest.splice(bi, 1)[0]);
    }
    steps = res; renderTimes(); toast('Étapes remises dans l\'ordre le plus court');
  });
  const doFrom = async () => {
    selectedFrom = sf.value || null; renderMarkers();
    const box = $('#fromList', el); const src = placeById(selectedFrom);
    if (!src) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="muted">⏳ Calcul…</div>';
    const others = t.places.filter((p) => p !== src);
    const res = await routeFromOne(src, others, state.mode);
    if (token !== timesToken) return;
    const rows = others.map((p, i) => ({ p, r: res[i] })).sort((x, y) => x.r.dur - y.r.dur);
    box.innerHTML = rows.map(({ p, r }) => placeRow(p, `<span class="time">${r.approx ? 'environ ' : ''}${fmtDur(r.dur)}<br><small class="muted">${fmtDist(r.dist)}</small></span>`)).join('');
    bindRows(box);
  };
  sf.addEventListener('change', doFrom);
  el.insertAdjacentHTML('beforeend', '<div id="trainInfo"></div>');
  window.MVInfo?.fillTrains($('#trainInfo', el));
  doSteps();
  if (selectedFrom) doFrom();
}

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e;
  if (currentTab === 'more') renderMore();
  if (!localStorage.getItem('mv.installHint')) $('#installHint').hidden = false;
});
window.addEventListener('appinstalled', () => { deferredInstall = null; $('#installHint').hidden = true; toast('Application installée'); });
// consignes d'installation selon le navigateur, quand il ne propose pas lui-même le bouton
function installHelp() {
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) {
    const where = /EdgiOS|CriOS|FxiOS/.test(ua) ? 'le bouton <b>Partager</b> (le carré avec une flèche)' : 'le bouton <b>Partager</b> en bas de Safari';
    return `Touchez ${where}, puis <b>Sur l'écran d'accueil</b>, puis <b>Ajouter</b>.`;
  }
  if (/EdgA/.test(ua)) return `Dans Edge, touchez le menu <b>⋯</b> en bas de l'écran, faites glisser la liste vers la gauche si besoin, puis touchez <b>Ajouter au téléphone</b> (ou <b>Ajouter à l'écran d'accueil</b>).<br><br>Si ce choix n'apparaît pas, ouvrez ce lien dans Chrome : menu <b>⋮</b>, puis <b>Ajouter à l'écran d'accueil</b>, puis <b>Installer</b>.`;
  if (/SamsungBrowser/.test(ua)) return `Dans Samsung Internet, touchez le menu <b>≡</b>, puis <b>Ajouter la page à</b>, puis <b>Écran d'accueil</b>.`;
  if (/Firefox/.test(ua) && /Android/.test(ua)) return `Dans Firefox, touchez le menu <b>⋮</b>, puis <b>Installer</b> (ou <b>Ajouter à l'écran d'accueil</b>).`;
  if (/Android/.test(ua)) return `Dans Chrome, touchez le menu <b>⋮</b>, puis <b>Ajouter à l'écran d'accueil</b>, puis <b>Installer</b>.`;
  return `Sur ordinateur, cliquez sur l'icône d'installation à droite de la barre d'adresse (un écran avec une flèche), ou dans le menu du navigateur : <b>Applications</b>, puis <b>Installer cette application</b>.`;
}
const isStandalone = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone || !!window.MaggieApp;
function renderMore() {
  const el = $('#tab-more');
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  el.innerHTML = '<div id="offlineBox"></div>' + (isStandalone() ? '' : `<div class="install-card"><b>Installer l'application</b><br>
      ${deferredInstall ? '<button class="btn small" id="installBtn" style="margin-top:var(--space-4)">Installer sur cet appareil</button>' : installHelp()}</div>`) + `
    <h3>Mes voyages</h3>
    <button class="btn ghost" id="tripsBtn">Gérer mes voyages (${state.trips.length})</button>
    ${syncSection()}
    <h3>Sauvegarde</h3>
    <p class="muted">${state.syncCode
      ? 'La synchro garde déjà une copie de vos voyages en ligne. Un fichier de sauvegarde reste utile pour en garder une version à vous.'
      : 'Sans synchro, les voyages restent <b>uniquement sur cet appareil</b>. Exportez de temps en temps une sauvegarde (fichier) pour ne rien perdre.'}</p>
    <div class="row wrap">
      <button class="btn" id="exportBtn">Exporter une sauvegarde</button>
      <button class="btn light" id="importBtn">Importer</button>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </div>
    <div id="moveBox"></div>
    <h3>À propos</h3>
    <p class="muted">Pour poser un point sans adresse, appuyez longuement sur la carte. Le bouton en forme de chemin, sur un jour, remet les visites dans l'ordre le plus court.<br><br>
    Gratuit, sans compte. Carte © contributeurs OpenStreetMap · recherche Nominatim · itinéraires OSRM (routing.openstreetmap.de) · horaires de train <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a> · horaires d'ouverture OpenStreetMap (Overpass) · météo <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.</p>`;
  $('#tripsBtn', el).addEventListener('click', openTrips);
  bindSync(el);
  window.MVInfo?.fillOffline($('#offlineBox', el));
  window.mvMove?.fill($('#moveBox', el));
  $('#installBtn', el)?.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; renderMore(); });
  $('#exportBtn', el).addEventListener('click', exportData);
  $('#importBtn', el).addEventListener('click', () => $('#importFile').click());
  $('#importFile', el).addEventListener('change', importData);
}
async function exportData() {
  const json = JSON.stringify({ app: 'magenta-voyage', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 1);
  const name = 'voyages-' + new Date().toISOString().slice(0, 10) + '.json';
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Sauvegarde Maggie Monde' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/* ---- l'agenda du téléphone : un fichier .ics avec chaque visite, note à heure fixe et trajet en train ou en avion à venir,
   chacun avec une alarme avant. Heures en UTC (Google Agenda convertit l'heure « flottante » depuis le fuseau du compte). ---- */
function icsStamp(p, iso, min) {
  const off = tzOffset(p, iso) ?? -new Date(iso + 'T12:00:00').getTimezoneOffset();   // lieu sans pays : l'heure du téléphone
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, min - off)).toISOString().replace(/[-:]|\.\d+/g, '');
}
const icsText = (s) => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
async function exportICS() {
  const t = trip(); const ev = []; const now = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const add = (uid, start, end, title, where, note, alarm) => ev.push(['BEGIN:VEVENT', 'UID:' + uid + '@maggiemonde.fr', 'DTSTAMP:' + now, 'DTSTART:' + start, 'DTEND:' + end,
    'SUMMARY:' + icsText(title), where && 'LOCATION:' + icsText(where), note && 'DESCRIPTION:' + icsText(note),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(title), 'TRIGGER:-PT' + alarm + 'M', 'END:VALARM', 'END:VEVENT'].filter(Boolean).join('\r\n'));
  const days = t.days.filter((d) => d.date >= localISO());
  if (!days.length) return toast('Aucun jour daté à venir dans ce voyage');
  toast('Préparation de l\'agenda…', 1500);
  for (const d of days) {
    const list = placesOfDay(d.id);
    const { legs } = await legsFor(list, state.mode);
    const r = arrivalsOf(d, list, legs);
    list.forEach((p, i) => {
      const t0 = r.arrivals[i];
      add(p.id, icsStamp(p, d.date, t0), icsStamp(p, d.date, t0 + (p.duration || 30)), p.name, p.address || p.city, '', 30);
      // un trajet a son rendez-vous s'il a un billet (le métro du mode Auto passe aussi « en train ») ou si c'est un vol
      const l = legs[i], b = list[i + 1]; const plane = l?.how === 'en avion'; const f = b && t.flights?.[punchKey(p, b)] || {};
      if (!b || !(plane || (l.how === 'en train' && (f.dep || f.no)))) return;
      const dep = f.dep ? parseHHMM(f.dep) : t0 + (p.duration || 0);
      const note = [[plane ? 'Vol' : 'Train', f.no], [plane ? 'Porte' : 'Voie', f.gate], ['Voiture', !plane && f.car], ['Place', f.seat], ['Résa', f.ref]]
        .filter(([, v]) => v).map(([k, v]) => k + ' ' + v).join(', ');
      // l'alarme laisse le temps d'aller à la gare, ou à l'aéroport et de passer la sécurité
      add(punchKey(p, b), icsStamp(p, d.date, dep), icsStamp(b, d.date, r.arrivals[i + 1]), (plane ? 'Vol ' : 'Train ') + p.name + ' → ' + b.name, p.name, note, plane ? 180 : 60);
    });
    slotsOf(d).filter((x) => x.at && !x.flight).forEach((x) => {
      const t0 = parseHHMM(x.at); const p = list.filter((_, i) => r.arrivals[i] <= t0).pop() || list[0];   // le fuseau du lieu où l'on est
      add(x.id, icsStamp(p, d.date, t0), icsStamp(p, d.date, x.end ? parseHHMM(x.end) : t0 + 30), x.text, '', x.note, 30);
    });
  }
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maggie Monde//FR', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n')
    .replace(/(.{74})(?=.)/gu, '$1\r\n ');   // lignes pliées (shortcut: compte en caractères, pas en octets ; les agendas l'acceptent)
  const name = (t.name || 'voyage').replace(/[^\p{L}\d]+/gu, '-') + '.ics';
  // iPhone : le fichier ouvert dans Safari propose « Tout ajouter » ; ailleurs, le fichier téléchargé s'ouvre avec l'agenda
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return window.open('data:text/calendar;charset=utf-8,' + encodeURIComponent(ics));
  if (window.MaggieApp) return MaggieApp.file(name, 'text/calendar', btoa(unescape(encodeURIComponent(ics))), true);   // app Android : ouvert dans l'agenda
  const a = document.createElement('a'); a.href = URL.createObjectURL(new File([ics], name, { type: 'text/calendar' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(ev.length + ' rendez-vous prêts : ouvrez le fichier pour les ajouter à l\'agenda', 5000);
}
async function importData(e) {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.trips)) throw new Error('format');
    const n = data.trips.length;
    if (!(await ask('Importer ' + n + ' voyage(s) ?', 'Ils seront ajoutés à vos voyages actuels. Un voyage déjà là est remplacé par celui du fichier.', 'Importer'))) return;
    for (const t of data.trips) {
      if (!t || !Array.isArray(t.places)) continue;
      t.days ||= [];
      const i = state.trips.findIndex((x) => x.id === t.id);
      if (i >= 0) state.trips[i] = t; else state.trips.push(t);
      delete state.deleted?.[t.id]; t.updatedAt = Date.now();   // sinon la synchro le croit encore supprimé
    }
    state.currentTripId = data.trips[0].id; save(); renderAll(); fitAll(); toast('Sauvegarde importée');
  } catch (err) { toast('Ce fichier n\'est pas une sauvegarde de l\'app'); }
}

/* ================= synchro entre appareils (Firebase Firestore, offre gratuite, via son API REST) ================= */
// Ces deux valeurs sont publiques par conception ; la sécurité vient du code de synchro, long et secret.
const FIREBASE = { apiKey: 'AIzaSyCTuGrvpq0haHW8YBFidI4kwggzJ_In6vI', projectId: 'magenta-voyage-20092' };
const syncReady = () => !!(FIREBASE.apiKey && FIREBASE.projectId);
const syncUrl = (code) => `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}/databases/(default)/documents/sync/${encodeURIComponent(code)}?key=${FIREBASE.apiKey}`;
/* Synchro continue, sans bouton :
   - chaque changement part 1,5 s après le dernier geste ;
   - tant que l'app est à l'écran, on demande toutes les 15 s si le document en ligne a bougé
     (une lecture minuscule : seulement sa date). S'il a bougé, on va chercher le contenu et on fusionne.
     Sans nouvelle depuis un moment, on espace jusqu'à 60 s ; un geste ou un changement fait repartir à 15 s ;
   - au retour sur l'app, au retour du réseau et au démarrage, on synchronise tout de suite.
   Fusion élément par élément (lieux, jours, dépenses…) : deux appareils qui modifient le même voyage gardent
   les changements des deux. L'envoi ne passe que si le document en ligne n'a pas changé depuis qu'on l'a lu
   (sinon on relit, on refusionne et on renvoie) : aucun appareil n'efface ce qu'un autre vient d'envoyer.
   Quota gratuit Firestore : 50 000 lectures et 20 000 écritures par jour, on en reste très loin. */
let syncTimer = null, syncing = false, syncAgain = false, syncInfo = { at: 0, error: '' };
let remoteTime = '';                 // date du document en ligne la dernière fois qu'on l'a vu
let pollTimer = null, pollQuiet = 0; // nombre de coups d'œil sans nouveauté (pour espacer)
function newSyncCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(24));
  return [...r].map((x) => abc[x % abc.length]).join('').match(/.{4}/g).join('-');
}
function scheduleSync(ms = 1500) {
  if (!state.syncCode || !syncReady()) return;
  pollQuiet = 0;
  clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms);
}
/* On évite de toucher aux données pendant qu'on écrit : la synchro attend qu'on ait fini. */
function userIsTyping() {
  if ([...document.querySelectorAll('dialog[open]')].some((d) => d.dataset.dirty)) return true;
  const a = document.activeElement;
  return !!(a && (a.isContentEditable || (/^(TEXTAREA|INPUT)$/.test(a.tagName) && !/^(button|checkbox|radio|range|submit|file|color)$/i.test(a.type || ''))));
}
/* Remplace le contenu d'un objet par celui d'un autre sans changer l'objet lui-même :
   les écrans ouverts qui le tiennent voient la nouvelle version. */
function adopt(target, src) {
  for (const k of Object.keys(target)) if (!(k in src)) delete target[k];
  return Object.assign(target, src);
}
/* Comparaison sans tenir compte de l'ordre des champs : un champ effacé puis remis (heure prévue, taux…) change l'ordre
   d'un seul côté, et deux appareils se renvoyaient alors le voyage toutes les 15 s sans fin (10/12). */
const stableJSON = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
const same = (a, b) => stableJSON(a) === stableJSON(b);
/* Fusion d'un voyage présent des deux côtés. mergeTrip (carnet.js) fusionne élément par élément ;
   sans lui, le voyage modifié le plus récemment gagne. */
function mergeOneTrip(local, remote) {
  const m = window.mvMergeTrip ? window.mvMergeTrip(local, remote)
    : ((remote.updatedAt || 0) > (local.updatedAt || 0) ? remote : local);
  if (same(m, local)) return local;
  // on garde les objets locaux (voyage et éléments) en y recopiant la version fusionnée
  for (const [k, arr] of Object.entries(m)) {
    if (!Array.isArray(arr) || !Array.isArray(local[k])) continue;
    const mine = new Map(local[k].filter((x) => x && x.id).map((x) => [x.id, x]));
    m[k] = arr.map((x) => { const o = x && x.id && mine.get(x.id); return o ? (same(o, x) ? o : adopt(o, x)) : x; });
  }
  return adopt(local, m);
}
// un voyage vide jamais touché (le « Mon voyage » du premier lancement) disparaît s'il y en a d'autres ;
// un voyage qu'on vient de créer, même encore vide, reste
const untouched = (t) => !t.places.length && !t.days.length && (!t.updatedAt || t.name === 'Mon voyage');
function mergeStates(local, remote) {
  const deleted = { ...(remote.deleted || {}) };
  for (const [k, v] of Object.entries(local.deleted || {})) deleted[k] = Math.max(v, deleted[k] || 0);
  const rById = new Map((remote.trips || []).map((t) => [t.id, t]));
  const trips = [];
  for (const t of local.trips) { const r = rById.get(t.id); rById.delete(t.id); trips.push(r ? mergeOneTrip(t, r) : t); }
  for (const r of rById.values()) trips.push(r);
  const alive = trips.filter((t) => !(deleted[t.id] && deleted[t.id] >= (t.updatedAt || 0)));
  const used = alive.filter((t) => !untouched(t));
  // pays coloriés à la main sur la carte du carnet : le choix le plus récent gagne, pays par pays
  const countries = { ...(remote.countries || {}) };
  for (const [k, v] of Object.entries(local.countries || {})) if (!countries[k] || (v.at || 0) > (countries[k].at || 0)) countries[k] = v;
  const me = (local.me?.at || 0) >= (remote.me?.at || 0) ? local.me : remote.me;   // la photo du passeport : la plus récente gagne
  return { trips: used.length ? used : alive, deleted, countries, me };
}
async function fsRead(code, onlyDate = false) {
  const r = await fetch(syncUrl(code) + (onlyDate ? '&mask.fieldPaths=updatedAt' : ''), { cache: 'no-store' });
  if (r.status === 404) return { time: '', data: null };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return { time: j.updateTime || '', data: onlyDate ? null : JSON.parse(j.fields?.data?.stringValue || 'null') };
}
/** Écrit seulement si le document en ligne est toujours celui qu'on a lu (time ; '' = il n'existait pas).
    Renvoie la nouvelle date, ou null si quelqu'un a écrit entre-temps. */
async function fsWrite(code, data, time) {
  const pre = time ? '&currentDocument.updateTime=' + encodeURIComponent(time) : '&currentDocument.exists=false';
  const r = await fetch(syncUrl(code) + pre, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { data: { stringValue: JSON.stringify(data) }, updatedAt: { integerValue: String(Date.now()) } } }) });
  if ([400, 404, 409, 412].includes(r.status)) {
    const e = await r.json().catch(() => ({}));
    if (/FAILED_PRECONDITION|ALREADY_EXISTS|NOT_FOUND/.test(e.error?.status || '')) return null;
    throw new Error('HTTP ' + r.status);
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).updateTime || '';
}
async function syncNow(manual = false) {
  if (!state.syncCode || !syncReady()) return;
  if (syncing) { syncAgain = true; return; }
  if (!navigator.onLine) { syncInfo.error = 'hors ligne'; if (manual) toast('Pas de réseau : la synchro se fera plus tard'); return; }
  if (!manual && userIsTyping()) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 3000); return; }
  syncing = true; syncAgain = false;
  const code = state.syncCode;
  try {
    window.mvStampAll?.();  // date les éléments modifiés depuis la dernière fois (carnet.js)
    for (let tries = 0; ; tries++) {
      const { time, data } = await fsRead(code);
      if (state.syncCode !== code) return;
      const remote = data || { trips: [], deleted: {} }; remote.trips ||= [];
      const before = JSON.stringify(state.trips);
      const merged = mergeStates(state, remote);
      state.trips = merged.trips.length ? merged.trips : state.trips;
      state.deleted = merged.deleted;
      state.countries = merged.countries; state.me = merged.me;
      if (!state.trips.find((t) => t.id === state.currentTripId)) state.currentTripId = state.trips[0]?.id;
      window.mvSnapAll?.();
      store();
      const changedHere = JSON.stringify(state.trips) !== before;
      if (changedHere) { pollQuiet = 0; renderAll(); }
      const payload = { trips: state.trips, deleted: state.deleted, countries: state.countries, me: state.me };
      if (data && same(payload, { trips: remote.trips, deleted: remote.deleted || {}, countries: remote.countries || {}, me: remote.me })) { remoteTime = time; break; }
      const t2 = await fsWrite(code, payload, time);
      if (t2 !== null) { remoteTime = t2; break; }
      if (tries >= 4) throw new Error('trop de changements en même temps');
      // un autre appareil a écrit pendant ce temps : on relit et on refusionne
    }
    syncInfo = { at: Date.now(), error: '' };
    document.dispatchEvent(new CustomEvent('mv:synced'));
    if (manual) toast('Synchronisé');
  } catch (e) {
    syncInfo.error = navigator.onLine ? 'échec (' + e.message + ')' : 'hors ligne';
    if (manual) toast('La synchro a échoué, nouvel essai plus tard');
    clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 30000);
  } finally {
    syncing = false;
    if (currentTab === 'more') renderMore();
    if (syncAgain) scheduleSync(300);
  }
}
/* Coup d'œil régulier : le document en ligne a-t-il changé ? */
async function syncPoll() {
  clearTimeout(pollTimer);
  const wait = pollQuiet < 8 ? 15000 : pollQuiet < 20 ? 30000 : 60000;
  pollTimer = setTimeout(syncPoll, wait);
  if (!state.syncCode || !syncReady() || document.visibilityState !== 'visible' || !navigator.onLine || syncing) return;
  try {
    const { time } = await fsRead(state.syncCode, true);
    if (time !== remoteTime) { pollQuiet = 0; syncNow(); } else pollQuiet++;
  } catch (e) { pollQuiet++; }
}
const syncWake = () => { if (document.visibilityState === 'visible') { pollQuiet = 0; syncNow(); syncPoll(); } };
window.addEventListener('online', syncWake);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncWake();
  else if (syncTimer) { clearTimeout(syncTimer); syncNow(); }  // on quitte l'app : on envoie ce qui attendait
});
function syncSection() {
  if (!syncReady()) return '';
  if (!state.syncCode) return `<h3>Synchroniser mes appareils</h3>
    <p class="muted">Pour retrouver les mêmes voyages sur le téléphone et sur l'ordinateur, et les garder à l'abri si le téléphone est perdu.</p>
    <div class="row wrap"><button class="btn" id="syncOn">Activer sur cet appareil</button><button class="btn light" id="syncJoin">J'ai déjà un code</button></div>`;
  const hm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const when = syncInfo.error === 'hors ligne' ? 'Pas de réseau pour l\'instant : vos changements partiront tout seuls dès son retour'
    : syncInfo.error ? 'La synchro réessaiera d\'elle-même dans un instant'
    : syncInfo.at ? 'Tout est à jour (dernier échange à ' + hm(syncInfo.at) + ')' : 'Premier échange en cours';
  return `<h3>Synchroniser mes appareils</h3>
    <p class="muted">Code de synchro de cet appareil, à taper sur un nouvel appareil (Plus, puis « J'ai déjà un code »). Gardez-le pour vous : il donne accès à vos voyages.</p>
    <div class="sync-code">${esc(state.syncCode)}</div>
    <p class="muted" style="margin:var(--space-2) 0 var(--space-4)">${esc(when)}.</p>
    <div class="row wrap"><button class="btn light" id="syncCopy">Copier le code</button><button class="btn danger" id="syncOff">Arrêter sur cet appareil</button></div>`;
}
function bindSync(el) {
  $('#syncOn', el)?.addEventListener('click', () => { state.syncCode = newSyncCode(); store(); renderMore(); syncNow(true); });
  $('#syncJoin', el)?.addEventListener('click', () => openModal(`<h2>Code de synchro</h2>
    <label>Code affiché sur l'autre appareil<input type="text" name="code" required autocomplete="off" autocapitalize="none" placeholder="abcd-efgh-…"></label>
    <p class="muted" style="margin:0">Les voyages des deux appareils seront réunis.</p>
    <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Relier</button></div>`,
  (v, fd) => {
    const code = (fd.code || '').trim().toLowerCase().replace(/\s+/g, '');
    if (code.length < 24) { toast('Ce code est trop court'); return false; }
    state.syncCode = code; store(); renderMore(); syncNow(true);
  }));
  $('#syncCopy', el)?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(state.syncCode); toast('Code copié'); } catch (e) { toast(state.syncCode, 8000); }
  });
  $('#syncOff', el)?.addEventListener('click', async () => {
    if (await ask('Arrêter la synchro ici ?', 'Les voyages restent sur cet appareil, mais ne seront plus mis à jour avec les autres.', 'Arrêter', true)) {
      state.syncCode = null; store(); renderMore();
    }
  });
}

$('#installHint').addEventListener('click', async (e) => {
  if (e.target.closest('.x')) { localStorage.setItem('mv.installHint', '1'); $('#installHint').hidden = true; return; }
  if (!deferredInstall) return;
  deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('#installHint').hidden = true;
});

/* ================= start ================= */
setSheet('half');
// l'app Android passe les pas du jour dans l'adresse : #pas=2026-12-14.12345,... (au lancement ou app déjà ouverte)
function stepsFromHash() {
  const m = location.hash.match(/^#pas=([\d.,-]*)(?:&v=(\d+))?$/); if (!m) return;
  const all = myWalk(); let got = 0;
  m[1].split(',').forEach((x) => { const [k, n, mt] = x.split('.'); if (/^\d{4}-\d\d-\d\d$/.test(k) && n) { all[k] = [+n, +mt || 0]; got++; } });
  localStorage.mvSteps = JSON.stringify(all); localStorage.mvAndroid = '1';
  if (m[2]) localStorage.mvApk = m[2];   // numéro de l'app Android installée, montré dans Plus
  history.replaceState(null, '', location.pathname + location.search);
  renderAll();
  if (!got) return;
  // le prénom ne sert qu'à un voyage partagé avec d'autres téléphones : demandé une seule fois, et seulement là
  if (localStorage['mv.me'] || !trip()?.group?.code) return shareSteps();
  const ppl = (trip()?.people || []).map((p) => p.name);
  openModal(`<h2>Ce téléphone est à qui ?</h2><p class="muted">Les km et les pas d'aujourd'hui et des jours passés seront montrés sous ce prénom aux autres téléphones du voyage.</p>
    <label>Prénom<input name="me" required maxlength="30" list="meList" autocomplete="given-name"></label><datalist id="meList">${ppl.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Plus tard</button><button class="btn" value="ok">C'est moi</button></div>`,
  (v, fd) => { localStorage['mv.me'] = fd.me.trim(); shareSteps(); renderAll(); });
}
// l'app Android ouvre un onglet (#onglet=plan) ou passe un texte partagé (#chercher=...)
function appHash() {
  const m = location.hash.match(/^#(onglet|chercher)=(.*)$/); if (!m) return;
  let v = ''; try { v = decodeURIComponent(m[2]); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
  if (m[1] === 'onglet') { if ($('.tabs [data-tab="' + v.replace(/[^\w-]/g, '') + '"]')) showTab(v); return; }
  const q = v.split('\n').map((l) => l.replace(/https?:\/\/\S+/g, '').trim()).find(Boolean); if (!q) return;
  $('#searchInput').value = q; $('#searchForm').requestSubmit();
}
if (document.referrer.startsWith('android-app://fr.maggiemonde.app')) localStorage.mvAndroid = '1';
// app Android (son propre moteur) : pas de navigator.share dans ce moteur, l'app ouvre le partage du téléphone
if (window.MaggieApp) {
  localStorage.mvAndroid = '1';
  const b64 = (f) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.readAsDataURL(f); });
  navigator.canShare = () => true;
  navigator.share = async (d) => { const f = d.files?.[0]; f ? MaggieApp.file(f.name, f.type || 'application/octet-stream', await b64(f), false) : MaggieApp.text([d.text, d.url].filter(Boolean).join('\n')); };
  // voix du guidage : le moteur de l'app n'a pas speechSynthesis, l'app lit avec la voix du téléphone
  if (MaggieApp.say && !window.speechSynthesis) {
    window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    window.speechSynthesis = { speak: (u) => MaggieApp.say(String(u.text || '')), cancel: () => MaggieApp.say('') };
  }
  // écran allumé (guidage, billet montré au contrôleur) : le moteur de l'app n'a pas navigator.wakeLock, l'app garde l'écran allumé elle-même
  if (MaggieApp.awake) {
    const locks = new Set(); const sync = () => MaggieApp.awake(locks.size > 0);
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
      const s = { released: false, release: async () => { s.released = true; locks.delete(s); sync(); }, addEventListener() {} };
      locks.add(s); sync(); return s;
    } } });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { locks.clear(); sync(); } });   // comme le vrai : lâché quand l'app passe derrière
  }
}   // ouvert par l'app Android, même sans Santé Connect
// bouton retour de l'app Android : ferme la fenêtre ouverte (sauf si on y a écrit : elle frémit), sinon baisse le volet ; 0 = rien à fermer
window.mvBack = () => {
  const d = [...document.querySelectorAll('dialog[open]')].pop();
  if (d) {
    if (!d.dispatchEvent(new Event('cancel', { cancelable: true }))) return 1;
    if (d.dataset.dirty) { d.classList.remove('nudge'); void d.offsetWidth; d.classList.add('nudge'); return 1; }
    d.close(); return 1;
  }
  if ($('#sheet').dataset.state === 'full' && innerWidth < 900) { setSheet('half'); return 1; }
  return 0;
};
window.addEventListener('hashchange', () => { stepsFromHash(); appHash(); });
renderAll();
stepsFromHash();
appHash();
setTimeout(() => syncNow(), 1500);
setTimeout(syncPoll, 15000);
setTimeout(() => fitAll(), 200);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  // l'app installée reste ouverte des jours en arrière-plan : en revenant dessus, on regarde s'il y a une nouvelle version
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {}));
  // nouvelle version arrivée : on recharge tout de suite, sauf si Magenta écrit, enregistre, est guidée ou a une fenêtre ouverte (alors au prochain retour)
  const had = !!navigator.serviceWorker.controller; let fresh = false;
  const reloadIfCalm = () => { if (fresh && !userIsTyping() && !$('.dicta.on, dialog[open]') && !document.body.classList.contains('navigating')) location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { fresh = had; reloadIfCalm(); });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && reloadIfCalm());
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
