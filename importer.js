/* =====================================================================
   « Coller un programme » : une liste écrite en vrac devient des jours, des punaises et des notes.
   ---------------------------------------------------------------------
   7 h 30  Arrivée à Gatwick
   8 h – 9 h 15 | Train vers London Victoria
   12 h Westminster Abbey      12 h 30 Big Ben et Westminster Bridge
   Mardi 15 décembre
   …
   1. lecture du texte (parseProgramme, sans dépendance : testée sous Node)
   2. recherche des lieux sur la carte (Nominatim, autour de la ville du voyage)
   3. aperçu à vérifier sur une feuille de bloc-notes, coche au stylo bleu, puis ajout au voyage.
   Les repas, trajets et lieux introuvables deviennent des notes au crayon dans l'agenda (day.slots),
   sans punaise. Une heure lue devient l'heure prévue du lieu (p.at) : l'agenda ne l'affiche jamais plus tôt.
   ===================================================================== */
(function () {
'use strict';

/* ---------- 1. lecture du texte ---------- */
const WEEKDAYS = { dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  dim: 0, lun: 1, mar: 2, mer: 3, jeu: 4, ven: 5, sam: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MONTHS = { janvier: 1, janv: 1, jan: 1, january: 1, fevrier: 2, fevr: 2, fev: 2, feb: 2, february: 2, mars: 3, march: 3, mar: 3,
  avril: 4, avr: 4, april: 4, apr: 4, mai: 5, may: 5, juin: 6, june: 6, jun: 6, juillet: 7, juil: 7, july: 7, jul: 7,
  aout: 8, august: 8, aug: 8, septembre: 9, sept: 9, sep: 9, september: 9, octobre: 10, oct: 10, october: 10,
  novembre: 11, nov: 11, november: 11, decembre: 12, dec: 12, december: 12 };
const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// une heure : « 7 h 30 », « 7h30 », « 07:30 », « 19 h », « 8.15 » ; suivie éventuellement de « – 9 h 15 » (créneau)
const T = String.raw`(?<![\d,.:])([01]?\d|2[0-3])\s*(?:[hH](?![a-zA-Zà-ÿ])\s*([0-5]\d)?|[:.]\s*([0-5]\d))(?!\d)`;
const TIME_RE = new RegExp(T + String.raw`(?:\s*(?:[-–—]|à|a|to|jusqu'?à)\s*` + T + ')?', 'g');
const toMin = (h, m) => (+h) * 60 + (+(m || 0));

/** En-tête de jour ? « Mardi 15 décembre », « Jour 2 : Greenwich », « 15/12 », « Day 3 ». Renvoie {weekday, d, m, y, label} ou null. */
function dayHeader(line) {
  let s = line.replace(/^[#*\s>_-]+|[*_:\s]+$/g, '').trim();
  if (!s || s.length > 60) return null;
  const p = plain(s);
  const out = { weekday: null, d: null, m: null, y: null, num: null, label: '' };
  let rest = p, hit = false;
  const wd = rest.match(/^([a-z]+)\.?\b/);
  if (wd && wd[1] in WEEKDAYS && (wd[1].length > 3 || /^[a-z]{3}\.?\s+\d/.test(rest))) { out.weekday = WEEKDAYS[wd[1]]; rest = rest.slice(wd[0].length).replace(/^[\s.,]+/, ''); hit = true; }
  let m = rest.match(/^(?:le\s+)?(\d{1,2})(?:er)?\s+([a-z]+)\.?(?:\s+(\d{4}))?/);
  if (m && MONTHS[m[2]]) { out.d = +m[1]; out.m = MONTHS[m[2]]; out.y = m[3] ? +m[3] : null; rest = rest.slice(m[0].length); hit = true; }
  else if ((m = rest.match(/^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?![\d])/)) && +m[2] >= 1 && +m[2] <= 12) {
    out.d = +m[1]; out.m = +m[2]; out.y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null; rest = rest.slice(m[0].length); hit = true;
  } else if ((m = rest.match(/^(\d{4})-(\d{2})-(\d{2})/))) { out.y = +m[1]; out.m = +m[2]; out.d = +m[3]; rest = rest.slice(m[0].length); hit = true; }
  else if (hit && (m = rest.match(/^(\d{1,2})(?:er)?\b/))) { out.d = +m[1]; rest = rest.slice(m[0].length); }   // « Lun 14 » : le mois vient des jours voisins
  else if (!hit && (m = rest.match(/^(?:jour|day|j)\s*(\d{1,2})\b/))) { out.num = +m[1]; rest = rest.slice(m[0].length); hit = true; }
  if (!hit) return null;
  if (out.d && (out.d < 1 || out.d > 31)) return null;
  // ce qui reste après la date devient le nom du jour (« Mardi 15 décembre – Notting Hill » -> « Notting Hill »)
  const cut = s.length - rest.length;
  out.label = s.slice(Math.max(0, cut)).replace(/^[\s,:;–—\-|.]+/, '').trim();
  if (out.label.length > 40) return null;   // une vraie phrase : pas un titre de jour
  return out;
}

/** Nettoie un morceau de ligne : séparateurs, puces, « (à confirmer) » mis en note. */
function cleanText(s) {
  let t = s.replace(/[|•·\t]/g, ' ').replace(/^\s*(?:[-–—*>]+|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[\s,;:–—\-]+|[\s,;:–—\-|]+$/g, '').trim();
  const notes = [];
  t = t.replace(/\s*\(([^)]*)\)\s*/g, (all, inside) => { notes.push(inside.trim()); return ' '; }).trim();
  return { text: t, note: notes.filter(Boolean).join(', ') };
}

const MEAL = /^(petit[- ]d[ée]j(?:euner)?|d[ée]jeuner|d[îi]ner|souper|brunch|go[ûu]ter|pause(?:[- ]caf[ée])?|ap[ée]ro|ap[ée]ritif|repas|lunch|dinner|breakfast|tea ?time|afternoon tea|sieste|repos|temps libre|check[- ]?in|check[- ]?out|retour (?:à|a) l'h[ôo]tel|h[ôo]tel|nuit)\b/i;
const MEAL_AT = /^(?:petit[- ]d[ée]j(?:euner)?|d[ée]jeuner|d[îi]ner|souper|brunch|go[ûu]ter|pause|ap[ée]ro|lunch|dinner|breakfast|afternoon tea|tea ?time|caf[ée]|verre)\s+(?:au|à la|à l'|à|a|chez|at|dans|sur)\s+(.+)$/i;
const TRAVEL = /^(trajet|train|m[ée]tro|metro|tube|bus|tram|taxi|uber|vol|avion|ferry|bateau|navette|eurostar|transfert|marche|correspondance|underground|overground|dlr|cab|car)\b/i;
// l'avion : une ligne « vol / avion » entre deux lieux, ou deux aéroports qui se suivent
const FLY = /\b(vol|avion|flight|plane|fly|envol|d[ée]collage|atterrissage)\b/i;
const AIRPORT = /\b(a[ée]roport|airport|a[ée]rogare|terminal|gatwick|heathrow|stansted|luton|roissy|cdg|orly|beauvais|narita|haneda|kansai|itami|chubu|pudong|hongqiao|daxing|capital airport|baiyun|chek lap kok|incheon|changi|schiphol)\b/i;
const PREFIX = /^(?:arriv[ée]e|d[ée]part|visite|balade|promenade|tour|shopping|voir|d[ée]couverte|passage|halte|arr[êe]t|stop|rendez-vous|rdv)\s*(?:(?:de|du|des|à|au|aux|a|dans|sur|en|par|vers|devant|le long de|chez)\s+)?(?:(?:la|le|les|l')\s*)?/i;

/** Ce qu'il faut chercher sur la carte pour une ligne (plusieurs essais, du plus précis au plus court). */
function queriesFor(text) {
  const m = text.match(MEAL_AT);
  let q = (m ? m[1] : text).replace(PREFIX, '').trim() || text;
  q = q.replace(/\b(?:à confirmer|tbc|optionnel|si temps|peut-être)\b/gi, '').trim();
  // « Big Ben et Westminster Bridge » : on cherche d'abord le premier des deux (une punaise par ligne)
  const parts = q.split(/\s+(?:et|&|and|puis|\+)\s+|\s*[,/]\s*|\s+[–—-]\s+/i).map((x) => x.trim()).filter((x) => x.length > 2);
  const out = parts.length > 1 ? [parts[0], q, parts[1]] : [q];
  return [...new Set(out)];
}

/** Quel genre de ligne : 'place' (une punaise), 'meal' (repas, pause), 'travel' (trajet). */
function kindOf(text) {
  if (MEAL_AT.test(text)) return 'place';
  if (MEAL.test(text)) return 'meal';
  if (TRAVEL.test(text) && /\b(vers|pour|jusqu|à|a|to|direction|→|->)\b|→|->/i.test(text)) return 'travel';
  if (/^trajet\b/i.test(text)) return 'travel';
  return 'place';
}

/** Choisit l'année d'une date sans année : la prochaine fois qu'elle arrive (on prépare un voyage). */
function guessYear(m, d, today) {
  const y = today.getFullYear();
  const cand = new Date(y, m - 1, d, 12);
  return cand < new Date(today.getFullYear(), today.getMonth(), today.getDate() - 45) ? y + 1 : y;
}
const isoOf = (dt) => dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d); };

/**
 * Lit le texte collé.
 * @returns {{days: {date: string, label: string, header: string, entries: {start: ?number, end: ?number, text: string, note: string, kind: string, queries: string[]}[]}[]}}
 */
function parseProgramme(raw, opts = {}) {
  const today = opts.today || new Date();
  const days = [];
  let cur = null;
  const newDay = (h, header) => { cur = { date: '', label: h?.label || '', header: header || '', h: h || null, entries: [] }; days.push(cur); return cur; };
  const push = (start, end, s) => {
    const { text, note } = cleanText(s);
    if (!text || !/[a-zA-Zà-ÿ]/.test(text)) return;
    if (!cur) newDay(null, '');
    const kind = kindOf(text);
    cur.entries.push({ start, end, text, note, kind, queries: kind === 'place' ? queriesFor(text) : [] });
  };
  for (const line0 of String(raw || '').replace(/\r/g, '').split('\n')) {
    const line = line0.replace(/ | /g, ' ');
    if (!line.trim()) continue;
    const matches = [...line.matchAll(TIME_RE)];
    const head = matches.length ? line.slice(0, matches[0].index) : line;
    const h = dayHeader(head);
    if (h) newDay(h, cleanText(head).text);
    else if (cleanText(head).text) push(null, null, head);   // texte sans heure (ou avant la première heure)
    matches.forEach((mt, i) => {
      const s = toMin(mt[1], mt[2] ?? mt[3]);
      const e = mt[4] != null ? toMin(mt[4], mt[5] ?? mt[6]) : null;
      const txt = line.slice(mt.index + mt[0].length, i + 1 < matches.length ? matches[i + 1].index : line.length);
      push(s, e != null && e > s ? e : null, txt);
    });
  }
  // dates : celles écrites, puis on remplit les trous (jour suivant / précédent, jour de la semaine)
  days.forEach((d) => {
    const h = d.h; if (!h || !h.m) return;
    d.date = isoOf(new Date(h.y || guessYear(h.m, h.d, today), h.m - 1, h.d, 12));
  });
  // « Lun 14 » sans mois : le mois du jour voisin qui en a un, sinon le prochain 14
  days.forEach((d, i) => {
    const h = d.h; if (!h || h.m || !h.d) return;
    const ref = days.slice(0, i).reverse().find((x) => x.date)?.date || days.slice(i + 1).find((x) => x.date)?.date;
    let dt = ref ? new Date(ref + 'T12:00:00') : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
    dt.setDate(h.d); if (!ref && dt < today) dt.setMonth(dt.getMonth() + 1);
    d.date = isoOf(dt);
  });
  for (let i = 0; i < days.length; i++) if (!days[i].date && i > 0 && days[i - 1].date) {
    let iso = addDays(days[i - 1].date, 1);
    const wd = days[i].h?.weekday;
    if (wd != null) for (let k = 0; k < 7 && new Date(iso + 'T12:00:00').getDay() !== wd; k++) iso = addDays(iso, 1);
    days[i].date = iso;
  }
  for (let i = days.length - 2; i >= 0; i--) if (!days[i].date && days[i + 1].date) days[i].date = addDays(days[i + 1].date, -1);
  return { days: days.filter((d) => d.entries.length || d.header).map(({ h, ...d }) => ({ ...d, weekday: h?.weekday ?? null, num: h?.num ?? null })) };
}

/** Durée de chaque visite : jusqu'à l'heure suivante, moins le trajet si la suite est un autre lieu. */
function fillDurations(entries, travelMin = () => 0) {
  entries.forEach((e, i) => {
    if (e.end != null) { e.dur = e.end - e.start; return; }
    const next = entries.slice(i + 1).find((x) => x.start != null);
    if (e.start == null || !next) { e.dur = null; return; }
    const gap = next.start - e.start;
    e.dur = Math.max(10, gap - (next.kind === 'place' ? travelMin(e, next) : 0));
  });
  return entries;
}

const api = { parseProgramme, dayHeader, cleanText, kindOf, queriesFor, fillDurations, guessYear };
if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
window.mvImport = api;

// La suite s'appuie sur app.js (trip(), save(), openModal(), placeFromNominatim()…) et prep.js (penTick).
/* ---------- 2. chercher les lieux sur la carte ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const geoCache = {};
let lastCall = 0;
async function nominatim(params) {
  if (geoCache[params]) return geoCache[params];
  const wait = lastCall + 1050 - Date.now(); if (wait > 0) await sleep(wait);   // Nominatim : une demande par seconde
  lastCall = Date.now();
  const url = NOMINATIM + 'search?format=jsonv2&addressdetails=1&namedetails=1&limit=4&accept-language=fr&' + params;
  return (geoCache[params] = (await fetchJSON(url, 12000)).map(placeFromNominatim));
}
const vbox = (c, k) => 'viewbox=' + [c.lon - k * 1.6, c.lat + k, c.lon + k * 1.6, c.lat - k].map((x) => x.toFixed(3)).join(',');
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const NEAR_M = 120000;   // un lieu du programme à plus de 120 km de la ville du voyage est forcément un homonyme
/** Le centre du groupe le plus serré : le point qui a le plus de voisins à moins de 50 km, puis le milieu de ces voisins. */
function clusterCenter(pts) {
  if (!pts.length) return null;
  let best = pts[0], bn = -1;
  for (const a of pts) { const n = pts.filter((b) => haversine(a, b) < 50000).length; if (n > bn) { bn = n; best = a; } }
  const near = pts.filter((b) => haversine(best, b) < 50000);
  return { lat: median(near.map((x) => x.lat)), lon: median(near.map((x) => x.lon)), n: near.length };
}
/** La ville du programme. On ne se fie ni à la carte ni à la position du téléphone (Magenta prépare Londres depuis Paris) :
    les premiers lieux de la liste sont cherchés dans le monde entier (Buckingham Palace n'existe qu'à Londres),
    et la ville est là où ils se regroupent. Sinon : les lieux du voyage, puis son nom. */
async function programmeCenter(days) {
  const probes = [];
  for (const d of days) for (const e of d.entries) if (e.kind === 'place' && probes.length < 6) probes.push(e);
  const pts = [];
  for (const e of probes) {
    try { const r = await nominatim('q=' + encodeURIComponent(e.queries[0])); if (r[0]) { e.probe = r[0]; pts.push(r[0]); } } catch (err) { throw err; }
  }
  const c = clusterCenter(pts);
  if (c && c.n >= 2) return c;
  const placed = clusterCenter(trip().places.filter((x) => Number.isFinite(x.lat)));
  if (placed && placed.n >= 2) return placed;
  const name = (trip().name || '').trim();
  if (name && !/^mon voyage$/i.test(name)) {
    const r = await nominatim('q=' + encodeURIComponent(name)); if (r[0]) return { lat: r[0].lat, lon: r[0].lon };
  }
  return c || placed || null;
}
/** Cherche une ligne autour de la ville du programme, jamais à plus de 120 km. */
async function locate(e, c) {
  if (!c) { const r = await nominatim('q=' + encodeURIComponent(e.queries[0])); return r[0] || null; }
  if (e.probe && haversine(e.probe, c) < NEAR_M) return e.probe;
  for (const q of e.queries.slice(0, 3)) {
    const r = await nominatim('bounded=1&' + vbox(c, 0.3) + '&q=' + encodeURIComponent(q));
    if (r.length) return r[0];
  }
  const r = await nominatim('bounded=1&' + vbox(c, 1.2) + '&q=' + encodeURIComponent(e.queries[0]));
  return r.find((x) => haversine(x, c) < NEAR_M) || null;
}
const norm = (s) => plain(String(s || '')).replace(/[^a-z0-9]+/g, ' ').trim();
/** Un lieu déjà dans le voyage (même nom, ou au même endroit), encore libre ou déjà dans ce jour : on le reprend. */
function existingFor(e, dayId) {
  return trip().places.find((p) => (!p.dayId || p.dayId === dayId) &&
    (norm(p.name) === norm(e.text) || (e.geo && (norm(p.name) === norm(e.geo.name) || haversine(p, e.geo) < 30))));
}

/* ---------- 3. la fenêtre ---------- */
let S = null;   // { days, center, busy, open (ligne en cours de correction), ac }
const fmtLong = (iso) => { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); };
function targetOf(day) {
  const t = trip();
  if (day.date) return t.days.find((d) => d.date === day.date) || null;
  if (day.num) return t.days[day.num - 1] || null;
  return null;
}
const pinSvg = `<svg class="pv-pin" viewBox="0 0 14 22" aria-hidden="true"><path d="M7 10v11"/><circle cx="7" cy="7" r="5.6"/></svg>`;
function whereHtml(e, k, i) {
  if (!e.on) return '<span class="pv-where muted">pas ajouté</span>';
  if (e.kind !== 'place') return `<span class="pv-where pv-note">${icon(e.kind === 'meal' ? 'meal' : 'route')}<span>note dans l'agenda, sans punaise</span></span>`;
  if (e.geo === undefined) return '<span class="pv-where pv-wait">je cherche sur la carte…</span>';
  const fix = `data-fix="${k}:${i}"`;
  if (e.geo === null) return `<button type="button" class="pv-where pv-none" ${fix}>${icon('pencil')}<span>pas trouvé sur la carte : ce sera une note. <u>Chercher</u></span></button>`;
  const addr = (e.geo.address || '').split(',').slice(0, 3).map((x) => x.trim()).filter((x) => x && x !== e.geo.name).slice(0, 2).join(', ');
  return `<button type="button" class="pv-where pv-found" ${fix} title="Pas le bon endroit ? Toucher pour chercher">${pinSvg}<span><b>${esc(e.geo.name)}</b>${addr ? ', ' + esc(addr) : ''}${e.reuse ? ' <em>(déjà dans le voyage)</em>' : ''}</span></button>`;
}
function fixHtml(e) {
  return `<div class="pv-fix">
    <div class="row"><input type="search" data-fixq value="${esc(e.fixQ ?? e.queries[0] ?? e.text)}" aria-label="Lieu à chercher" enterkeyhint="search">
      <button type="button" class="btn small" data-fixgo>${icon('search')}Chercher</button></div>
    <div class="pv-results">${(e.fixResults || []).map((r, j) => `<button type="button" data-pick="${j}"><b>${esc(r.name)}</b><span>${esc((r.address || '').split(',').slice(1, 4).join(','))}</span></button>`).join('') ||
      (e.fixResults ? '<span class="muted">Rien trouvé. Essayez en anglais, ou avec la rue.</span>' : '')}</div>
    <button type="button" class="text-link" data-nopin>Pas de punaise : juste une note dans l'agenda</button>
  </div>`;
}
function rowHtml(k, i) {
  const e = S.days[k].entries[i]; const open = S.open === k + ':' + i;
  const time = e.start != null ? frHour(e.start) + (e.end != null ? '<br><small>' + frHour(e.end) + '</small>' : '') : '';
  return `<div class="pv-row ${e.on ? '' : 'off'} pv-${e.kind}" data-row="${k}:${i}">
    <label class="pv-tick"><input type="checkbox" data-on="${k}:${i}" ${e.on ? 'checked' : ''} aria-label="Ajouter cette ligne"><span class="pen-box" aria-hidden="true">${e.on ? penTickSvg(e.ticked) : ''}</span></label>
    <span class="pv-time">${time}</span>
    <div class="pv-what"><div class="pv-text">${esc(e.text)}${e.note ? ` <i>(${esc(e.note)})</i>` : ''}</div>${whereHtml(e, k, i)}</div>${open ? fixHtml(e) : ''}
  </div>`;
}
// la coche au stylo bleu de « Avant de partir » (prep.js)
const penTickSvg = (fresh) => typeof penTick === 'function' ? penTick(fresh) : `<svg class="pen-tick" viewBox="0 0 28 24"><path pathLength="1" d="M3.5 12.5 C6 14 8 16.5 10 20.5 C13 12 18.5 5.5 25.5 1.5"/></svg>`;
// numéro de page qu'aura ce jour dans l'agenda (sa couleur en dépend)
const pageOf = (k) => { const target = targetOf(S.days[k]); const t = trip(); return target ? t.days.indexOf(target) : t.days.length + S.days.slice(0, k).filter((x) => !targetOf(x)).length; };
function dayHeadHtml(day, k) {
  const target = targetOf(day); const idx = pageOf(k);
  const n = target ? placesOfDay(target.id).length : 0;
  const where = target ? (n ? `s'ajoute au ${esc(dayTitle(target))}, qui a déjà ${n} ${n > 1 ? 'lieux' : 'lieu'}` : `va dans le ${esc(dayTitle(target))}`) : 'une nouvelle page de l\'agenda';
  return `<div class="pv-head">
    <span class="pv-title">${day.date ? esc(fmtLong(day.date)) : esc(day.header || 'Jour ' + (idx + 1))}</span>
    <label class="pv-date">le <input type="date" data-pvdate="${k}" value="${esc(day.date)}" aria-label="Date de ce jour"></label>
    <small>${where}${day.label ? ' : « ' + esc(day.label) + ' »' : ''}</small>
  </div>`;
}
function counts() {
  let p = 0, n = 0, wait = 0, total = 0;
  S.days.forEach((d) => d.entries.forEach((e) => {
    if (e.kind === 'place') { total++; if (e.geo === undefined) wait++; }
    if (!e.on) return;
    if (e.kind === 'place' && e.geo) p++; else n++;
  }));
  return { p, n, wait, total };
}
function footHtml() {
  const c = counts();
  const what = [c.p ? c.p + (c.p > 1 ? ' punaises' : ' punaise') : '', c.n ? c.n + (c.n > 1 ? ' notes' : ' note') : ''].filter(Boolean).join(' et ') || 'rien';
  return `<p class="pv-status">${c.wait ? `Je cherche les lieux sur la carte : ${c.total - c.wait} sur ${c.total}…` : `<b>${what[0].toUpperCase() + what.slice(1)}</b> à ajouter. Décochez ce qui ne va pas, touchez un lieu pour le corriger.`}</p>
    <div class="modal-actions"><button class="text-link" value="back" formnovalidate>Revenir au texte</button><button class="text-link" value="cancel" formnovalidate>Annuler</button><span class="grow"></span>
      <button class="btn" value="add" ${c.wait || !(c.p + c.n) ? 'disabled' : ''}>Ajouter au voyage</button></div>`;
}
function refresh(k, i) {
  const form = $('#modalForm'); if (!S || !form) return;
  if (k != null) { const row = $(`[data-row="${k}:${i}"]`, form); if (row) row.outerHTML = rowHtml(k, i); }
  const foot = $('.pv-foot', form); if (foot) foot.innerHTML = footHtml();
}
function renderPreview() {
  const form = $('#modalForm');
  form.innerHTML = `<h2>Vérifier avant d'ajouter</h2>
    <div class="pv-sheet">${S.days.map((d, k) => `<section class="pv-day" data-pvday="${k}" style="--day:${COLORS[pageOf(k) % COLORS.length]}">${dayHeadHtml(d, k)}${d.entries.map((e, i) => rowHtml(k, i)).join('')}</section>`).join('')}</div>
    <div class="pv-foot">${footHtml()}</div>`;
}
async function searchAll() {
  const token = S.token = (S.token || 0) + 1;
  try { S.center ||= await programmeCenter(S.days); } catch (e) { S.offline = true; }
  for (let k = 0; k < S.days.length; k++) for (let i = 0; i < S.days[k].entries.length; i++) {
    const e = S.days[k].entries[i];
    if (e.kind !== 'place' || e.geo !== undefined) continue;
    if (token !== S.token || !S.alive) return;
    try { e.geo = await locate(e, S.center); } catch (err) { e.geo = null; S.offline = true; }
    if (e.geo) e.reuse = existingFor(e, targetOf(S.days[k])?.id) || null;
    if (token === S.token && S.alive) refresh(k, i);
  }
  if (S.offline && S.alive) toast('Pas de réseau : les lieux n\'ont pas pu être cherchés. Ils deviendront des notes, ou réessayez plus tard.', 4500);
}

const travelMin = (a, b) => {
  if (!a.geo || !b.geo) return 0;
  const d = haversine(a.geo, b.geo);
  const plane = d >= AUTO_PLANE_M || (AIRPORT.test(a.text) && AIRPORT.test(b.text));
  return Math.round(estimate(a.geo, b.geo, plane ? 'plane' : d < AUTO_WALK_M ? 'foot' : 'train').dur / 60);
};
function commit() {
  const t = trip(); const pins = []; let firstDay = null, nP = 0, nN = 0;
  // les nouveaux jours sans date suivent le dernier jour daté du voyage
  const nextDate = () => { const last = t.days.filter((d) => d.date).map((d) => d.date).sort().pop(); if (!last) return ''; const d = new Date(last + 'T12:00:00'); d.setDate(d.getDate() + 1); return localISO(d); };
  for (const day of S.days) {
    const on = day.entries.filter((e) => e.on); if (!on.length) continue;
    fillDurations(on, travelMin);
    const first = on.find((e) => e.start != null)?.start;
    let d = targetOf(day);
    if (!d) { d = { id: uid(), date: day.date || nextDate(), label: day.label || '', start: first != null ? hhmm(first) : '09:00' }; t.days.push(d); }
    else {
      const empty = !placesOfDay(d.id).length;
      if (first != null && (empty || parseHHMM(d.start) > first)) d.start = hhmm(first);
      if (day.label && !d.label) d.label = day.label;
    }
    firstDay ??= t.days.indexOf(d);
    let order = placesOfDay(d.id).length;
    let prev = null, fly = false;
    for (const e of on) {
      if (e.kind === 'travel' && FLY.test(e.text)) fly = true;
      const at = e.start != null ? hhmm(e.start) : '';
      if (e.kind === 'place' && e.geo) {
        let p = e.reuse && t.places.includes(e.reuse) ? e.reuse : null;
        if (p) {
          if (p.dayId !== d.id) { p.dayId = d.id; p.order = order++; }
          if (haversine(p, e.geo) > 20000) { Object.assign(p, { lat: e.geo.lat, lon: e.geo.lon, address: e.geo.address, country: e.geo.country, cc: e.geo.cc, city: e.geo.city }); plantedAt[p.id] = Date.now(); }
        }
        else {
          const g = e.geo;
          p = { id: uid(), name: e.text, address: g.address, lat: g.lat, lon: g.lon, country: g.country, cc: g.cc, city: g.city,
            dayId: d.id, order: order++, duration: 60, note: '', done: false };
          t.places.push(p); plantedAt[p.id] = Date.now();
        }
        if (e.dur != null) p.duration = e.dur;
        if (at) p.at = at;
        if (e.note && !(p.note || '').includes(e.note)) p.note = [p.note, e.note].filter(Boolean).join('\n');
        if (prev && prev !== p && (fly || (AIRPORT.test(prev.name) && AIRPORT.test(p.name)))) (t.legModes ||= {})[prev.id + '>' + p.id] = 'plane';
        prev = p; fly = false;
        pins.push([p.lat, p.lon]); nP++;
      } else {
        const x = { id: uid(), at, text: e.text, kind: e.kind === 'place' ? 'note' : e.kind };
        if (e.end != null) x.end = hhmm(e.end);
        if (e.note) x.note = e.note;
        (d.slots ||= []).push(x); nN++;
      }
    }
    renumber(d.id);
  }
  save();
  agendaAt = firstDay ?? 0;
  showTab('plan'); renderAll();
  if (pins.length) map.fitBounds(pins, { padding: [40, 40], paddingBottomRight: [0, sheetPx()], maxZoom: 15 });
  toast([nP ? nP + (nP > 1 ? ' punaises plantées' : ' punaise plantée') : '', nN ? nN + (nN > 1 ? ' notes écrites' : ' note écrite') + ' dans l\'agenda' : ''].filter(Boolean).join(', ') + '.', 3500);
}

function open(prefill) {
  S && (S.alive = false);
  const ac = new AbortController();
  const step1 = (text = '') => `<h2>Coller un programme</h2>
    <p class="muted" style="margin:0">Collez la liste telle quelle, depuis vos notes ou un message. Une heure devant chaque visite (« 9 h 30 Buckingham Palace ») ; un titre comme « Mardi 15 décembre » commence un nouveau jour.</p>
    <textarea name="txt" class="paste-pad" rows="12" spellcheck="false" placeholder="7 h 30  Arrivée à Gatwick&#10;9 h 30  Buckingham Palace&#10;13 h 15  Déjeuner&#10;&#10;Mardi 15 décembre&#10;8 h 30  Notting Hill">${esc(text)}</textarea>
    <p class="muted note" style="margin:0">Les repas et les trajets deviennent des notes dans l'agenda, sans punaise. Vous vérifiez tout avant que ce soit ajouté.</p>
    <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="read">Lire la liste</button></div>`;
  let lastText = prefill || '';
  const form = openModal(step1(lastText), (v, fd) => {
    if (v === 'read') {
      lastText = fd.txt || '';
      const r = parseProgramme(lastText);
      if (!r.days.some((d) => d.entries.length)) { toast('Je n\'ai trouvé aucune ligne à lire.'); return false; }
      r.days.forEach((d) => d.entries.forEach((e) => { e.on = true; if (e.kind !== 'place') e.geo = null; }));
      S = { days: r.days, alive: true, open: null, center: null, tripId: trip().id };
      renderPreview(); $('#modalForm').scrollTop = 0; searchAll();
      return false;
    }
    if (v === 'back') { S.alive = false; form.innerHTML = step1(lastText); return false; }
    if (v === 'add') { S.alive = false; commit(); return; }
  });
  form.classList.add('paste-form');
  const at = (el, attr) => el.getAttribute(attr).split(':').map(Number);
  const runFix = async (k, i) => {
    const e = S.days[k].entries[i]; const q = $('[data-fixq]', form)?.value.trim(); if (!q) return;
    e.fixQ = q; const btn = $('[data-fixgo]', form); if (btn) btn.disabled = true;
    try {
      const c = S.center;
      e.fixResults = (await nominatim((c ? vbox(c, 1.5) + '&' : '') + 'q=' + encodeURIComponent(q))).slice(0, 4);
      if (!e.fixResults.length) e.fixResults = (await nominatim('q=' + encodeURIComponent(q))).slice(0, 4);
    } catch (err) { toast('Pas de réseau pour chercher.'); }
    refresh(k, i); $('[data-fixq]', form)?.focus();
  };
  form.addEventListener('click', (ev) => {
    if (!S || !S.alive) return;
    const fix = ev.target.closest('[data-fix]');
    if (fix) { const key = fix.dataset.fix; const prev = S.open; S.open = prev === key ? null : key;
      if (prev && prev !== key) { const [a, b] = prev.split(':').map(Number); refresh(a, b); }
      const [k, i] = key.split(':').map(Number); refresh(k, i); $('[data-fixq]', form)?.select(); return; }
    const row = ev.target.closest('[data-row]'); if (!row) return;
    const [k, i] = at(row, 'data-row'); const e = S.days[k].entries[i];
    if (ev.target.closest('[data-fixgo]')) { runFix(k, i); return; }
    const pick = ev.target.closest('[data-pick]');
    if (pick) { e.geo = e.fixResults[+pick.dataset.pick]; e.kind = 'place'; e.reuse = existingFor(e, targetOf(S.days[k])?.id) || null; S.open = null; refresh(k, i); return; }
    if (ev.target.closest('[data-nopin]')) { e.geo = null; e.reuse = null; S.open = null; refresh(k, i); }
  }, { signal: ac.signal });
  form.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('[data-fixq]')) { ev.preventDefault(); const [k, i] = at(ev.target.closest('[data-row]'), 'data-row'); runFix(k, i); }
  }, { signal: ac.signal });
  form.addEventListener('change', (ev) => {
    if (!S || !S.alive) return;
    const on = ev.target.closest('[data-on]');
    if (on) { const [k, i] = at(on, 'data-on'); const e = S.days[k].entries[i]; e.on = on.checked; e.ticked = on.checked; refresh(k, i); e.ticked = false; return; }
    const dt = ev.target.closest('[data-pvdate]');
    if (dt) {   // une autre date : le jour peut tomber sur un jour déjà dans le voyage
      const k = +dt.dataset.pvdate; S.days[k].date = dt.value;
      const sec = $(`[data-pvday="${k}"]`, form);
      if (sec) { $('.pv-head', sec).outerHTML = dayHeadHtml(S.days[k], k); sec.style.setProperty('--day', COLORS[pageOf(k) % COLORS.length]); }
    }
  }, { signal: ac.signal });
  $('#modal').addEventListener('close', () => { ac.abort(); if (S) S.alive = false; form.classList.remove('paste-form'); }, { once: true });
}
/* ---------- 4. punaises d'un programme tombées loin (homonyme dans une autre ville) ----------
   Pour chaque journée qui a des lieux venus d'un programme collé (ils ont une heure prévue), on cherche une fois
   leurs noms dans le monde entier : là où ils se regroupent, c'est la bonne ville (Buckingham Palace = Londres).
   Les punaises à plus de 120 km de cette ville sont signalées par un post-it, qui propose de les remettre au bon endroit
   ou de dire que c'est voulu (p.farOk). Résultat gardé dans mv.farcheck.v1 (signature des lieux -> ville). */
const FAR_KEY = 'mv.farcheck.v1';
let farCache = {}; try { farCache = JSON.parse(localStorage.getItem(FAR_KEY)) || {}; } catch (e) { /* vide */ }
const timedOf = (dayId) => placesOfDay(dayId).filter((x) => x.at && Number.isFinite(x.lat));
const farSig = (list) => list.map((x) => norm(x.name)).sort().join('|');
function farPlaces(dayId) {
  const list = timedOf(dayId).filter((x) => !x.farOk);
  const c = farCache[farSig(timedOf(dayId))]; if (!c || !list.length) return [];
  return list.filter((x) => haversine(x, c) > NEAR_M);
}
let farBusy = false;
async function checkFarDays() {
  if (farBusy || !navigator.onLine) return; farBusy = true;
  let found = false;
  try {
    for (const d of trip().days) {
      const list = timedOf(d.id); if (list.length < 2) continue;
      const sig = farSig(list); if (sig in farCache) continue;
      const days = [{ entries: list.map((x) => ({ kind: 'place', text: x.name, queries: queriesFor(x.name) })) }];
      // seulement la recherche dans le monde entier : pas de repli sur les lieux du voyage (ce sont eux qui sont peut-être faux)
      const probes = [];
      for (const e of days[0].entries.slice(0, 6)) { const r = await nominatim('q=' + encodeURIComponent(e.queries[0])); if (r[0]) probes.push(r[0]); }
      const c = clusterCenter(probes);
      farCache[sig] = c && c.n >= 2 ? { lat: c.lat, lon: c.lon } : null;
      try { localStorage.setItem(FAR_KEY, JSON.stringify(farCache)); } catch (e) { /* plein */ }
      if (farPlaces(d.id).length) found = true;
    }
  } catch (e) { /* hors ligne : on réessaiera */ }
  farBusy = false;
  if (found && currentTab === 'plan') renderPlan();
}
async function repairDay(dayId, btn) {
  const d = dayById(dayId); const list = farPlaces(dayId);
  const c = farCache[farSig(timedOf(dayId))]; if (!list.length || !c) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Je les cherche dans la bonne ville…'; }
  let moved = 0, notes = 0;
  try {
    for (const x of list) {
      const g = await locate({ queries: queriesFor(x.name), text: x.name }, c);
      if (g) { Object.assign(x, { lat: g.lat, lon: g.lon, address: g.address, country: g.country, cc: g.cc, city: g.city }); plantedAt[x.id] = Date.now(); moved++; }
      else {   // introuvable dans la bonne ville : une note au crayon, à la même heure
        (d.slots ||= []).push({ id: uid(), at: x.at, text: x.name, kind: 'note', ...(x.note ? { note: x.note } : {}) });
        trip().places = trip().places.filter((y) => y !== x); notes++;
      }
    }
    // les lignes restées en note parce qu'elles étaient cherchées au mauvais endroit : on les retente dans la bonne ville
    for (const x of (d.slots || []).filter((s) => s.kind === 'note').slice()) {
      const g = await locate({ queries: queriesFor(x.text), text: x.text }, c); if (!g) continue;
      const p = { id: uid(), name: x.text, address: g.address, lat: g.lat, lon: g.lon, country: g.country, cc: g.cc, city: g.city,
        dayId, order: 999, duration: 60, note: x.note || '', done: false };
      if (x.at) p.at = x.at;
      trip().places.push(p); plantedAt[p.id] = Date.now(); d.slots = d.slots.filter((s) => s !== x); moved++;
    }
    // tout a une heure prévue : on remet les lieux dans l'ordre des heures, avec des durées jusqu'au suivant
    const all = placesOfDay(dayId);
    if (all.every((x) => x.at)) {
      all.sort((a, b) => parseHHMM(a.at) - parseHHMM(b.at)).forEach((x, i) => (x.order = i));
      all.forEach((x, i) => { const n = all[i + 1]; if (x.duration === 60) x.duration = n ? Math.max(10, parseHHMM(n.at) - parseHHMM(x.at) - Math.round(estimate(x, n, haversine(x, n) < AUTO_WALK_M ? 'foot' : 'train').dur / 60)) : 60; });
    }
    farCache[farSig(timedOf(dayId))] = c;   // la ville reste connue pour cette journée
    try { localStorage.setItem(FAR_KEY, JSON.stringify(farCache)); } catch (e) { /* plein */ }
  } catch (err) { toast('Pas de réseau pour replacer les punaises. Réessayez plus tard.'); }
  renumber(dayId); save(); renderAll();
  const pins = timedOf(dayId).map((x) => [x.lat, x.lon]);
  if (pins.length) map.fitBounds(pins, { padding: [40, 40], paddingBottomRight: [0, sheetPx()], maxZoom: 15 });
  if (moved || notes) toast([moved ? moved + (moved > 1 ? ' punaises replacées' : ' punaise replacée') : '', notes ? notes + (notes > 1 ? ' devenues des notes' : ' devenue une note') : ''].filter(Boolean).join(', ') + '.', 3500);
}
function decorateFar() {
  const el = $('#tab-plan'); if (!el) return;
  trip().days.forEach((d) => {
    const list = farPlaces(d.id); const box = $(`.day[data-day="${d.id}"] .day-body`, el);
    if (!list.length || !box) return;
    const names = list.map((x) => x.name);
    box.insertAdjacentHTML('beforebegin', `<div class="wx-postit far-postit" data-far="${d.id}"><p>${list.length > 1 ? list.length + ' punaises de ce jour sont tombées' : 'Une punaise de ce jour est tombée'} dans une autre ville, qui porte le même nom : ${esc(names.slice(0, 3).join(', '))}${names.length > 3 ? '…' : ''}.</p>
      <div class="row wrap"><button type="button" class="text-link" data-farfix>Les remettre au bon endroit</button><button type="button" class="text-link quiet" data-farok>C'est voulu</button></div></div>`);
    const note = $(`[data-far="${d.id}"]`, el);
    $('[data-farfix]', note).addEventListener('click', (ev) => repairDay(d.id, ev.currentTarget));
    $('[data-farok]', note).addEventListener('click', () => { list.forEach((x) => (x.farOk = true)); save(); renderAll(); });
  });
  checkFarDays();
}
const baseRenderPlanImport = renderPlan;
renderPlan = function () { baseRenderPlanImport(); decorateFar(); };
if (currentTab === 'plan') renderPlan();
Object.assign(window.mvImport, { open, repairDay, farPlaces });
})();
