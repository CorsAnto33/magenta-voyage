'use strict';
/* Infos pratiques sur place : noms locaux à montrer, horaires d'ouverture, météo par jour,
   conseils pour les trains selon le pays, et préparation du voyage pour le hors ligne.
   Services gratuits et sans clé : Overpass (données OpenStreetMap), Nominatim, Open-Meteo.
   Ce fichier s'appuie sur les fonctions de app.js (trip, placesOfDay, fetchJSON, esc…). */
(() => {
  const INFO_KEY = 'mv.info.v1';
  const WX_KEY = 'mv.weather.v1';
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  const loadJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
  const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* plein */ } };
  let infoCache = loadJSON(INFO_KEY);
  let wxCache = loadJSON(WX_KEY);

  /* ---------- petits outils ---------- */
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dateOf = (s) => new Date(s + 'T12:00:00');
  const todayISO = () => iso(new Date());
  const addDays = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return iso(d); };
  const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 86400000);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const svg = (paths) => `<svg class="ic wx-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

  /* ---------- noms locaux ---------- */
  // langue parlée sur place, pour savoir quel nom montrer
  const LOCAL_LANG = {
    CN: ['zh', 'En chinois'], TW: ['zh', 'En chinois'], HK: ['zh', 'En chinois'], MO: ['zh', 'En chinois'], SG: ['zh', 'En chinois'],
    JP: ['ja', 'En japonais'], KR: ['ko', 'En coréen'], TH: ['th', 'En thaï'], VN: ['vi', 'En vietnamien'],
    GB: ['en', 'En anglais'], IE: ['en', 'En anglais'], US: ['en', 'En anglais'], CA: ['en', 'En anglais'], AU: ['en', 'En anglais'], NZ: ['en', 'En anglais'],
    DE: ['de', 'En allemand'], AT: ['de', 'En allemand'], ES: ['es', 'En espagnol'], IT: ['it', 'En italien'], PT: ['pt', 'En portugais'],
    NL: ['nl', 'En néerlandais'], GR: ['el', 'En grec'], RU: ['ru', 'En russe'], IN: ['hi', 'Sur place'], MA: ['ar', 'En arabe'], EG: ['ar', 'En arabe'],
  };
  // pays où l'écriture n'est pas latine : on montre aussi l'adresse dans l'écriture locale, pour un taxi
  const NON_LATIN = new Set(['CN', 'TW', 'HK', 'MO', 'JP', 'KR', 'TH', 'RU', 'GR', 'MA', 'EG', 'IN']);

  function localNames(p, info) {
    const tags = info?.tags || {};
    const [lang, label] = LOCAL_LANG[p.cc] || ['', 'Nom sur place'];
    let local = tags['name:' + lang] || tags.name || p.local || '';
    if (lang === 'zh' && (p.cc === 'TW' || p.cc === 'HK' || p.cc === 'MO')) local = tags['name:zh-Hant'] || local;
    if (lang === 'zh' && p.cc === 'CN') local = tags['name:zh-Hans'] || local;
    // nom local écrit entre parenthèses par la recherche : « Temple du Ciel (天坛) »
    const paren = (p.name.match(/\(([^)]+)\)\s*$/) || [])[1];
    if (!local && paren) local = paren;
    const reading = lang === 'zh' ? tags['name:zh-Latn-pinyin'] || tags['name:zh_pinyin'] || ''
      : lang === 'ja' ? tags['name:ja-Latn'] || tags['name:ja_rm'] || tags['name:ja-Hira'] || ''
      : lang === 'ko' ? tags['name:ko-Latn'] || '' : '';
    const same = !local || norm(local) === norm(p.name) || norm(local) === norm(p.name.replace(/\s*\(.*\)\s*$/, ''));
    return { local: same && !paren ? '' : local, label, reading, address: info?.localAddress || '' };
  }

  /* ---------- recherche du lieu dans OpenStreetMap (Overpass) ---------- */
  async function overpass(q) {
    let lastErr;
    for (const url of OVERPASS) {
      const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 25000);
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctrl.signal,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } catch (e) { lastErr = e; } finally { clearTimeout(tm); }
    }
    throw lastErr;
  }
  function nameScore(p, tags) {
    const wanted = [p.name, p.name.replace(/\s*\(.*\)\s*$/, ''), (p.name.match(/\(([^)]+)\)/) || [])[1], p.local].map(norm).filter(Boolean);
    let best = 0;
    for (const [k, v] of Object.entries(tags)) {
      if (!/^(name|official_name|alt_name|old_name|int_name)(:|$)/.test(k)) continue;
      const n = norm(v); if (!n) continue;
      for (const w of wanted) {
        if (n === w) best = Math.max(best, 100);
        else if (n.includes(w) || w.includes(n)) best = Math.max(best, 70);
        else {
          const a = new Set(w.split(' ').filter((x) => x.length > 2)), b = n.split(' ').filter((x) => x.length > 2);
          if (a.size && b.length) best = Math.max(best, Math.round(50 * b.filter((x) => a.has(x)).length / Math.max(a.size, b.length)));
        }
      }
    }
    return best;
  }
  function pickElement(p, elements) {
    let best = null, bestScore = -1;
    for (const e of elements) {
      const t = e.tags || {}; if (!t.name) continue;
      const c = e.center || (e.lat != null ? { lat: e.lat, lon: e.lon } : null);
      const dist = e.type === 'area' ? 0 : c ? haversine(p, { lat: c.lat, lon: c.lon }) : 200;
      const ns = nameScore(p, t);
      const sight = t.tourism || t.historic || t.amenity === 'place_of_worship' || t.leisure === 'park';
      if (ns < 40 && !(sight && dist < 60) && !(sight && e.type === 'area')) continue;
      const score = ns + (sight ? 15 : 0) + (t.opening_hours ? 8 : 0) + (t.wikidata ? 5 : 0) - dist / 8;
      if (score > bestScore) { best = e; bestScore = score; }
    }
    return best;
  }
  const infoKey = (p) => p.osm || (p.lat.toFixed(4) + ',' + p.lon.toFixed(4) + ':' + norm(p.name).slice(0, 40));
  const pending = {};
  /** Infos OSM d'un lieu (noms, horaires, site web), gardées 30 jours. */
  function infoFor(p, force) {
    const key = infoKey(p); const old = infoCache[key];
    if (!force && old && (Date.now() - old.t < 30 * 86400000 || !navigator.onLine)) return Promise.resolve(old);
    return (pending[key] ||= (async () => {
      try {
        const [type, id] = (p.osm || '').split('/');
        const near = `nwr(around:120,${p.lat},${p.lon})[name][~"^(tourism|historic|amenity|leisure|building|shop|man_made|railway|public_transport)$"~"."];`;
        const q = `[out:json][timeout:20];(${type && id ? `${type}(${id});` : ''}${near});out tags center 60;` +
          `is_in(${p.lat},${p.lon})->.a;area.a[name][~"^(tourism|historic|leisure|amenity|landuse)$"~"."];out tags 10;`;
        const j = await overpass(q);
        let el = null;
        if (type && id) el = (j.elements || []).find((e) => e.type === type && String(e.id) === id && e.tags?.name);
        el ||= pickElement(p, j.elements || []);
        const out = { t: Date.now(), tags: el ? el.tags : {}, found: !!el };
        // adresse dans l'écriture locale (Chine, Japon…), à montrer à un chauffeur
        const lang = (LOCAL_LANG[p.cc] || [])[0];
        if (NON_LATIN.has(p.cc) && lang) {
          try {
            const r = await fetchJSON(NOMINATIM + 'reverse?format=jsonv2&zoom=18&accept-language=' + lang + '&lat=' + p.lat + '&lon=' + p.lon, 12000);
            const parts = (r.display_name || '').split(',').map((x) => x.trim()).filter((x) => x && !/^\d{3,}[\d-]*$/.test(x));
            parts.pop(); // le pays
            out.localAddress = /^(zh|ja|ko)$/.test(lang) ? parts.reverse().join('') : parts.join(', ');
          } catch (e) { /* l'adresse locale est un plus */ }
        }
        infoCache[key] = out;
        const keys = Object.keys(infoCache); if (keys.length > 600) delete infoCache[keys[0]];
        saveJSON(INFO_KEY, infoCache);
        return out;
      } finally { delete pending[key]; }
    })());
  }
  const cachedInfo = (p) => infoCache[infoKey(p)];
  // file d'attente polie pour Overpass (un lieu à la fois)
  let queue = Promise.resolve();
  const queued = (p) => (queue = queue.then(() => infoFor(p)).catch(() => null), queue);

  /* ---------- horaires d'ouverture (format OpenStreetMap opening_hours) ---------- */
  const WD = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const WD_FR = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  /** Analyse les cas courants ; renvoie null si le texte est trop complexe (on l'affiche alors tel quel). */
  function parseOH(raw) {
    if (!raw) return null;
    let s = raw.replace(/"[^"]*"/g, '').replace(/\s+/g, ' ').trim();
    if (s === '24/7') return [{ days: null, months: null, times: [[0, 1440]] }];
    const rules = [];
    const chunks = s.split(/\s*;\s*|\s*\|\|\s*/).filter(Boolean);
    // une virgule suivie d'un jour commence une règle supplémentaire : « Mo-Fr 09:00-17:00, Sa 10:00-12:00 »
    const split = [];
    for (const c of chunks) {
      const parts = c.split(/(?<=\d{2}:\d{2}\+?|\boff|\bclosed),\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)/);
      parts.forEach((x, i) => split.push({ text: x.trim(), add: i > 0 }));
    }
    const M = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
    const D = '(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)';
    for (const { text, add } of split) {
      let rest = text; let months = null; let days = null;
      const mm = rest.match(new RegExp(`^(${M}(?: ?\\d{1,2})?(?:-${M}?(?: ?\\d{1,2})?)?(?:, ?${M}(?: ?\\d{1,2})?(?:-${M}?(?: ?\\d{1,2})?)?)*):? ?`));
      if (mm) {
        months = mm[1].split(/, ?/).map((r) => {
          const [a, b] = r.split('-');
          const pa = a.match(new RegExp(`(${M}) ?(\\d{1,2})?`));
          const pb = b ? b.match(new RegExp(`(${M})? ?(\\d{1,2})?`)) : null;
          const from = (MON.indexOf(pa[1]) + 1) * 100 + (+pa[2] || 1);
          const toMonth = pb ? (pb[1] ? MON.indexOf(pb[1]) + 1 : MON.indexOf(pa[1]) + 1) : MON.indexOf(pa[1]) + 1;
          const to = toMonth * 100 + (pb && pb[2] ? +pb[2] : 31);
          return [from, to];
        });
        rest = rest.slice(mm[0].length);
      }
      const dm = rest.match(new RegExp(`^(${D}(?:\\[[^\\]]*\\])?(?:-${D})?(?:, ?${D}(?:\\[[^\\]]*\\])?(?:-${D})?)*)(?: |$)`));
      if (dm) {
        if (/\[/.test(dm[1])) return null; // « le 1er lundi du mois » : trop fin, on affiche le texte brut
        const set = new Set();
        dm[1].split(/, ?/).forEach((r) => {
          const [a, b] = r.split('-');
          if (a === 'PH' || a === 'SH') return;
          const ia = WD.indexOf(a), ib = b ? WD.indexOf(b) : ia;
          for (let i = ia, n = 0; n < 7; i = (i + 1) % 7, n++) { set.add(i); if (i === ib) break; }
        });
        if (!set.size) continue; // règle uniquement pour les jours fériés : ignorée
        days = set;
        rest = rest.slice(dm[0].length);
      }
      rest = rest.trim();
      let times;
      if (/^(off|closed)$/i.test(rest)) times = [];
      else if (!rest || /^open$/i.test(rest)) times = [[0, 1440]];
      else {
        const ranges = rest.split(/, ?/);
        times = [];
        for (const r of ranges) {
          const tm = r.match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\+?$/);
          if (!tm) return null; // lever du soleil, « +»… : texte brut
          let a = toMin(tm[1]), b = toMin(tm[2]); if (b <= a) b += 1440;
          times.push([a, b]);
        }
      }
      rules.push({ days, months, times, add });
    }
    return rules.length ? rules : null;
  }
  /** Horaires d'un jour donné : [[début, fin]…], [] si fermé, null si inconnu. */
  function hoursOn(rules, isoDate) {
    if (!rules) return null;
    const d = dateOf(isoDate); const wd = (d.getDay() + 6) % 7; const md = (d.getMonth() + 1) * 100 + d.getDate();
    let res = null;
    for (const r of rules) {
      if (r.months && !r.months.some(([a, b]) => a <= b ? md >= a && md <= b : md >= a || md <= b)) continue;
      if (r.days && !r.days.has(wd)) continue;
      res = r.add && res ? [...res, ...r.times] : [...r.times];
    }
    return res || [];
  }
  const fmtH = (m) => m === 1440 ? 'minuit' : frHour(m);
  const fmtRanges = (t) => t.length ? t.map(([a, b]) => b - a >= 1440 ? '24 h sur 24' : fmtH(a) + ' à ' + fmtH(b)).join(' et ') : 'fermé';
  /** Semaine type, en phrases : « Lundi : fermé. Du mardi au dimanche : 9 h à 17 h. » */
  function weekText(rules, refISO) {
    const ref = dateOf(refISO); const monday = new Date(ref); monday.setDate(ref.getDate() - ((ref.getDay() + 6) % 7));
    const week = WD.map((_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return fmtRanges(hoursOn(rules, iso(d))); });
    const groups = [];
    week.forEach((txt, i) => { const g = groups[groups.length - 1]; if (g && g.txt === txt) g.to = i; else groups.push({ from: i, to: i, txt }); });
    if (groups.length === 1) return 'Tous les jours : ' + groups[0].txt + '.';
    return groups.map((g) => {
      const who = g.from === g.to ? WD_FR[g.from] : g.to === g.from + 1 ? WD_FR[g.from] + ' et ' + WD_FR[g.to] : 'du ' + WD_FR[g.from] + ' au ' + WD_FR[g.to];
      return who.charAt(0).toUpperCase() + who.slice(1) + ' : ' + g.txt + '.';
    }).join(' ');
  }
  /** Ce que l'horaire dit pour une visite : null si tout va bien ou si on ne sait pas. */
  function visitWarning(rules, isoDate, arrival, duration) {
    const t = hoursOn(rules, isoDate);
    if (t === null) return null;
    if (!t.length) return { level: 'closed', text: 'Fermé ce jour-là' };
    const inside = t.find(([a, b]) => arrival >= a && arrival < b);
    if (!inside) {
      const next = t.find(([a]) => a > arrival);
      if (next) return { level: 'warn', text: 'Ouvre à ' + fmtH(next[0]) + ', vous arrivez avant' };
      return { level: 'closed', text: 'Ferme à ' + fmtH(t[t.length - 1][1]) + ', vous arrivez après' };
    }
    if (duration && arrival + duration > inside[1]) return { level: 'warn', text: 'Ferme à ' + fmtH(inside[1]) + ', la visite sera écourtée' };
    return null;
  }
  // date de référence pour l'affichage des horaires : le jour prévu, sinon aujourd'hui
  const refDate = (p) => { const d = p.dayId && dayById(p.dayId); return d && d.date ? d.date : todayISO(); };

  /* ---------- fiche du lieu ---------- */
  function placeInfoHtml(p, info) {
    const n = localNames(p, info);
    const tags = info?.tags || {};
    let html = '';
    if (n.local) {
      html += `<div class="local-name can-copy" lang="${esc((LOCAL_LANG[p.cc] || [''])[0])}">
        <span class="lbl">${esc(n.label)}</span><span class="big">${esc(n.local)}</span>${n.reading ? `<span class="reading">${esc(n.reading)}</span>` : ''}
        <button type="button" class="text-link" data-showbig>Montrer en grand</button></div>`;
    }
    const oh = tags.opening_hours;
    if (oh) {
      const rules = parseOH(oh); const ref = refDate(p); const d = p.dayId && dayById(p.dayId);
      const dayLine = rules && d && d.date ? (() => { const t = hoursOn(rules, d.date); return t.length ? `Le ${esc(fmtDate(d.date))}, ouvert ${esc(fmtRanges(t))}.` : `<b class="closed">Fermé le ${esc(fmtDate(d.date))}</b>, pensez à changer de jour.`; })() : '';
      html += `<div class="hours"><span class="lbl">Horaires</span>
        ${dayLine ? `<p>${dayLine}</p>` : ''}
        <p class="muted">${rules ? esc(weekText(rules, ref)) : esc(oh)}</p>
        <p class="src">D'après OpenStreetMap. À vérifier sur le site officiel avant d'y aller${tags.website || tags['contact:website'] ? ` : <a href="${esc(tags.website || tags['contact:website'])}" target="_blank" rel="noopener">site du lieu</a>` : ''}.</p></div>`;
    } else if (info) {
      html += `<div class="hours"><span class="lbl">Horaires</span><p class="muted">Pas d'horaires connus pour ce lieu.${tags.website || tags['contact:website'] ? ` Voir le <a href="${esc(tags.website || tags['contact:website'])}" target="_blank" rel="noopener">site du lieu</a>.` : ''}</p></div>`;
    }
    if (tags.fee === 'no') html += '<p class="muted fee">Entrée gratuite.</p>';
    return html;
  }
  function showBig(p, n) {
    const ov = document.createElement('div');
    ov.className = 'big-name';
    ov.setAttribute('role', 'dialog');
    ov.innerHTML = `<div class="big-inner" lang="${esc((LOCAL_LANG[p.cc] || [''])[0])}">
      <p class="big-local${n.local.length > 9 ? ' long' : ''}">${esc(n.local)}</p>${n.reading ? `<p class="big-reading">${esc(n.reading)}</p>` : ''}
      ${n.address ? `<p class="big-address can-copy">${esc(n.address)}</p>` : ''}
      ${p.name !== n.local ? `<p class="big-fr">${esc(p.name)}</p>` : ''}
      <button type="button" class="btn light">Fermer</button></div>`;
    ov.addEventListener('click', () => ov.remove());
    ($('#modal').open ? $('#modal') : document.body).appendChild(ov);
  }
  /** « Montrer au taxi » : l'hôtel écrit en grand, dans l'écriture du pays (nom et adresse locaux si on les trouve). */
  async function showTaxi(s) {
    const near = trip().places.filter((p) => p.cc && isFinite(p.lat)).sort((a, b) => haversine(a, s) - haversine(b, s))[0];
    const p = { ...s, cc: s.cc || near?.cc || '' };
    let info = null; if (isFinite(p.lat)) try { info = await infoFor(p); } catch (e) { /* hors ligne : le nom suffit */ }
    const n = localNames(p, info);
    showBig(p, { local: n.local || p.name, reading: n.reading, address: n.address || p.address || '' });
  }
  async function fillPlace(box, p) {
    if (!box) return;
    const paint = (info) => {
      box.innerHTML = placeInfoHtml(p, info);
      box.querySelector('[data-showbig]')?.addEventListener('click', () => showBig(p, localNames(p, info)));
    };
    const c = cachedInfo(p);
    paint(c);
    if (c && Date.now() - c.t < 30 * 86400000) return;
    if (!c) box.insertAdjacentHTML('beforeend', '<p class="muted loading">Recherche des horaires…</p>');
    try { const info = await infoFor(p); if (box.isConnected) paint(info); }
    catch (e) { if (box.isConnected) { box.querySelector('.loading')?.remove(); } }
  }

  /* ---------- alertes dans le planning ---------- */
  // un autre jour du voyage (pas encore passé) où le lieu est ouvert, le plus proche du jour prévu
  function openDay(rules, d) {
    const today = todayISO();
    return trip().days.filter((x) => x.id !== d.id && x.date && x.date >= today && hoursOn(rules, x.date)?.length)
      .sort((a, b) => Math.abs(daysBetween(d.date, a.date)) - Math.abs(daysBetween(d.date, b.date)))[0] || null;
  }
  function checkDay(el, d, list, arrivals) {
    if (!d.date) return;
    list.forEach((p) => {
      const row = el.querySelector(`.place[data-pid="${p.id}"] .info`); if (!row) return;
      const show = (info) => {
        row.querySelectorAll('.oh-warn, .oh-line').forEach((x) => x.remove());
        const rules = info?.tags?.opening_hours && parseOH(info.tags.opening_hours);
        if (!rules) return;
        const t = hoursOn(rules, d.date);
        if (t && !t.length) {
          // fermé toute la journée : on dit quel autre jour du voyage il est ouvert
          const alt = openDay(rules, d);
          row.insertAdjacentHTML('beforeend', `<div class="oh-warn closed">Fermé le ${esc(WD_FR[(dateOf(d.date).getDay() + 6) % 7])}.${alt
            ? ` <button type="button" class="text-link oh-move" data-ohmove="${esc(alt.id)}" title="Ouvert ce jour-là">Mettre au ${esc(fmtDate(alt.date))}</button>` : ''}</div>`);
          row.querySelector('[data-ohmove]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            movePlaceToDay(p, alt.id); toast(p.name + ' déplacé au ' + fmtDate(alt.date));
          });
          return;
        }
        const w = visitWarning(rules, d.date, arrivals[p.id], p.duration || 0);
        if (w) row.insertAdjacentHTML('beforeend', `<div class="oh-warn ${w.level}">${esc(w.text)}</div>`);
        else if (t?.length) row.insertAdjacentHTML('beforeend', `<div class="oh-line">ouvert ${esc(t.map(([a, b]) => b - a >= 1440 ? '24\u00a0h sur\u00a024' : fmtH(a) + '\u00a0–\u00a0' + fmtH(b)).join(', '))}</div>`);
      };
      const c = cachedInfo(p);
      if (c) show(c);
      if (!c || Date.now() - c.t > 30 * 86400000) queued(p).then((info) => { if (row.isConnected && info) show(info); });
    });
  }

  /* ---------- météo ---------- */
  const WX = [
    [[0], 'ciel dégagé', 'sun'], [[1], 'plutôt beau', 'sun'], [[2], 'quelques nuages', 'part'], [[3], 'couvert', 'cloud'],
    [[45, 48], 'brouillard', 'fog'], [[51, 53, 55], 'bruine', 'rain'], [[56, 57], 'bruine verglaçante', 'rain'],
    [[61], 'pluie faible', 'rain'], [[63], 'pluie', 'rain'], [[65], 'forte pluie', 'rain'], [[66, 67], 'pluie verglaçante', 'rain'],
    [[71, 73, 75, 77], 'neige', 'snow'], [[80, 81], 'averses', 'rain'], [[82], 'fortes averses', 'rain'], [[85, 86], 'averses de neige', 'snow'],
    [[95], 'orage', 'storm'], [[96, 99], 'orage et grêle', 'storm'],
  ];
  const ICONS = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
    part: '<path d="M8 5.5v1.2M3.5 10H5M4.8 6.3l.9.9M11.5 6.3l-.8.8"/><path d="M5.6 11.4A3 3 0 0 1 11 9"/><path d="M8 19h9a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 8 19Z"/>',
    cloud: '<path d="M7 18h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 18Z"/>',
    rain: '<path d="M7 14h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 14Z"/><path d="M9 17l-1 3M13 17l-1 3M17 17l-1 3"/>',
    snow: '<path d="M7 14h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 14Z"/><path d="M9 18v.1M13 19v.1M17 18v.1M11 21v.1M15 21v.1"/>',
    storm: '<path d="M7 14h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 14Z"/><path d="m12 14-2 4h3l-2 4"/>',
    fog: '<path d="M4 9h16M6 13h12M4 17h16"/>',
  };
  const wxDesc = (code) => WX.find(([c]) => c.includes(code)) || [null, 'temps variable', 'cloud'];
  const wxLoc = (d) => { const l = placesOfDay(d.id); const t = trip(); const p = l[0] || t.places.find((x) => x.dayId) || t.places[0]; return p ? { lat: +p.lat.toFixed(2), lon: +p.lon.toFixed(2) } : null; };
  const locKey = (l) => l.lat.toFixed(2) + ',' + l.lon.toFixed(2);
  const wxPending = {};
  async function forecast(loc) {
    const key = 'f:' + locKey(loc); const old = wxCache[key];
    if (old && (Date.now() - old.t < 3 * 3600000 || !navigator.onLine)) return old;
    return (wxPending[key] ||= (async () => {
      try {
        const j = await fetchJSON(`https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=16`, 15000);
        const days = {};
        (j.daily?.time || []).forEach((t, i) => { days[t] = { code: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max?.[i] }; });
        const out = { t: Date.now(), days }; wxCache[key] = out; pruneWx(); saveJSON(WX_KEY, wxCache); return out;
      } catch (e) { if (old) return old; throw e; } finally { delete wxPending[key]; }
    })());
  }
  // au-delà de 16 jours : le temps des 3 dernières années aux mêmes dates
  async function normals(loc, from, to) {
    const key = 'n:' + locKey(loc) + ':' + from.slice(5) + ':' + to.slice(5); const old = wxCache[key];
    if (old) return old;
    return (wxPending[key] ||= (async () => {
      try {
        const y = new Date().getFullYear(); const days = {};
        await Promise.all([1, 2, 3].map(async (back) => {
          const shift = (s) => (+s.slice(0, 4) - back) + s.slice(4);
          let a = shift(from), b = shift(to);
          if (b >= todayISO()) { a = (+a.slice(0, 4) - 1) + a.slice(4); b = (+b.slice(0, 4) - 1) + b.slice(4); }
          const j = await fetchJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${loc.lat}&longitude=${loc.lon}&start_date=${a}&end_date=${b}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`, 20000);
          (j.daily?.time || []).forEach((t, i) => {
            const k = t.slice(5); const r = (days[k] ||= { max: 0, min: 0, wet: 0, n: 0 });
            if (j.daily.temperature_2m_max[i] == null) return;
            r.max += j.daily.temperature_2m_max[i]; r.min += j.daily.temperature_2m_min[i]; r.wet += (j.daily.precipitation_sum[i] || 0) >= 1 ? 1 : 0; r.n++;
          });
        }));
        const out = { t: Date.now(), y, days }; wxCache[key] = out; pruneWx(); saveJSON(WX_KEY, wxCache); return out;
      } finally { delete wxPending[key]; }
    })());
  }
  function pruneWx() { const k = Object.keys(wxCache); for (let i = 0; i < k.length - 60; i++) delete wxCache[k[i]]; }
  // lieux en plein air, d'après OpenStreetMap (les musées, gares, marchés couverts… restent à l'abri)
  function outdoor(tags) {
    if (!tags) return false;
    return /^(park|garden|nature_reserve|common|beach_resort)$/.test(tags.leisure || '') ||
      /^(viewpoint|zoo|theme_park|picnic_site|camp_site)$/.test(tags.tourism || '') ||
      /^(beach|peak|wood|cliff|water|bay)$/.test(tags.natural || '') ||
      (tags.amenity === 'marketplace' && tags.covered === 'no');
  }
  const isWet = (w) => !!w && (w.rain != null ? w.rain >= 60 : /rain|storm|snow/.test(wxDesc(w.code)[2]));
  const isDry = (w) => !!w && (w.rain != null ? w.rain < 35 : !/rain|storm|snow/.test(wxDesc(w.code)[2]));
  const upper = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const listFr = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' et ' + a[a.length - 1];
  /** Jour de pluie avec des lieux en plein air : un post-it propose un jour sec du voyage. */
  async function rainNote(el, d, byDay) {
    const box = el.querySelector(`[data-wx="${d.id}"]`); const w = byDay[d.id];
    if (!box || !isWet(w)) return;
    const list = placesOfDay(d.id); if (!list.length) return;
    const infos = await Promise.all(list.map((p) => cachedInfo(p) || queued(p)));
    const out = list.filter((p, i) => outdoor(infos[i]?.tags));
    if (!out.length || !box.isConnected) return;
    const dry = trip().days.filter((x) => x.id !== d.id && isDry(byDay[x.id]))
      .sort((a, b) => (byDay[a.id].rain ?? 0) - (byDay[b.id].rain ?? 0) || Math.abs(daysBetween(d.date, a.date)) - Math.abs(daysBetween(d.date, b.date)))[0];
    const names = listFr(out.map((p) => p.name));
    const txt = dry
      ? `Pluie annoncée ce jour-là. ${names} ${out.length > 1 ? 'seront plus agréables' : 'sera plus agréable'} le ${fmtDate(dry.date)}, annoncé sec.`
      : `Pluie annoncée ce jour-là. Un parapluie pour ${names}, et les visites à l'abri aux heures les plus mouillées.`;
    box.querySelector('.wx-postit')?.remove();
    box.insertAdjacentHTML('beforeend', `<div class="wx-postit"><p>${esc(txt)}</p>${dry ? `<button type="button" class="text-link" data-wxmove>Y ${out.length > 1 ? 'mettre ces visites' : 'mettre la visite'}</button>` : ''}</div>`);
    box.querySelector('[data-wxmove]')?.addEventListener('click', () => {
      out.forEach((p) => movePlaceToDay(p, dry.id));
      toast(upper(names) + (out.length > 1 ? ' déplacés' : ' déplacé') + ' au ' + fmtDate(dry.date));
    });
  }
  function fillWeather(el) {
    const t = trip(); const today = todayISO();
    const far = {}; // dates lointaines regroupées par lieu
    const near = [];
    t.days.forEach((d) => {
      const box = el.querySelector(`[data-wx="${d.id}"]`); if (!box || !d.date || d.date < today) return;
      const loc = wxLoc(d); if (!loc) return;
      if (daysBetween(today, d.date) <= 15) {
        near.push(forecast(loc).then((f) => {
          const w = f.days[d.date]; if (!w) return null;
          if (box.isConnected) {
            const [, txt, ic] = wxDesc(w.code);
            box.innerHTML = `${svg(ICONS[ic])}<span>${esc(upper(txt))}, ${Math.round(w.min)}° à ${Math.round(w.max)}°${w.rain >= 30 ? ', pluie ' + w.rain + ' %' : ''}</span>`;
            box.title = 'Prévision Open-Meteo';
          }
          return [d.id, w];
        }).catch(() => null));
      } else (far[locKey(loc)] ||= { loc, items: [] }).items.push({ d, box });
    });
    // une fois toutes les prévisions là : conseils pour les jours de pluie
    if (near.length) Promise.all(near).then((r) => {
      const byDay = Object.fromEntries(r.filter(Boolean));
      t.days.forEach((d) => rainNote(el, d, byDay).catch(() => {}));
    });
    Object.values(far).forEach(({ loc, items }) => {
      const dates = items.map((x) => x.d.date).sort();
      const from = dates[0]; const to = daysBetween(from, dates[dates.length - 1]) > 60 ? addDays(from, 60) : dates[dates.length - 1];
      normals(loc, from, to).then((n) => items.forEach(({ d, box }) => {
        const r = n.days[d.date.slice(5)]; if (!r || !r.n || !box.isConnected) return;
        const wet = r.wet / r.n;
        box.innerHTML = `${svg(ICONS[wet >= 0.5 ? 'rain' : wet > 0 ? 'part' : 'sun'])}<span>D'habitude ${Math.round(r.min / r.n)}° à ${Math.round(r.max / r.n)}°, ${r.wet ? 'pluie ' + r.wet + ' année' + (r.wet > 1 ? 's' : '') + ' sur ' + r.n : 'sec les ' + r.n + ' dernières années'}</span>`;
        box.title = 'Météo des années passées à cette date (Open-Meteo). La prévision arrive 16 jours avant.';
      })).catch(() => {});
    });
  }

  /* ---------- trains, selon le pays ---------- */
  const TRAINS = {
    JP: { title: 'Les trains au Japon', items: [
      'Les Shinkansen partent à l\'heure exacte. Les billets s\'achètent aux distributeurs des gares JR (menu en anglais), ou sur l\'appli smartEX pour la ligne Tokyo, Kyoto, Osaka, Hiroshima.',
      'Le pass JR national coûte 53 000 ¥ pour 7 jours (84 000 ¥ pour 14 jours) depuis le 1er octobre 2026. Il n\'est rentable qu\'avec plusieurs longs trajets : un aller simple Tokyo–Kyoto coûte environ 14 000 ¥. Comparez avant d\'acheter.',
      'Pour le métro, les bus et les trains de ville, une carte Suica ou ICOCA suffit (Suica peut aussi aller dans le portefeuille de l\'iPhone). On la recharge en liquide aux machines.',
      'Grosse valise sur le Shinkansen Tokyo–Osaka (plus de 160 cm en additionnant les trois côtés) : il faut réserver une place avec espace bagages.',
    ] },
    CN: { title: 'Les trains en Chine', items: [
      'Les billets ouvrent 15 jours avant le départ, sur le site ou l\'appli 12306 (en anglais) ou sur Trip.com. Il faut le numéro du passeport avec lequel on voyagera.',
      'Créez le compte 12306 avant de partir : la vérification du passeport peut prendre quelques jours.',
      'Le billet est électronique : on passe avec le passeport, par la file manuelle (les portiques automatiques sont pour les cartes d\'identité chinoises).',
      'Arrivez 45 min à 1 h avant le départ : contrôle de sécurité à l\'entrée de la gare, puis contrôle du passeport. L\'embarquement ferme quelques minutes avant le départ.',
      'Les grandes villes ont plusieurs gares (Pékin Sud, Pékin Ouest…) : vérifiez le nom exact sur le billet. Autour du Nouvel An chinois, du 1er mai et du 1er octobre, les billets partent en quelques minutes.',
    ] },
    GB: { title: 'Les trains au Royaume-Uni', items: [
      'Pour entrer au Royaume-Uni, il faut un passeport (la carte d\'identité ne suffit plus) et une autorisation ETA, à demander sur l\'appli officielle UK ETA ou sur gov.uk, environ 20 £.',
      'Eurostar : présentez-vous au moins 1 h avant le départ, les contrôles de passeport des deux pays se font avant de monter.',
      'À Londres, pas besoin de ticket : on passe sa carte bancaire sans contact ou son téléphone aux portiques du métro, des bus et de l\'Elizabeth line, à l\'entrée et à la sortie. Le prix par jour est plafonné.',
      'Hors de Londres, les billets « Advance » (sur National Rail ou Trainline) sont bien moins chers, mais valables seulement pour le train choisi.',
    ] },
  };
  function fillTrains(box) {
    if (!box) return;
    const ccs = [...new Set(trip().places.map((p) => p.cc).filter((c) => TRAINS[c]))];
    box.innerHTML = ccs.map((c) => `<details class="train-tips"><summary>${esc(TRAINS[c].title)}</summary>
      <ul>${TRAINS[c].items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`).join('');
  }

  /* ---------- hors ligne ---------- */
  const tileXY = (lat, lon, z) => {
    const n = 2 ** z; const x = Math.floor((lon + 180) / 360 * n);
    const r = lat * Math.PI / 180; const y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
    return [Math.max(0, Math.min(n - 1, x)), Math.max(0, Math.min(n - 1, y))];
  };
  function tilesInBox(s, w, n, e, z, out) {
    const [x1, y1] = tileXY(n, w, z), [x2, y2] = tileXY(s, e, z);
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) out.add(`${z}/${x}/${y}`);
  }
  // autour de chaque lieu : le quartier (environ 600 m) en détail, et la ville en moins détaillé
  function tripTiles(places) {
    const set = new Set();
    places.forEach((p) => {
      const dLat = 0.0055, dLon = 0.0055 / Math.cos(p.lat * Math.PI / 180);
      for (let z = 13; z <= 17; z++) tilesInBox(p.lat - dLat, p.lon - dLon, p.lat + dLat, p.lon + dLon, z, set);
      for (let z = 10; z <= 12; z++) tilesInBox(p.lat - dLat * 8, p.lon - dLon * 8, p.lat + dLat * 8, p.lon + dLon * 8, z, set);
    });
    return set;
  }
  function viewTiles() {
    const b = map.getBounds(); const z0 = Math.max(3, map.getZoom()); const set = new Set();
    for (let z = z0; z <= Math.min(17, z0 + 3); z++) tilesInBox(b.getSouth(), b.getWest(), b.getNorth(), b.getEast(), z, set);
    return set;
  }
  // vue satellite choisie : on garde aussi les photos du ciel et leurs noms de rues (environ trois fois plus lourd)
  const satOn = () => localStorage.getItem('mv.layer') === 'Satellite';
  const tileMb = (n) => Math.max(1, Math.round(n * (satOn() ? 0.07 : 0.025)));
  const satNote = () => (satOn() ? ', vue satellite comprise' : '');
  async function getTile(url) {
    try { await fetch(url, { mode: 'cors' }); } catch (e) { await fetch(url, { mode: 'no-cors' }); }
  }
  async function fetchTile(t) {
    const [z, x, y] = t.split('/');
    await getTile(OSM_URL.replace('{z}/{x}/{y}', t));
    if (satOn()) await Promise.all(SAT_URLS.map((u) => getTile(u.replace('{z}', z).replace('{y}', y).replace('{x}', x))));
  }
  let offlineRun = null;
  async function runPool(items, worker, onStep, width = 2) {
    let i = 0, done = 0, failed = 0;
    await Promise.all(Array.from({ length: width }, async () => {
      while (i < items.length && offlineRun && !offlineRun.stop) {
        const it = items[i++];
        try { await worker(it); } catch (e) { failed++; }
        done++; onStep(done, failed);
      }
    }));
    return { done, failed };
  }
  const MAX_VIEW_TILES = 500;
  // « ce téléphone » ou « cet ordinateur » selon l'écran (même seuil que le bureau, desktop.js)
  const ici = () => (matchMedia('(min-width: 900px)').matches ? 'cet ordinateur' : 'ce téléphone');
  // voyages déjà gardés sur ce téléphone : { [id du voyage]: { at, sig } }
  const OFF_KEY = 'mv.offline.v1';
  const offDone = loadJSON(OFF_KEY);
  // empreinte des lieux : si on en ajoute ou en déplace un, il faudra les garder à nouveau
  const placesSig = (t) => t.places.map((p) => p.lat.toFixed(3) + ',' + p.lon.toFixed(3)).sort().join(';');
  /** Lance un téléchargement (un seul à la fois) ; un second appel l'arrête. */
  async function runOffline(job, say) {
    if (offlineRun) { offlineRun.stop = true; return null; }
    if (!navigator.onLine) { say('Pas de réseau pour le moment. Réessayez avec le wifi.'); return null; }
    offlineRun = { stop: false };
    navigator.storage?.persist?.().catch(() => {});
    refreshOfflineUI();
    try { return await job(); }
    finally {
      const stopped = offlineRun.stop; offlineRun = null;
      refreshOfflineUI();
      if (stopped) say('Arrêté. Ce qui est déjà téléchargé reste disponible.');
    }
  }
  // carte autour des lieux, puis photos, horaires, noms locaux et météo de chaque lieu
  async function prepareTrip(say) {
    const t = trip(); const list = [...tripTiles(t.places)];
    const r = await runPool(list, fetchTile, (n) => { if (n % 10 === 0 || n === list.length) say(`Carte : ${n} sur ${list.length}…`); });
    if (offlineRun.stop) return;
    const places = t.places;
    await runPool(places, async (p) => {
      await infoFor(p).catch(() => null);
      const ph = await photosFor(p);
      const imgs = [ph.wiki?.img, ...(ph.photos || []).slice(0, 6).map((x) => x.src), ...(ph.street || []).slice(0, 3).map((x) => x.big || x.small)].filter(Boolean);
      await Promise.all(imgs.map((u) => fetch(u, { mode: 'no-cors' }).catch(() => null)));
    }, (n) => say(`Photos, horaires et noms : ${n} lieux sur ${places.length}…`), 1);
    if (offlineRun.stop) return;
    await Promise.all(t.days.map((d) => { const l = wxLoc(d); return l && d.date ? forecast(l).catch(() => {}) : null; }));
    if (r.failed <= r.done * 0.2) { offDone[t.id] = { at: todayISO(), sig: placesSig(t) }; saveJSON(OFF_KEY, offDone); }
    lastSay = `C'est prêt : ${r.done - r.failed} morceaux de carte et ${places.length} lieux gardés sur ${ici()}.` + (r.failed ? ` ${r.failed} morceaux n'ont pas pu se charger, relancez plus tard pour les compléter.` : '');
    return true;
  }
  let lastSay = '';
  const sayAll = (txt) => { lastSay = txt; $$('.off-status').forEach((x) => { x.textContent = txt; }); };
  function refreshOfflineUI() {
    const b = $('#offlineBox'); if (b) fillOffline(b);
    const n = $('#offlineNote'); if (n) fillOfflineNote(n);
  }
  function fillOffline(box) {
    if (!box) return;
    const t = trip(); const tiles = tripTiles(t.places);
    const mb = tileMb(tiles.size);
    const done = offDone[t.id]; const fresh = done && done.sig === placesSig(t);
    box.innerHTML = `<h3>Hors ligne</h3>
      <p class="muted">Avant de partir, avec le wifi : l'app garde la carte autour de chaque lieu du voyage, les photos, les horaires et les noms locaux. Le planning, lui, est toujours sur le téléphone. Utile dans le métro, l'avion, et en Chine où beaucoup de services sont bloqués.</p>
      <div class="row wrap">
        <button class="btn" id="offTrip" ${t.places.length ? '' : 'disabled'}>${offlineRun ? 'Arrêter' : `Préparer « ${esc(t.name)} »`}</button>
        <button class="btn light" id="offView">${offlineRun ? 'Arrêter' : 'Garder la zone affichée'}</button>
      </div>
      <p class="muted off-status">${offlineRun ? esc(lastSay || 'Téléchargement en cours…') : lastSay ? esc(lastSay)
        : fresh ? `Gardé sur ${ici()} le ${esc(fmtDate(done.at))}.` : t.places.length ? `Environ ${tiles.size} morceaux de carte, ${mb} Mo${satNote()}.` : 'Ajoutez des lieux pour préparer le voyage.'}</p>`;
    $('#offTrip', box).addEventListener('click', () => runOffline(() => prepareTrip(sayAll), sayAll));
    $('#offView', box).addEventListener('click', () => {
      if (offlineRun) { offlineRun.stop = true; return; }
      const list = [...viewTiles()];
      if (list.length > MAX_VIEW_TILES) { sayAll(`La zone affichée est trop grande (${list.length} morceaux). Zoomez sur une ville ou un quartier, puis réessayez.`); return; }
      runOffline(async () => {
        const r = await runPool(list, fetchTile, (n) => { if (n % 10 === 0 || n === list.length) sayAll(`Carte : ${n} sur ${list.length}…`); });
        if (!offlineRun.stop) lastSay = `C'est gardé : ${r.done - r.failed} morceaux de carte de cette zone, avec les zooms plus détaillés.`;
      }, sayAll);
    });
  }
  /** En haut du planning, dans les deux semaines avant le départ : rappel pour garder le voyage hors ligne. */
  function fillOfflineNote(box) {
    if (!box) return;
    const t = trip(); const today = todayISO();
    const dates = t.days.map((d) => d.date).filter(Boolean).sort();
    const first = dates[0], last = dates[dates.length - 1];
    if (!t.places.length || !first || last < today || daysBetween(today, first) > 14) { box.innerHTML = ''; return; }
    const done = offDone[t.id]; const fresh = done && done.sig === placesSig(t);
    if (fresh && !offlineRun) {
      box.innerHTML = `<p class="off-ok">Carte, photos et horaires gardés sur ${ici()} le ${esc(fmtDate(done.at))} : tout reste lisible sans réseau.</p>`;
      return;
    }
    const n = daysBetween(today, first);
    const when = n > 1 ? `${t.name} dans ${n} jours.` : n === 1 ? `${t.name}, c'est demain.` : `Bon voyage à ${t.name} !`;
    const mb = tileMb(tripTiles(t.places).size);
    box.innerHTML = `<div class="off-note">
      <p><b>${esc(when)}</b> ${done ? 'Des lieux ont changé depuis la dernière fois : gardez-les aussi' : 'Pour lire la carte dans le métro ou l\'avion, sans réseau, gardez-la sur ' + ici() + ' avec les photos et les horaires'} (environ ${mb} Mo${satNote()}, plutôt en wifi).</p>
      <button type="button" class="btn small" data-offgo>${offlineRun ? 'Arrêter' : (ici() === 'ce téléphone' ? 'Garder sur le téléphone' : 'Garder sur l\'ordinateur')}</button>
      <p class="muted off-status">${offlineRun ? esc(lastSay || 'Téléchargement en cours…') : ''}</p></div>`;
    $('[data-offgo]', box).addEventListener('click', () => runOffline(() => prepareTrip(sayAll), sayAll));
  }

  /* ---------- sans réseau : une étiquette le dit, pour ne pas croire à une panne ---------- */
  function netLabel() {
    const el = document.getElementById('netLabel');
    if (navigator.onLine) { if (el) el.hidden = true; return; }
    if (el) { el.hidden = false; return; }
    document.body.insertAdjacentHTML('beforeend', '<div id="netLabel" class="net-label" role="status">Hors ligne : carte et planning gardés</div>');
  }
  addEventListener('online', () => { netLabel(); refreshOfflineUI(); });
  addEventListener('offline', netLabel);
  netLabel();

  window.MVInfo = { refreshOffline: () => refreshOfflineUI(), fillPlace, showTaxi, checkDay, fillWeather, fillTrains, fillOffline, fillOfflineNote,
    _test: { parseOH, hoursOn, weekText, visitWarning, localNames, pickElement, tripTiles, outdoor, isWet, isDry } };
})();
