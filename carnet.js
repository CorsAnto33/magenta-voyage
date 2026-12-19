'use strict';
/* Carnet de voyage : journal (mes photos, mes notes, « visité »), carte des pays visités à colorier,
   statistiques, partage du planning en lecture seule, et voyage préparé à plusieurs (co-édition).
   Ce fichier s'appuie sur app.js (chargé avant) : state, trip(), save(), store(), openModal(), toast()…
   Les photos restent sur l'appareil (IndexedDB) : la synchro n'emporte que les textes. */

/* ================= photos personnelles (IndexedDB) ================= */
const PhotoDB = (() => {
  let dbp = null;
  const open = () => (dbp ||= openIdb('mv-carnet', 'photos', (db) => db.createObjectStore('photos', { keyPath: 'id' }).createIndex('placeId', 'placeId'))
    .catch((e) => { dbp = null; throw e; }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('photos', mode); const s = t.objectStore('photos');
      const out = fn(s);
      t.oncomplete = () => res(out?.result ?? out);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    add: (rec) => tx('readwrite', (s) => s.put(rec)),
    del: (id) => tx('readwrite', (s) => s.delete(id)),
    get: (id) => tx('readonly', (s) => s.get(id)),
    byPlace: (placeId) => tx('readonly', (s) => s.index('placeId').getAll(placeId)).then((l) => (l || []).sort((a, b) => a.at - b.at)),
    count: () => tx('readonly', (s) => s.count()),
    all: () => tx('readonly', (s) => s.getAll()).then((l) => l || []),
  };
})();

/** Réduit une photo du téléphone (souvent 4 à 8 Mo) en JPEG léger. */
async function shrinkImage(file, maxSide, quality) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {  // anciens Safari
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
  const w = src.width, h = src.height, k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}
/** Date (et lieu, si le téléphone l'a laissé) de la prise de vue, lus dans l'EXIF d'un JPEG ; sinon la date du fichier. */
async function photoInfo(f) {
  // sans EXIF (photo WhatsApp, capture…) : la date que donne l'app Android, sinon celle du nom (IMG-20261218-WA0002, PXL_20241218_090703…), sinon le fichier
  const k = window.mvPicked?.find((x) => x._display_name === f.name), n = f.name.match(/(20\d\d)[-_]?(\d\d)[-_]?(\d\d)(?:[-_ ]?(\d\d)[-.]?(\d\d))?/);
  const named = n && +n[2] >= 1 && +n[2] <= 12 && +n[3] >= 1 && +n[3] <= 31 && new Date(n[1], n[2] - 1, n[3], n[4] < 24 ? n[4] : 12, n[5] < 60 ? n[5] : 0).getTime();
  const out = { at: k?.datetaken || named || k?.last_modified || k?.date_modified * 1000 || f.lastModified || Date.now() };
  if (out.at > Date.now()) out.at = f.lastModified || Date.now();
  try {
    const v = new DataView(await f.slice(0, 196608).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return out;
    for (let o = 2; o + 10 < v.byteLength; o += 2 + v.getUint16(o + 2)) {
      if (v.getUint16(o) !== 0xFFE1 || v.getUint32(o + 4) !== 0x45786966) continue;
      const b = o + 10, le = v.getUint16(b) === 0x4949;
      const u16 = (x) => v.getUint16(b + x, le), u32 = (x) => v.getUint32(b + x, le);
      const ifd = (x) => { const m = {}; for (let i = 0, n = u16(x); i < n; i++) m[u16(x + 2 + i * 12)] = x + 2 + i * 12; return m; };
      const str = (e) => { const n = u32(e + 4), x = n > 4 ? u32(e + 8) : e + 8; let r = ''; for (let i = 0; i < n - 1; i++) r += String.fromCharCode(v.getUint8(b + x + i)); return r; };
      const deg = (e) => { const x = u32(e + 8), r = (k) => u32(x + k * 8) / u32(x + k * 8 + 4); return r(0) + r(1) / 60 + r(2) / 3600; };
      const i0 = ifd(u32(4)), ex = i0[0x8769] ? ifd(u32(i0[0x8769] + 8)) : {}, e = ex[0x9003] || ex[0x9004] || i0[0x0132];  // prise de vue, sinon date de la retouche
      const m = e && str(e).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/);
      if (m && +m[1] > 1990) { out.at = new Date(m[1], m[2] - 1, m[3], m[4], m[5]).getTime(); out.day = m[1] + '-' + m[2] + '-' + m[3]; }
      if (i0[0x8825]) {
        const g = ifd(u32(i0[0x8825] + 8));
        const lat = g[2] && deg(g[2]) * (str(g[1]) === 'S' ? -1 : 1), lon = g[4] && deg(g[4]) * (str(g[3]) === 'W' ? -1 : 1);
        if (isFinite(lat) && isFinite(lon) && (lat || lon)) Object.assign(out, { lat, lon });
      }
      break;
    }
  } catch (e) { /* pas d'EXIF lisible : la date du fichier suffit */ }
  out.day ||= localISO(new Date(out.at));
  return out;
}
/** Photos du téléphone → carnet ; placeId vide = « en vrac », à mettre dans un lieu plus tard. */
async function addPhotos(files, p) {
  const out = [];
  for (const f of files) {
    // bonne qualité pour l'écran et la sauvegarde Drive ; l'original reste dans la galerie
    const [big, thumb, info] = await Promise.all([shrinkImage(f, 2048, 0.86), shrinkImage(f, 360, 0.75), photoInfo(f)]);
    const rec = { id: uid(), placeId: p?.id, placeName: p?.name || '', tripId: trip().id, name: f.name, big, thumb, pending: true, ...info };
    await PhotoDB.add(rec); out.push(rec);
  }
  window.mvDrive?.kick();
  return out;
}
/** Les lieux du voyage, ceux où la photo a sans doute été prise d'abord (à < 1 km d'après le GPS, ou le même jour). */
function guessPlaces(rec, t) {
  const d = t.days.find((x) => x.date === rec.day);
  const why = (p) => {
    const m = rec.lat != null && p.lat != null ? haversine(rec, p) : Infinity;
    return m < 1000 ? { k: m, txt: 'à ' + fmtDist(m) } : (d && p.dayId === d.id) || p.visitedAt === rec.day ? { k: 1e4, txt: 'le même jour' } : { k: 1e9, txt: '' };
  };
  return t.places.map((p) => ({ p, ...why(p) })).sort((a, b) => a.k - b.k || a.p.name.localeCompare(b.p.name, 'fr'));
}
/** La plus ancienne photo en vrac du voyage ouvert. */
const firstLoose = () => PhotoDB.all().then((l) => l.filter((x) => !x.audio && x.tripId === trip().id && !x.placeId).sort((a, b) => a.at - b.at)[0], () => null);
/** Ajout depuis l'album : photos prises à < 150 m d'un lieu (GPS) collées d'office, puis le tri des autres s'ouvre aussitôt. */
async function importPhotos(files, after) {
  if (!files.length) return;
  toast(files.length > 1 ? 'Ajout de ' + files.length + ' photos…' : 'Ajout de la photo…', 1500);
  let recs = [], auto = 0;
  try { recs = await addPhotos(files); } catch (err) { toast('La photo n\'a pas pu être enregistrée sur ce téléphone'); }
  for (const r of recs) { const g = guessPlaces(r, trip())[0]; if (g && g.k < 150) { await placePhoto(r, g.p); auto++; } }
  after?.();
  if (auto) toast(auto > 1 ? auto + ' photos collées dans leur lieu grâce au GPS' : 'Une photo collée dans son lieu grâce au GPS', 2500);
  const next = await firstLoose(); if (next) viewPhoto(next.id, after);
}
/** Met une photo dans un lieu (ou la change de lieu) ; son lien Drive suit, pour les autres appareils. */
async function placePhoto(rec, p) {
  const t = trip();
  for (const q of t.places) if (q.photos?.some((x) => x.id === rec.id)) q.photos = q.photos.filter((x) => x.id !== rec.id);
  if (t.loosePhotos?.some((x) => x.id === rec.id)) t.loosePhotos = t.loosePhotos.filter((x) => x.id !== rec.id);
  if (rec.driveId) p.photos = [...(p.photos || []), { id: rec.id, d: rec.driveId, at: rec.at }];
  const old = rec.placeId;
  Object.assign(rec, { placeId: p.id, placeName: p.name, tripId: t.id, placeGone: false });
  await PhotoDB.add(rec);
  if (old && old !== p.id) await unvisitIfEmpty(old);
  await visitByPhotos(p);
  save(); renderAll();
}
/** Les photos d'un lieu le cochent « visité », au jour de la plus ancienne (pas aujourd'hui : elle peut dater d'avant).
 *  Un lieu coché à la main garde sa date. */
async function visitByPhotos(p) {
  if (p.done && !p.byPhoto) return;
  const day = (await PhotoDB.byPlace(p.id).catch(() => [])).filter((r) => !r.audio).map((r) => r.day || localISO(new Date(r.at))).filter((d) => d <= localISO()).sort()[0];
  setVisited(p, true, true); if (day) p.visitedAt = day;
}
const blobUrls = new Map();  // évite de recréer une URL à chaque affichage
// les sons sont rangés en octets bruts (rec.type dit leur format), les photos en Blob
const asBlob = (rec, which = 'big') => rec[which] instanceof Blob ? rec[which] : new Blob([rec[which]], { type: rec.type });
function urlOf(rec, which = 'thumb') {
  const k = rec.id + which;
  if (!blobUrls.has(k)) blobUrls.set(k, URL.createObjectURL(asBlob(rec, which)));
  return blobUrls.get(k);
}

const todayISO = () => localISO();
/** byPhoto : coché tout seul par une photo, et donc décoché si on la range (jamais ce que Magenta a coché elle-même). */
function setVisited(p, on, byPhoto = false) {
  p.done = on;
  p.visitedAt = on ? (p.visitedAt || todayISO()) : null;
  if (on && byPhoto) p.byPhoto = true; else delete p.byPhoto;
}
/** Une photo rangée ou mise ailleurs : son lieu n'est plus « visité » si seule une photo l'avait coché et qu'il n'en reste aucune. */
async function unvisitIfEmpty(placeId) {
  const p = placeById(placeId); if (!p?.byPhoto) return;
  if ((await PhotoDB.byPlace(placeId).catch(() => [])).some((x) => !x.audio)) return;
  setVisited(p, false); save(); renderAll();
}

/** Un lieu est supprimé : ses photos ne le sont pas. Elles restent sur l'appareil et dans l'album, avec le nom du lieu,
 *  et leurs liens Drive passent dans trip.loosePhotos pour que les autres appareils les gardent aussi. */
/** « Remettre » un lieu supprimé : ses photos lui reviennent. */
window.mvUnkeepPhotos = async function (p) {
  try { for (const rec of await PhotoDB.byPlace(p.id)) if (rec.placeGone) { delete rec.placeGone; await PhotoDB.add(rec); } } catch (e) { /* IndexedDB indisponible */ }
};
window.mvKeepPhotos = async function (t, p) {
  if (p.photos?.length) t.loosePhotos = [...(t.loosePhotos || []), ...p.photos.map((x) => ({ ...x, place: p.name }))];
  try {
    for (const rec of await PhotoDB.byPlace(p.id)) { rec.placeName = p.name; rec.tripId ||= t.id; rec.placeGone = true; await PhotoDB.add(rec); }
  } catch (e) { /* IndexedDB indisponible */ }
};

/** Bloc « Mon carnet » dans la fiche d'un lieu (appelé par showPlace). */
window.mvJournalBox = async function (p, el) {
  if (!el) return;
  const draw = async () => {
    let photos = [];
    try { photos = await PhotoDB.byPlace(p.id); } catch (e) { /* IndexedDB indisponible */ }
    if (!el.isConnected) return;
    el.innerHTML = `<div class="journal postit">
      <textarea class="journal-text" aria-label="Mon carnet" placeholder="Ce que j'ai vu, goûté, ressenti…">${esc(p.journal || '')}</textarea>
      <div class="my-photos">${photos.map((ph) => `<button type="button" class="my-photo" data-ph="${ph.id}"><img src="${urlOf(ph)}" alt=""></button>`).join('')}
        <label class="add-photo">${icon('camera')}<span>${photos.length ? '+ Ajouter' : '+ Mes photos'}</span>
          <input type="file" accept="image/*" multiple hidden></label>
      </div>
    </div>`;
    const ta = $('.journal-text', el); let tmr;
    ta.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => { p.journal = ta.value; save(); }, 600); });
    ta.addEventListener('blur', () => { if ((p.journal || '') !== ta.value) { p.journal = ta.value; save(); } });
    $('.add-photo input', el).addEventListener('change', async (e) => {
      const files = [...e.target.files]; if (!files.length) return;
      toast(files.length > 1 ? 'Ajout de ' + files.length + ' photos…' : 'Ajout de la photo…', 1500);
      try {
        await addPhotos(files, p); await visitByPhotos(p); save(); renderAll();
      } catch (err) { toast('La photo n\'a pas pu être enregistrée sur ce téléphone'); }
      draw();
    });
    $$('[data-ph]', el).forEach((b) => b.addEventListener('click', () => viewPhoto(b.dataset.ph, draw)));
  };
  draw();
};

/** Ranger une photo pour de vrai : on la décolle (elle se soulève, son ombre grandit), puis on la pose de côté, hors de la page.
 *  Un double part (la page peut couper ce qui dépasse) ; l'original s'efface sur place, les coins collés restent. */
function liftAway(img) {
  if (!img || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const r = img.getBoundingClientRect(), c = img.cloneNode();
  c.className = 'lift-away';
  Object.assign(c.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 'px', height: r.height + 'px', objectFit: getComputedStyle(img).objectFit });
  (img.closest('dialog') || document.body).append(c);
  img.style.visibility = 'hidden'; img.closest('.al-frame')?.classList.add('emptied');  // dans l'album, seuls les coins restent
  const dx = innerWidth - r.left + 60;
  // lent exprès : on doit voir la photo se décoller, rester un instant en main, puis partir sur le côté.
  // Seul transform bouge (ombre fixe en CSS) : l'animation reste sur la carte graphique, fluide même si l'app travaille.
  return c.animate([
    { transform: 'none' },
    { transform: 'translateY(-16px) scale(1.06) rotate(-4deg)', offset: .25 },
    { transform: 'translate(-8px, -22px) scale(1.07) rotate(-6deg)', offset: .42 },
    { transform: `translate(${dx * .4}px, -14px) scale(1.03) rotate(3deg)`, offset: .7 },
    { transform: `translate(${dx}px, 50px) scale(.92) rotate(16deg)` },
  ].map((f) => ({ ...f, easing: 'ease-in-out' })), { duration: 2400, fill: 'forwards' }).finished.catch(() => {}).then(() => c.remove());
}
/** Photo en grand : la mettre dans un lieu (d'office si elle est en vrac), ou la ranger. */
async function viewPhoto(id, after) {
  const rec = await PhotoDB.get(id); if (!rec) return;
  const t = trip(), loose = !rec.placeId || !!rec.placeGone, day = rec.day || localISO(new Date(rec.at));
  let dlg = $('#photoView');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'photoView'; dlg.className = 'photo-view'; document.body.append(dlg); }
  dlg.classList.toggle('choosing', loose);
  dlg.innerHTML = `<img src="${urlOf(rec, 'big')}" alt="">
    <div class="photo-view-bar"><label class="visit-date" title="Changer la date"><span class="visit-date-ink">${esc(fmtVisit(day))}</span>
      <input type="date" value="${day}" max="${localISO()}" aria-label="Date de la photo"></label><small class="muted">${clockOf(rec.at)}</small>
      <span class="grow"></span><button class="btn danger" data-del>Ranger</button><button class="btn" data-close autofocus>Fermer</button></div>
    <button class="text-link photo-where-btn" data-move>${loose ? 'Où était-ce ?' : 'Changer de lieu'}</button>
    <div class="photo-where">${navigator.geolocation ? `<button type="button" class="photo-where-row" data-here>${icon('locate')}Ma position<small>là où je suis</small></button>` : ''}${guessPlaces(rec, t).filter((x) => x.p.id !== rec.placeId).map((x) => `<button type="button" class="photo-where-row" data-to="${x.p.id}">
      <span class="swatch" style="background:${dayColor(x.p.dayId)}"></span>${esc(x.p.name)}${x.txt ? `<small>${esc(x.txt)}</small>` : ''}</button>`).join('')}</div>`;
  $('[data-close]', dlg).onclick = () => dlg.close();
  $('img', dlg).onclick = () => dlg.close();
  $('[data-move]', dlg)?.addEventListener('click', () => dlg.classList.add('choosing'));
  // la date se corrige à la main (photo reçue par message, capture…) : on garde l'heure, l'album se remet dans l'ordre
  $('.visit-date input', dlg).addEventListener('change', async (e) => {
    const v = e.target.value; if (!v) return;
    const [y, m, d] = v.split('-'), was = new Date(rec.at);
    Object.assign(rec, { at: new Date(y, m - 1, d, was.getHours(), was.getMinutes()).getTime(), day: v });
    await PhotoDB.add(rec);
    // shortcut: un autre appareil qui a déjà la photo garde l'ancienne date ; seuls les nouveaux la prennent du Drive
    const p = placeById(rec.placeId), x = p?.photos?.find((ph) => ph.id === rec.id); if (x) x.at = rec.at;
    if (p?.byPhoto) await visitByPhotos(p);
    save(); renderAll(); after?.(); if (currentTab === 'carnet') renderCarnet();
    toast('Photo datée du ' + fmtVisit(v), 2000); viewPhoto(rec.id, after);
  });
  const put = async (p) => {
    await placePhoto(rec, p); toast('Photo mise dans ' + p.name, 2000);
    after?.(); if (currentTab === 'carnet') renderCarnet();
    // la suivante en vrac s'ouvre aussitôt : on trie tout d'un coup
    const next = loose && await firstLoose();
    if (next) viewPhoto(next.id, after); else dlg.close();
  };
  $$('[data-to]', dlg).forEach((b) => b.addEventListener('click', () => { const p = placeById(b.dataset.to); if (p) put(p); }));
  // « Ma position » : le lieu du voyage où je suis (< 150 m), sinon un nouveau lieu ici, au jour de la photo
  $('[data-here]', dlg)?.addEventListener('click', (e) => {
    const b = e.currentTarget; $('small', b).textContent = 'je cherche…';
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      const near = t.places.filter((p) => p.lat != null).map((p) => [haversine(here, p), p]).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] < 150) return put(near[1]);
      let info = { name: 'Ma position', address: '' };
      try { info = await reverse(here.lat, here.lon); } catch (err) { /* hors ligne : le point suffit */ }
      put(addPlace({ ...info, ...here }, t.days.find((d) => d.date === rec.day)?.id || null));
    }, () => { $('small', b).textContent = 'position non disponible'; }, { enableHighAccuracy: true, timeout: 15000 });
  });
  const del = $('[data-del]', dlg);
  del.onclick = async () => {
    // deux appuis : la fiche du lieu est déjà une fenêtre, on confirme sur place
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Vraiment la ranger ?'; return; }
    del.disabled = true; await liftAway($('img', dlg));
    dlg.close(); await PhotoDB.del(id); window.mvDrive?.removed(rec); await unvisitIfEmpty(rec.placeId); after?.(); if (currentTab === 'carnet') renderCarnet();
    toast('Photo rangée. L\'original reste dans la galerie du téléphone.');
  };
  dlg.showModal();
}

/* ================= pays visités ================= */
/* data/pays.json : un morceau de carte par pays, par territoire d'outre-mer (Guyane, La Réunion…) et par grande île ou région
   qu'on visite à part (Corse, Sicile, Hokkaidō, Angleterre, Écosse…). Chaque morceau : id, n (son nom), s (le pays du tampon),
   p (le pays dont dépend un territoire : FR pour la Martinique), c (le centre, pour les tout petits qu'on dessine d'un rond). En haut du fichier, stamps : {pays: {n: nom, m: morceau principal}}.
   state.countries[id] = {v: colorié ou non, at: quand on l'a touché (pour la synchro), d: arrivée ('2024-05-03' ou '2024'), d2: départ}.
   Les anciennes clés (un code pays) valent pour le morceau principal de ce pays. */
const COUNTRY_NAMES = {};  // code du tampon -> nom français
let countriesGeo = null, REG = null;
function geoBox(g) {
  let a = 180, b = 90, c = -180, e = -90;
  for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) for (const [x, y] of poly[0]) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; }
  return [a, b, c, e];
}
async function loadCountries() {
  if (!countriesGeo) {
    const geo = await (await fetch('data/pays.json')).json();
    const byId = {};
    for (const f of geo.features) { f.box = geoBox(f.geometry); byId[f.properties.id] = f; }
    for (const [s, x] of Object.entries(geo.stamps || {})) COUNTRY_NAMES[s] = x.n;
    REG = { byId, stamps: geo.stamps || {} };
    countriesGeo = geo;
  }
  return countriesGeo;
}
const inRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) o = !o; return o; };
const placeRegionCache = new Map();
/** Le morceau de carte où se trouve un lieu (la Corse pour Ajaccio, la Guyane pour Cayenne). */
function placeRegion(p) {
  if (!REG) return p.cc || null;
  const k = p.lat + ',' + p.lon + ',' + (p.cc || '');
  if (placeRegionCache.has(k)) return placeRegionCache.get(k);
  let id = null;
  if (p.lat != null && p.lon != null) {
    for (const f of countriesGeo.features) {
      const [a, b, c, e] = f.box; if (p.lon < a || p.lon > c || p.lat < b || p.lat > e) continue;
      const g = f.geometry;
      if ((g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]).some((poly) => inRing(p.lon, p.lat, poly[0]))) { id = f.properties.id; break; }
    }
    // au bord de l'eau, la carte simplifiée peut laisser le point dans la mer : le morceau le plus proche du même pays
    if (!id && p.cc) {
      let best = Infinity;
      for (const f of countriesGeo.features) {
        if (f.properties.s !== p.cc) continue;
        const [a, b, c, e] = f.box; const dx = Math.max(a - p.lon, 0, p.lon - c), dy = Math.max(b - p.lat, 0, p.lat - e); const dd = dx * dx + dy * dy;
        if (dd < best) { best = dd; id = f.properties.id; }
      }
    }
  }
  id ||= REG.stamps[p.cc]?.m || null;
  placeRegionCache.set(k, id);
  return id;
}
const stampOf = (id) => REG?.byId[id]?.properties.s || id;
const regionName = (id) => REG?.byId[id]?.properties.n || COUNTRY_NAMES[id] || id;
/** Ce que la main a décidé pour chaque morceau (les anciennes clés « pays » comptent pour le morceau principal). */
function handChoices() {
  const out = {};
  for (const [k, v] of Object.entries(state.countries || {})) {
    const id = !REG || REG.byId[k] ? k : REG.stamps[k]?.m; if (!id) continue;
    if (!out[id] || (v.at || 0) > (out[id].at || 0)) out[id] = v;
  }
  return out;
}
/** {morceau: {st: 'visited' | 'planned', d, d2, auto, places}} : visité = un lieu coché ou colorié à la main ; prévu = un lieu dans un voyage.
 *  La date : celle écrite à la main, sinon le jour du premier lieu visité là-bas, sinon rien (pas de date inventée). */
function regionStatus() {
  const out = {};
  for (const t of state.trips) for (const p of t.places) {
    const id = placeRegion(p); if (!id) continue;
    const o = out[id] ||= { st: 'planned', d: '', places: [] };
    if (p.done) { o.st = 'visited'; o.places.push(p); if (p.visitedAt && (!o.pd || p.visitedAt < o.pd)) o.pd = p.visitedAt; }
  }
  for (const [id, h] of Object.entries(handChoices())) {
    if (h.v) { const o = out[id] ||= { places: [] }; o.st = 'visited'; o.hand = h; }
    else if (out[id]) { out[id].hand = h; if (out[id].st === 'visited') out[id].st = 'planned'; }
  }
  for (const o of Object.values(out)) {
    o.auto = o.st === 'visited' && !o.hand?.v;
    o.d = (o.st === 'visited' && (o.hand?.d || o.pd)) || '';
    o.d2 = (o.st === 'visited' && o.hand?.d && o.hand.d2) || '';
  }
  return out;
}
/** Par pays (code du tampon) : 'visited' | 'planned'. */
function countryStatus() {
  const st = {};
  for (const [id, o] of Object.entries(regionStatus())) { const s = stampOf(id); if (o.st === 'visited') st[s] = 'visited'; else st[s] ||= 'planned'; }
  return st;
}
// deux dates à moins de 3 semaines (ou la même année, si on n'a que l'année) : c'est la même visite
const near = (a, b) => a.length === 4 || b.length === 4 ? a.slice(0, 4) === b.slice(0, 4) : Math.abs(new Date(a) - new Date(b)) < 21 * 864e5;
/** Les tampons du passeport : un par pays visité, à la date de la première arrivée connue et dans la ville du premier lieu visité,
 *  puis un par visite suivante : les dates ajoutées à la main (hand.more) et le premier lieu coché de chaque autre voyage. */
function countryStamps() {
  const by = {};
  for (const [id, o] of Object.entries(regionStatus())) {
    if (o.st !== 'visited') continue;
    const s = stampOf(id); const x = by[s] ||= { cc: s, key: s, name: countryName(s), city: '', at: '', regions: [], more: [] };
    x.regions.push(id);
    if (o.d && (!x.at || o.d < x.at)) x.at = o.d;
    if (o.hand?.v) x.more.push(...(o.hand.more || []).map((at) => ({ at, hand: id })));
    const first = [...o.places].sort((a, b) => String(a.visitedAt || '9').localeCompare(String(b.visitedAt || '9')))[0];
    if (first?.city && (!x.cityAt || String(first.visitedAt || '9') < x.cityAt)) { x.city = first.city; x.cityAt = String(first.visitedAt || '9'); }
  }
  for (const t of state.trips) {   // le premier lieu coché de chaque voyage, par pays
    const f = {};
    for (const p of t.places) { if (!p.done || !p.visitedAt) continue; const s = stampOf(placeRegion(p)); if (by[s] && (!f[s] || p.visitedAt < f[s].visitedAt)) f[s] = p; }
    for (const [s, p] of Object.entries(f)) by[s].more.push({ at: p.visitedAt.slice(0, 10), city: p.city || '' });
  }
  const out = [];
  for (const x of Object.values(by)) {
    out.push(x); const kept = x.at ? [x.at] : [];
    for (const v of x.more) {   // les dates à la main d'abord : elles l'emportent sur celles des voyages
      if (kept.some((k) => near(k, v.at))) continue;
      kept.push(v.at); out.push({ ...x, key: x.cc + '@' + v.at, at: v.at, city: v.city || '', hand: v.hand, trip: !v.hand });
    }
  }
  return out.sort((a, b) => String(a.at || '9').localeCompare(String(b.at || '9')) || a.name.localeCompare(b.name, 'fr'));
}
const countryName = (cc) => COUNTRY_NAMES[cc] || state.trips.flatMap((t) => t.places).find((p) => p.cc === cc)?.country || cc;
const hashColor = (s) => COLORS[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
/** Écrire une date d'arrivée à la main (d : '2024-05-03', '2024' ou '' pour aucune). */
function setRegionDate(id, d, d2) {
  const more = handChoices()[id]?.more;   // les autres visites restent
  (state.countries ||= {})[id] = { v: true, at: Date.now(), ...(d ? { d } : {}), ...(d && d2 && d2.length === 10 && d2 > d ? { d2 } : {}), ...(more?.length ? { more } : {}) };
  store(); scheduleSync();
}
/** Changer la date d'un tampon depuis le passeport (key : 'GB' pour le premier, 'GB@2026-12-14' pour une autre visite, '' pour en ajouter une).
 *  La première : on l'écrit sur le morceau qui donnait cette date (ou le principal). Les autres : dans hand.more du morceau principal. */
window.mvStampDate = function (cc, d, key = cc) {
  const all = countryStamps(); const x = all.find((s) => s.cc === cc); if (!x) return;
  const rs = regionStatus();
  if (key === cc) {
    const id = x.regions.find((r) => rs[r].d && rs[r].d === x.at) || (x.regions.includes(REG?.stamps[cc]?.m) ? REG.stamps[cc].m : x.regions[0]);
    return setRegionDate(id, d, d && rs[id].d2 && rs[id].d2 > d ? rs[id].d2 : '');
  }
  const old = all.find((s) => s.key === key);
  if (!old && all.some((s) => s.cc === cc && s.at && near(s.at, d))) return false;   // cette visite a déjà son tampon
  const id = old?.hand || (x.regions.includes(REG?.stamps[cc]?.m) ? REG.stamps[cc].m : x.regions[0]);
  const h = handChoices()[id];
  // shortcut: changer un tampon venu d'un voyage ajoute une date à la main ; il ne disparaît que si elle tombe à moins de 3 semaines
  const more = (h?.v && h.more || []).filter((v) => !old?.hand || v !== old.at);
  if (d && !more.includes(d)) more.push(d);
  state.countries[id] = { ...(h?.v ? h : {}), v: true, at: Date.now(), more };
  store(); scheduleSync();
};
/** « 3 mai 2024 », « en 2024 » ou « » */
function fmtArrive(d) {
  if (!d) return '';
  if (d.length === 4) return d;
  return new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** La fiche « Quand y suis-je allée ? » : arrivée (ou seulement l'année), départ facultatif. Rend un élément ; onOk(d, d2) à l'enregistrement.
 *  Sert à la carte du monde et au passeport (toucher un tampon). */
function dateSlip({ title, sub, note, d, d2, noEnd, okLabel, onOk, onErase, onCancel, onMore }) {
  const el = document.createElement('div'); el.className = 'world-slip'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Dates de ' + title);
  let yearOnly = !!d && d.length === 4;
  const now = new Date().getFullYear();
  const years = Array.from({ length: now - 1949 }, (_, i) => now - i);
  const ink = (v) => v ? esc(v.length === 4 ? v : fmtVisit(v)) : '…';
  const draw = () => {
    el.innerHTML = `<span class="slip-tape" aria-hidden="true"></span>
      <div class="ws-title">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      ${note ? `<p class="ws-note">${esc(note)}</p>` : ''}
      <div class="ws-line"><span>${yearOnly ? 'J\'y suis allée en' : 'Arrivée le'}</span>
        <label class="visit-date ws-d" title="${yearOnly ? 'Choisir l\'année' : 'Choisir la date'}"><span class="visit-date-ink">${ink(d)}</span>
          ${yearOnly ? `<select aria-label="Année"><option value=""></option>${years.map((y) => `<option${String(y) === d ? ' selected' : ''}>${y}</option>`).join('')}</select>`
            : `<input type="date" value="${esc(d || '')}" max="${localISO()}" aria-label="Date d'arrivée">`}</label></div>
      ${yearOnly || noEnd ? '' : `<div class="ws-line"><span>Départ le</span>
        <label class="visit-date ws-d2" title="Facultatif"><span class="visit-date-ink">${d2 ? ink(d2) : '<i>facultatif</i>'}</span>
          <input type="date" value="${esc(d2 || '')}" ${d ? `min="${esc(d)}"` : ''} aria-label="Date de départ, facultatif"></label></div>`}
      <button type="button" class="ws-switch">${yearOnly ? 'Je connais le jour exact' : 'Je ne me souviens que de l\'année'}</button>
      ${onMore ? '<button type="button" class="ws-switch" data-more>J\'y suis retournée une autre fois</button>' : ''}
      <div class="ws-actions">
        ${onErase ? '<button type="button" class="btn danger" data-erase>Effacer la couleur</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn ghost small" data-cancel>Annuler</button>
        <button type="button" class="btn small" data-ok>${esc(okLabel)}</button></div>`;
    const f1 = $('.ws-d input, .ws-d select', el), f2 = $('.ws-d2 input', el);
    for (const f of [f1, f2]) if (f?.tagName === 'INPUT') f.addEventListener('click', () => { try { f.showPicker(); } catch (e) { /* le navigateur l'ouvre seul */ } });
    f1.addEventListener('change', () => { d = f1.value; if (d2 && d && d2 <= d) d2 = ''; draw(); });
    f2?.addEventListener('change', () => { d2 = f2.value; draw(); });
    $('[data-more]', el)?.addEventListener('click', onMore);
    $('.ws-switch', el).onclick = () => { yearOnly = !yearOnly; d = d ? (yearOnly ? d.slice(0, 4) : '') : ''; d2 = ''; draw(); };
    $('[data-ok]', el).onclick = () => onOk(d || '', yearOnly || noEnd ? '' : d2 || '');
    $('[data-cancel]', el).onclick = onCancel;
    $('[data-erase]', el)?.addEventListener('click', onErase);
  };
  draw();
  return el;
}

async function openWorldMap() {
  let geo;
  try { geo = await loadCountries(); } catch (e) { return toast('La carte du monde n\'a pas pu se charger'); }
  let dlg = $('#worldDlg');
  if (dlg) dlg.remove();
  dlg = document.createElement('dialog'); dlg.id = 'worldDlg'; dlg.className = 'world-dlg';
  dlg.innerHTML = `<div class="world-head"><div class="grow"><div class="world-title">Mes pays</div><div class="world-count muted"></div></div>
      <button class="btn" data-close>Fermer</button></div>
    <div class="world-wrap"><div id="worldMap"></div></div>
    <p class="world-help muted">Touchez un pays, une île ou un territoire pour le colorier et noter quand vous y étiez. La Corse, la Guyane ou Hokkaidō se colorient à part. Les lieux cochés « visité » colorient leur coin tout seuls ; les pointillés montrent ceux qui sont prévus.</p>`;
  document.body.append(dlg);
  dlg.showModal();
  const wm = L.map($('#worldMap', dlg), { zoomControl: false, attributionControl: false, worldCopyJump: false, minZoom: 1, maxZoom: 8, zoomSnap: 0.25,
    maxBounds: [[-65, -200], [85, 200]], renderer: L.svg({ padding: 0.3 }) });
  wm.fitBounds([[-50, -150], [75, 160]]); window.mvWorldMap = wm;   // (pour le banc d'essai)
  let st = regionStatus(); let picked = null;
  const style = (f) => {
    const id = f.properties.id, s = st[id]?.st, col = hashColor(f.properties.s);
    const sel = id === picked ? { color: tok('magenta'), weight: 2.4, opacity: 1, dashArray: null } : {};
    if (s === 'visited') return { fillColor: col, fillOpacity: 0.85, color: col, weight: 1.2, opacity: 0.9, className: 'wc-wash', ...sel };
    if (s === 'planned') return { fillColor: tok('paper'), fillOpacity: 0.7, color: tok('magenta'), weight: 1.3, dashArray: '3 4', opacity: 0.8, ...sel };
    return { fillColor: tok('paper'), fillOpacity: 0.55, color: tok('ink-faint'), weight: 0.6, opacity: 0.9, ...sel };
  };
  // les tout petits (Monaco, Hong Kong, la Martinique…) : un rond par-dessus, comme dans un atlas, pour qu'on puisse les toucher
  const dotStyle = (f) => { const x = style(f); return { ...x, radius: parseFloat(tok(f.properties.id === picked ? 'world-dot-picked' : 'world-dot')) || 5, weight: Math.max(1.2, x.weight), dashArray: null, className: '' }; };
  const dots = [];
  const layer = L.geoJSON(geo, { style, onEachFeature: (f, l) => l.on('click', (e) => { L.DomEvent.stop(e); pick(f, e.latlng); }) }).addTo(wm);
  for (const f of geo.features) if (f.properties.c) {
    const m = L.circleMarker(f.properties.c, dotStyle(f)).addTo(wm); m.feature = f; dots.push(m);
    m.on('click', (e) => { L.DomEvent.stop(e); pick(f, L.latLng(f.properties.c)); });
  }
  const restyle = () => { st = regionStatus(); layer.setStyle(style); dots.forEach((m) => m.setStyle(dotStyle(m.feature))); count(); };
  let slip = null;
  const closeSlip = () => { slip?.remove(); slip = null; picked = null; layer.setStyle(style); dots.forEach((m) => m.setStyle(dotStyle(m.feature))); };
  function pick(f, at) {
    const { id, n, s, p } = f.properties; const o = st[id]; const visited = o?.st === 'visited';
    slip?.remove(); picked = id; layer.setStyle(style); dots.forEach((m) => m.setStyle(dotStyle(m.feature)));
    const country = countryName(s);
    const nPl = o?.places?.length || 0;
    slip = dateSlip({
      title: n, sub: country !== n ? country : (p ? countryName(p) : ''),   // la Corse : France ; la Martinique : France aussi
      note: visited ? (o.auto ? `Colorié tout seul : ${nPl > 1 ? nPl + ' lieux cochés' : 'un lieu coché'} « visité » ici.` : '')
        : 'Quand y étiez-vous ? La date ira sur le tampon du passeport. Vous pouvez la laisser vide.',
      d: visited ? o.d : '', d2: visited ? o.d2 : '',
      okLabel: visited ? 'Enregistrer' : 'Colorier',
      onOk: (d, d2) => {
        setRegionDate(id, d, d2); closeSlip(); restyle();
        toast(visited ? n + (d ? ' : ' + fmtArrive(d) : ' : sans date') : n + ' colorié' + (d ? ', ' + (d.length === 4 ? 'en ' : 'le ') + fmtArrive(d) : ''));
      },
      onErase: visited ? () => {
        state.countries[id] = { v: false, at: Date.now() };   // plus récent qu'une ancienne clé « pays » : c'est lui qui compte
        store(); scheduleSync(); closeSlip(); restyle();
        toast(n + (st[id]?.st === 'planned' ? ' : prévu, pas encore visité' : ' effacé'));
      } : null,
      onCancel: closeSlip,
    });
    $('.world-wrap', dlg).append(slip);
    // le coin touché ne doit pas finir sous la fiche : on fait glisser la carte vers le haut
    if (at) {
      const y = wm.latLngToContainerPoint(at).y, top = slip.offsetTop - 24;
      if (y > top) wm.panBy([0, y - top / 2]);
    }
  }
  wm.on('click', closeSlip);
  const count = () => {
    const cs = countryStatus();
    const v = Object.entries(cs).filter(([, s]) => s === 'visited').map(([cc]) => countryName(cc)).sort((a, b) => a.localeCompare(b, 'fr'));
    const pl = Object.values(cs).filter((s) => s === 'planned').length;
    $('.world-count', dlg).textContent = (v.length ? v.length + ' pays visité' + (v.length > 1 ? 's' : '') + ' : ' + v.join(', ') : 'Aucun pays colorié pour l\'instant') +
      (pl ? '. ' + pl + ' prévu' + (pl > 1 ? 's' : '') + '.' : '.');
  };
  count();
  // sur un téléphone le monde entier est minuscule : on cadre d'abord sur les coins visités ou prévus
  const mine = L.latLngBounds([]);
  layer.eachLayer((l) => { const id = l.feature.properties.id; if (st[id] && l.feature.properties.s !== 'RU' && id !== 'US-AK') mine.extend(l.getBounds()); });
  // cadrage sans animation : si on referme la carte pendant un zoom animé, Leaflet plantait (_leaflet_pos)
  const fitT = setTimeout(() => { wm.invalidateSize(); if (mine.isValid()) wm.fitBounds(mine.pad(0.5), { maxZoom: 4, animate: false }); }, 50);
  $('[data-close]', dlg).onclick = () => dlg.close();
  dlg.addEventListener('cancel', (e) => { if (slip) { e.preventDefault(); closeSlip(); } });
  dlg.addEventListener('close', () => { clearTimeout(fitT); wm.stop(); wm.remove(); dlg.remove(); if (currentTab === 'carnet') renderCarnet(); });
}

/* ================= statistiques ================= */
const SACRED = /temple|sanctuaire|pagode|monast[eè]re|shrine|-ji\b|-dera\b|jinja|taisha|jing[uū]|寺|神社|神宮|庙|廟/i;
const MUSEUM = /mus[ée]e|museum|galerie|gallery|美術館|博物館/i;
function visitedOrder(t) {
  // les lieux visités dans l'ordre du voyage : jour après jour, puis ceux hors planning par date de visite
  const di = (p) => { const i = t.days.findIndex((d) => d.id === p.dayId); return i < 0 ? 1e6 : i; };
  return t.places.filter((p) => p.done).sort((a, b) => di(a) - di(b) || (a.dayId ? a.order - b.order : String(a.visitedAt).localeCompare(String(b.visitedAt))));
}
async function computeStats() {
  const all = state.trips.flatMap((t) => t.places);
  const done = all.filter((p) => p.done);
  let km = 0;
  for (const t of state.trips) { const l = visitedOrder(t); for (let i = 1; i < l.length; i++) km += haversine(l[i - 1], l[i]) / 1000; }
  try { await loadCountries(); } catch (e) { /* hors ligne : par pays, comme avant */ }
  const st = countryStatus();
  let photos = 0; try { photos = (await PhotoDB.all()).filter((x) => !x.audio).length; } catch (e) { /* rien */ }
  const days = new Set(state.trips.flatMap((t) => t.days.filter((d) => t.places.some((p) => p.dayId === d.id && p.done)).map((d) => d.id))).size;
  return {
    countries: Object.values(st).filter((s) => s === 'visited').length,
    places: done.length, total: all.length, km: Math.round(km),
    sacred: done.filter((p) => SACRED.test(p.name)).length,
    museums: done.filter((p) => MUSEUM.test(p.name)).length,
    cities: new Set(done.map((p) => p.city).filter(Boolean)).size,
    days, photos,
  };
}
const nf = (n) => n.toLocaleString('fr-FR');

/* ================= onglet Carnet ================= */
let carnetToken = 0;
async function renderCarnet() {
  const el = $('#tab-carnet'); if (!el) return;
  const token = ++carnetToken; const t = trip();
  const s = await computeStats();
  loadCountries().catch(() => {});
  if (token !== carnetToken) return;
  const stat = (n, label) => `<div class="stat"><b>${nf(n)}</b><span>${label}</span></div>`;
  const visited = visitedOrder(t);
  const byDay = [];
  for (const p of visited) {
    const d = p.dayId && dayById(p.dayId); const key = d ? d.id : '_';
    let g = byDay.find((x) => x.key === key); if (!g) byDay.push(g = { key, d, list: [] });
    g.list.push(p);
  }
  // aussi les jours sans lieu visité qui ont un mot, un son, ou aujourd'hui : le dictaphone sert sur le moment
  const sounds = new Set(await PhotoDB.all().then((l) => l.filter((x) => x.audio).map((x) => x.placeId), () => []));
  if (token !== carnetToken) return;
  const loose = await PhotoDB.all().then((l) => l.filter((x) => !x.audio && !x.placeId && x.tripId === t.id).sort((a, b) => a.at - b.at), () => []);
  if (token !== carnetToken) return;
  const nd = nowDay(t);
  for (const d of t.days) if (!byDay.some((g) => g.key === d.id) && (d.journal || sounds.has(d.id) || d === nd)) byDay.push({ key: d.id, d, list: [] });
  byDay.sort((a, b) => (a.d ? t.days.indexOf(a.d) : 1e9) - (b.d ? t.days.indexOf(b.d) : 1e9));
  el.innerHTML = `
    <h3>Mes voyages en chiffres</h3>
    <div class="stats">
      ${stat(s.countries, s.countries > 1 ? 'pays visités' : 'pays visité')}
      ${stat(s.places, s.places > 1 ? 'lieux visités' : 'lieu visité')}
      ${stat(s.km, 'km parcourus')}
      ${s.sacred ? stat(s.sacred, s.sacred > 1 ? 'temples et sanctuaires' : 'temple ou sanctuaire') : ''}
      ${s.museums ? stat(s.museums, s.museums > 1 ? 'musées' : 'musée') : ''}
      ${s.cities ? stat(s.cities, s.cities > 1 ? 'villes' : 'ville') : ''}
      ${s.days ? stat(s.days, s.days > 1 ? 'jours de visite' : 'jour de visite') : ''}
      ${s.photos ? stat(s.photos, s.photos > 1 ? 'photos à moi' : 'photo à moi') : ''}
    </div>
    <p class="muted" style="margin:2px 0 0">Les kilomètres sont comptés à vol d'oiseau, d'un lieu visité au suivant.</p>
    <button class="album-card" id="albumBtn"><span class="album-mini"></span>
      <span><b>Mon album photo</b><br><span class="muted">${loose.length ? (loose.length > 1 ? loose.length + ' photos à coller' : 'Une photo à coller') : 'Ajouter et feuilleter mes photos'}</span></span></button>
    <button class="album-card" id="tapesBtn"><span class="tapes-mini" aria-hidden="true"></span>
      <span><b>Ma boîte à cassettes</b><br><span class="muted">Réécouter les sons de ce voyage</span></span></button>
    <button class="passport-card" id="passportBtn"><span class="passport-mini" aria-hidden="true"></span>
      <span><b>Mon passeport</b><br><span class="muted">${s.countries ? s.countries + (s.countries > 1 ? ' pays tamponnés' : ' pays tamponné pour l\'instant') : 'Un tampon à chaque visite d\'un pays'}</span></span></button>
    <button class="world-card" id="worldBtn">
      <span><b>Ma carte du monde</b><br><span class="muted">Colorier les pays où je suis allée</span></span></button>

    <h3>Journal de ce voyage</h3>
    ${byDay.length ? byDay.map((g) => `<div class="jday">
        <div class="jday-title"><span class="swatch" style="background:${g.d ? dayColor(g.d.id) : UNPLANNED}"></span>${g.d ? esc(dayTitle(g.d)) + (g.d.date ? '<small>' + esc(fmtDate(g.d.date)) + '</small>' : '') : 'Hors planning'}</div>
        ${g.list.map((p) => `<div class="jentry" data-jp="${p.id}">
          <div class="jentry-name">${esc(p.name)}${p.visitedAt ? `<small>${esc(fmtDate(p.visitedAt))}</small>` : ''}</div>
          <div class="jthumbs" data-thumbs="${p.id}"></div>
          ${p.journal ? `<div class="jtext can-copy">${esc(p.journal)}</div>` : '<div class="muted">Pas encore de souvenirs écrits.</div>'}
        </div>`).join('')}${g.d ? dictaBlock(g.d) + `<button type="button" class="text-link jday-tell" data-tell="${g.d.id}" aria-label="Partager ma journée par message">Partager</button>` : ''}</div>`).join('')
      : `<div class="empty-state" style="padding:12px"><span class="hand">Le carnet attend vos souvenirs</span>
        Ouvrez la fiche d'un lieu et cochez « visité », puis ajoutez vos photos et quelques mots.</div>`}
    ${shareSection(t)}
    ${groupSection(t)}
    ${window.mvDrive?.section() || ''}
    ${window.mvDrive?.ready() ? '' : '<p class="muted note">Vos photos restent sur cet appareil, en taille réduite. Elles ne passent ni par la synchro ni par la sauvegarde. Les originaux restent dans la galerie du téléphone.</p>'}`;
  $('#worldBtn', el).addEventListener('click', openWorldMap);
  $('#albumBtn', el).addEventListener('click', () => window.mvAlbum?.open());
  $('#passportBtn', el).addEventListener('click', () => window.mvPassport?.open());
  $('#tapesBtn', el).addEventListener('click', openTapeBox);
  // le soir : la journée (lieux visités et ce qu'on en a écrit) glissée dans l'enveloppe, envoyée par message
  $$('[data-tell]', el).forEach((b) => b.addEventListener('click', async () => {
    const g = byDay.find((x) => x.key === b.dataset.tell); const d = g.d;
    const text = dayTitle(d) + (d.date ? ', ' + fmtDate(d.date) : '') + ' (' + t.name + ')\n\n' + (d.journal ? d.journal + '\n\n' : '') +
      g.list.map((p) => '• ' + p.name + (p.journal ? ' : ' + p.journal : '')).join('\n');
    playEnvelope(dayTitle(d), 'Ma journée, pour toi');
    if (navigator.share) { try { await navigator.share({ title: dayTitle(d), text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text); toast('Journée copiée : collez-la dans un message'); } catch (e) { toast('Impossible de copier ici'); }
  }));
  bindDicta(el);
  $$('[data-jp]', el).forEach((x) => x.addEventListener('click', (e) => {
    if (e.target.closest('[data-ph]')) return;
    const p = placeById(x.dataset.jp); if (p) showPlace(p);
  }));
  for (const p of visited) {
    PhotoDB.byPlace(p.id).then((l) => {
      const box = $(`[data-thumbs="${p.id}"]`, el); if (!box || !l.length) return;
      box.innerHTML = l.slice(0, 6).map((ph) => `<button type="button" class="my-photo" data-ph="${ph.id}"><img src="${urlOf(ph)}" alt=""></button>`).join('') +
        (l.length > 6 ? `<span class="muted">+${l.length - 6}</span>` : '');
      $$('[data-ph]', box).forEach((b) => b.addEventListener('click', () => viewPhoto(b.dataset.ph)));
    }).catch(() => {});
  }
  bindShare(el, t);
  bindGroup(el, t);
  window.mvDrive?.bind(el);
}
(window.mvTabs ||= {}).carnet = renderCarnet;

const dictaBlock = (d, p) => `<div class="jday-say">
          <div class="dicta"><span class="dicta-grille"></span><span class="dicta-window"><span class="reel"></span><span class="dicta-vu" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="reel"></span></span>
            <span class="dicta-keys"><button type="button" class="dicta-rec" data-rec="${d.id}" aria-pressed="false" aria-label="Enregistrer le son"></button>
              <button type="button" class="dicta-pen" data-mic="${d.id}" aria-pressed="false" aria-label="Dicter pour écrire">${icon('pencil')}</button></span>
            <span class="dicta-legend" aria-hidden="true"><span>son</span><span>écrire</span></span></div>
          ${p ? `<textarea class="paste-pad" data-pj="${p.id}" placeholder="Ce que je retiens de ce lieu…">${esc(p.journal || '')}</textarea>`
            : `<textarea class="paste-pad" data-dayj="${d.id}" placeholder="Ma journée en quelques mots…">${esc(d.journal || '')}</textarea>`}
        </div><p class="dicta-live" aria-live="polite"></p><div class="tapes" data-tapes="${d.id}"></div>`;
function bindDicta(el, extra) {
  $$('[data-dayj], [data-pj]', el).forEach((ta) => {
    const o = ta.dataset.pj ? placeById(ta.dataset.pj) : dayById(ta.dataset.dayj); let tmr;
    ta.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => { o.journal = ta.value; save(); }, 600); });
  });
  $$('[data-mic]', el).forEach((b) => b.addEventListener('click', () => dictate($('textarea', b.closest('.jday-say')), b)));
  $$('[data-tapes]', el).forEach((box) => drawTapes(box, dayById(box.dataset.tapes)));
  $$('[data-rec]', el).forEach((b) => b.addEventListener('click', () => recordSound(dayById(b.dataset.rec), b, () => drawTapes($(`[data-tapes="${b.dataset.rec}"]`, el), dayById(b.dataset.rec)), extra)));
}
// le jour où ranger ce qu'on enregistre sur le moment : aujourd'hui, sinon le jour daté le plus proche
const nowDay = (t) => { const n = Date.parse(localISO()); return t.days.filter((d) => d.date).sort((a, b) => Math.abs(Date.parse(a.date) - n) - Math.abs(Date.parse(b.date) - n))[0] || t.days[0]; };
/* Le dictaphone dans la poche : le bouton de la carte l'ouvre n'importe quand (dans le train, un klaxon, des oiseaux),
   rangé au jour d'aujourd'hui ; on le retrouve ensuite dans le Journal du Carnet. */
$('#dictaBtn')?.addEventListener('click', () => openDicta());
// spot : le lieu choisi en haut (le texte va alors dans les notes du lieu, le son porte son nom) ; sinon la journée.
// « Ma position » : un endroit hors planning ; le son garde les coordonnées GPS et le nom de la rue.
let hereFix = null;
function openDicta(spot) {
  const t = trip(), d = nowDay(t); if (!d) return toast('Ajoutez d\'abord un jour au planning');
  const p = spot && placeById(spot), here = spot === '__here';
  if (here && !hereFix) {
    const fix = hereFix = { name: 'Ma position' };
    const show = () => { const o = $('#dictaView [value="__here"]'); if (o && hereFix === fix) o.textContent = fix.name; };
    navigator.geolocation?.getCurrentPosition(async (pos) => {
      fix.lat = pos.coords.latitude; fix.lon = pos.coords.longitude;
      try { fix.name = 'Ma position · ' + (await reverse(fix.lat, fix.lon)).name; } catch (e) { /* hors ligne : les coordonnées suffisent */ }
      show();
    }, () => toast('Position non disponible : le son sera rangé à la journée'), { enableHighAccuracy: true, timeout: 15000 });
  }
  if (!here) hereFix = null;
  let dlg = $('#dictaView');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'dictaView'; dlg.className = 'dicta-view'; document.body.append(dlg);
    // fermé = on arrête ce qui tourne (le son est gardé), et le Journal se remet à jour
    dlg.addEventListener('close', () => { $$('.dicta button', dlg).forEach((b) => b.rec?.stop()); dlg.replaceChildren(); if (currentTab === 'carnet') setTimeout(renderCarnet, 300); });
  }
  // les lieux du jour d'abord, puis les autres du voyage
  const places = [...t.places].sort((a, b) => (b.dayId === d.id) - (a.dayId === d.id) || a.name.localeCompare(b.name, 'fr'));
  // en-tête = où l'on est (le choix fait titre) ; le jour où c'est rangé vient en petit dessous
  dlg.innerHTML = `<label class="dicta-where"><small>Où suis-je ?</small><select data-spot><option value="">Journal du jour</option><option value="__here"${here ? ' selected' : ''}>${esc(here ? hereFix.name : 'Ma position')}</option>${places.map((x) => `<option value="${x.id}"${x === p ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <p class="dicta-day">Rangé dans le journal : ${esc(dayTitle(d))}${d.date ? ', ' + esc(d.date === localISO() ? 'aujourd\'hui' : fmtDate(d.date)) : ''}</p>
    ${dictaBlock(d, p)}
    <div class="row"><span class="grow"></span><button type="button" class="btn" data-close>Fermer</button></div>`;
  $('[data-close]', dlg).onclick = () => dlg.close();
  $('[data-spot]', dlg).onchange = (e) => { $$('.dicta button', dlg).forEach((b) => b.rec?.stop()); openDicta(e.target.value); };
  bindDicta(dlg, p ? { spot: p.id } : here ? { here: hereFix } : {});
  if (dlg.open) return;
  dlg.showModal();
  // GPS déjà autorisé : on choisit tout seul le lieu à moins d'un kilomètre (sans jamais demander l'autorisation ici)
  navigator.permissions?.query({ name: 'geolocation' }).then((s) => s.state === 'granted' && navigator.geolocation.getCurrentPosition((pos) => {
    const me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    const near = places.filter((x) => x.lat != null).sort((a, b) => haversine(me, a) - haversine(me, b))[0];
    if (near && haversine(me, near) < 1000 && dlg.open && !$('[data-spot]', dlg).value && !$('.dicta.on', dlg)) openDicta(near.id);
  })).catch(() => {});
}

/* Le dictaphone : on parle, le texte s'écrit (Web Speech, fr-FR). Sans elle (iPhone en app installée, micro refusé),
   le micro du clavier fait la même chose : on ouvre le clavier et on le dit. */
function dictate(ta, btn) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const keyboard = () => { ta.focus(); toast('Touchez le micro du clavier et parlez', 4000); };
  if (btn.rec) return btn.rec.stop();
  if (busy(btn)) return;
  if (!SR) return keyboard();
  const live = liveOf(btn); let heard = Date.now(), stopped = false, r = null;
  const sess = btn.rec = { stop: () => { stopped = true; r?.stop(); } };
  // arrêt tout seul 3,5 s après la dernière parole
  const quiet = setInterval(() => { if (Date.now() - heard > 3500) sess.stop(); }, 500);
  const finish = () => { clearInterval(quiet); btn.rec = null; onAir(btn, false); };
  const listen = () => {
    r = new SR(); r.lang = 'fr-FR'; r.continuous = true; r.interimResults = true;
    let done = 0, last = '';
    // ce qu'on dit s'affiche en direct sous le dictaphone ; seules les phrases comprises vont dans le texte
    r.onresult = (e) => {
      let now = '';
      for (let i = done; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim();
        if (!e.results[i].isFinal) { now += ' ' + t; continue; }
        // Android renvoie parfois la phrase entière depuis le début : on n'ajoute que la suite
        const add = last && t.startsWith(last) ? t.slice(last.length).trim() : t; last = t; done = i + 1;
        if (add) { ta.value = (ta.value.trimEnd() ? ta.value.trimEnd() + ' ' : '') + add; ta.dispatchEvent(new Event('input')); }
      }
      live.textContent = now.trim() || 'Blablabla…'; heard = Date.now(); hears(btn);
    };
    r.onerror = (e) => {
      if (/not-allowed/.test(e.error)) { stopped = true; keyboard(); }
      else if (!/no-speech|aborted/.test(e.error)) { stopped = true; toast('Le dictaphone n\'entend rien, réessayez'); }
    };
    // le téléphone coupe parfois tout seul après un silence : on relance tant que les 3,5 s ne sont pas passées
    r.onspeechstart = () => { heard = Date.now(); hears(btn); };
    r.onend = () => (stopped ? finish() : listen());
    try { r.start(); } catch (e) { stopped = true; finish(); keyboard(); }
  };
  listen();
  if (!btn.rec) return;
  // pas de vumètre ici : sur Android, ouvrir le micro une 2e fois coupe la dictée sans erreur
  onAir(btn, true, 'Blablabla…');
}
/* Vumètre : cinq barres entre les bobines, chacune suit une bande du vrai son du micro.
   Silence = plat, plus on parle fort, plus elles montent. Les bobines tournent tant qu'il y a du son. */
function meter(btn, stream, alive, each, loud) {
  try {
    const ac = new AudioContext(), an = ac.createAnalyser(); an.fftSize = 64;
    const f = new Uint8Array(an.frequencyBinCount), bars = [...btn.closest('.dicta').querySelectorAll('.dicta-vu i')];
    ac.createMediaStreamSource(stream).connect(an);
    const tick = () => {
      if (!alive()) { bars.forEach((b) => (b.style.transform = '')); return ac.close(); }
      an.getByteFrequencyData(f);
      bars.forEach((b, i) => (b.style.transform = 'scaleY(' + (1 + 5 * f[1 + i] / 255).toFixed(2) + ')'));   // la voix est dans les premières bandes
      if (Math.max(...f.slice(1, 6)) > 90) { hears(btn); loud?.(); }
      each?.(); requestAnimationFrame(tick);
    };
    tick();
  } catch (e) { /* sans vumètre : la dictée ou l'enregistrement continue */ }
}
const busy = (btn) => btn.closest('.dicta').classList.contains('on');   // une seule touche à la fois, comme un vrai dictaphone
const liveOf = (btn) => btn.closest('.jday-say').nextElementSibling;
const onAir = (btn, on, say = '') => {
  btn.closest('.dicta').classList.toggle('on', on); btn.setAttribute('aria-pressed', on);
  if (!on) btn.closest('.dicta').classList.remove('hears');
  liveOf(btn).textContent = say;
};
// les bobines ne tournent que quand une voix ou un son arrive : on voit que c'est pris
const hears = (btn, on = true) => {
  const dev = btn.closest('.dicta'); dev.classList.toggle('hears', on);
  clearTimeout(dev.hearT); if (on) dev.hearT = setTimeout(() => dev.classList.remove('hears'), 900);
};

/* Les sons suivent aussi la synchro entre appareils, sans Drive (Anthony, 11/12) : chaque son va dans des documents
   Firestore à clé tirée au hasard (k), en f morceaux de 600 000 signes (k-0, k-1…) ; sa fiche dans d.photos ({id, at, len, s, h, t, k, f})
   voyage avec le reste. Un appareil qui voit une fiche sans le son va le chercher ; un son pas encore parti part. */
const SOUND_CHUNK = 600000;
// même forme que les documents de synchro : la règle Firestore n'accepte que data + updatedAt, et interdit d'effacer
const soundDoc = (text) => JSON.stringify({ fields: { data: { stringValue: text }, updatedAt: { integerValue: String(Date.now()) } } });
const soundHit = (placeId) => { for (const t of state.trips) { const p = [...t.days, ...t.places].find((x) => x.id === placeId); if (p) return { t, p }; } };
const b64Of = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
let soundBusy = false;
async function syncSounds() {
  if (!state.syncCode || !syncReady() || !navigator.onLine || soundBusy) return;
  soundBusy = true; let got = false;
  try {
    const all = await PhotoDB.all(), have = new Set(all.map((x) => x.id));
    for (const t of state.trips) for (const p of [...t.days, ...t.places]) for (const ph of p.photos || []) {
      if (!ph.k || have.has(ph.id)) continue;
      let b64 = '';
      for (let i = 0; i < ph.f; i++) { const r = await fetch(syncUrl(ph.k + '-' + i)); if (!r.ok) throw new Error(r.status); b64 += (await r.json()).fields.data.stringValue; }
      const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      await PhotoDB.add({ id: ph.id, placeId: p.id, tripId: t.id, placeName: p.name || p.label || '', at: ph.at, name: '', audio: true, type: ph.t, len: ph.len, spot: ph.s, here: ph.h, big: u.buffer, driveId: ph.d, pending: !ph.d });
      got = true;
    }
    for (const rec of all) {
      const hit = rec.audio && rec.big && soundHit(rec.placeId);
      if (!hit || hit.p.photos?.some((x) => x.id === rec.id && x.k)) continue;
      const b64 = await b64Of(asBlob(rec)), k = newSyncCode(), f = Math.max(1, Math.ceil(b64.length / SOUND_CHUNK));
      for (let i = 0; i < f; i++) {
        const r = await fetch(syncUrl(k + '-' + i), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: soundDoc(b64.slice(i * SOUND_CHUNK, (i + 1) * SOUND_CHUNK)) });
        if (!r.ok) throw new Error(r.status);
      }
      const old = hit.p.photos?.find((x) => x.id === rec.id);
      hit.p.photos = [...(hit.p.photos || []).filter((x) => x.id !== rec.id), { ...old, id: rec.id, at: rec.at, len: rec.len, s: rec.spot, h: rec.here, t: rec.type, k, f }];
      if (hit.t === trip()) save(); else { hit.t.updatedAt = Date.now(); stampChanges(hit.t); store(); scheduleSync(); }
    }
  } catch (e) { /* réseau : on réessaie à la prochaine synchro */ } finally { soundBusy = false; }
  if (got && currentTab === 'carnet' && !userIsTyping() && !$('.dicta.on')) renderCarnet();
}
document.addEventListener('mv:synced', () => setTimeout(syncSounds, 500));
setTimeout(syncSounds, 4000);

/* Enregistrer le son pour de vrai (un train, des mouettes) : gardé sur l'appareil avec les photos (PhotoDB, audio: true),
   envoyé sur le Drive comme elles ; le lien Drive est dans d.photos du jour. */
async function recordSound(d, btn, done, extra) {
  if (btn.rec) return btn.rec.stop();
  if (busy(btn)) return;
  if (!window.MediaRecorder) return toast('Ce téléphone ne sait pas enregistrer ici');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return toast('Le micro est refusé : autorisez-le dans les réglages du téléphone', 4000); }
  const r = btn.rec = new MediaRecorder(stream, { audioBitsPerSecond: 48000 }), parts = [], at = Date.now();
  r.ondataavailable = (e) => parts.push(e.data);
  r.onstop = async () => {
    stream.getTracks().forEach((x) => x.stop()); btn.rec = null; onAir(btn, false);
    try {
      // gardé en octets bruts : Chrome sur Android refuse parfois de ranger dans IndexedDB le Blob sorti du MediaRecorder
      const type = (r.mimeType || parts[0]?.type || 'audio/webm');
      await PhotoDB.add({ id: uid(), placeId: d.id, placeName: dayTitle(d), tripId: trip().id, at, audio: true, type, ...extra,
        len: Math.round((Date.now() - at) / 1000), big: await new Blob(parts).arrayBuffer(), pending: true });
      window.mvDrive?.kick(); syncSounds(); done();
    } catch (e) { toast('Le son n\'a pas pu être gardé sur ce téléphone (' + e.name + ')', 5000); }
  };
  r.start(); onAir(btn, true, 'Ça enregistre… touchez encore « son » pour arrêter');
  meter(btn, stream, () => btn.rec === r, () => {
    const s = Math.round((Date.now() - at) / 1000);
    liveOf(btn).textContent = 'Ça enregistre ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' · touchez encore « son » pour arrêter';
  });
}
/* Les sons du jour : une mini-cassette chacun, l'heure écrite sur l'étiquette. Toucher = écouter, la poubelle = effacer (deux appuis). */
let player = null, sliding = false;
async function drawTapes(box, d) {
  const l = await PhotoDB.byPlace(d.id).catch(() => []);
  const SHELLS = ['--dicta-grille', '--dicta-body-dark', '--dicta-window']; // rose, crème, violet de la fenêtre (Anthony)
  box.innerHTML = l.map((s, i) => `<span class="tape"><button type="button" class="tape-play" style="--shell:var(${SHELLS[i % 3]})" data-play="${s.id}" aria-label="Écouter le son de ${esc(clockOf(s.at))}">
      <span class="tape-label"><b>${esc(clockOf(s.at))}</b><small>${Math.floor(s.len / 60)}:${String(s.len % 60).padStart(2, '0')}</small>${(s.spot ? placeById(s.spot)?.name : s.here?.name) ? '<em>' + esc(s.spot ? placeById(s.spot).name : s.here.name) + '</em>' : ''}</span>
      <span class="tape-win" aria-hidden="true"><i></i><i></i></span></button>
    <button type="button" class="icon-btn" data-erase="${s.id}" aria-label="Effacer ce son">${icon('trash')}</button></span>`).join('');
  const dev = box.closest('.jday, dialog')?.querySelector('.dicta');
  const stop = () => { player?.pause(); player = null; $$('.tape.on').forEach((x) => x.classList.remove('on')); $$('.dicta.playing, .dicta.loaded').forEach((x) => x.classList.remove('playing', 'loaded')); };
  // comme en vrai : la trappe du dictaphone voisin s'ouvre, la cassette vient s'y poser (back : elle ressort et retourne à sa place), la trappe se referme
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const slide = async (b, back) => {
    const dev = b.closest('.jday, dialog')?.querySelector('.dicta'), w = dev?.querySelector('.dicta-window');
    if (!w) return dev?.classList.toggle('loaded', !back);
    dev.classList.add('open'); if (back) dev.classList.remove('loaded'); await wait(280);
    const a = b.getBoundingClientRect(), z = w.getBoundingClientRect(), c = b.cloneNode(true);
    Object.assign(c.style, { position: 'fixed', left: a.left + 'px', top: a.top + 'px', margin: 0, zIndex: 50, pointerEvents: 'none', transformOrigin: '50% 50%' });
    (b.closest('dialog') || document.body).append(c);
    const dx = z.left + z.width / 2 - a.left - a.width / 2, dy = z.top + z.height / 2 - a.top - a.height / 2, k = z.width / a.width;
    await c.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy - 46}px) scale(${k * 1.15}) rotate(-4deg)`, offset: .7 },
      { transform: `translate(${dx}px, ${dy}px) scale(${k})` }], { duration: 750, easing: 'cubic-bezier(.45,0,.3,1)', fill: 'forwards', direction: back ? 'reverse' : 'normal' }).finished.catch(() => {});
    if (back) b.parentNode.classList.remove('on'); else dev.classList.add('loaded');
    c.remove(); dev.classList.remove('open'); await wait(300);
  };
  // la cassette en place ressort d'abord (fin du son, touche lecture, ou une autre cassette)
  const eject = async () => {
    const o = $('.tape.on .tape-play'); player?.pause(); player = null; $$('.dicta.playing').forEach((x) => x.classList.remove('playing'));
    if (o) await slide(o, true); stop();
  };
  $$('[data-play]', box).forEach((b) => b.addEventListener('click', async () => {
    if (sliding) return; sliding = true;
    const was = $('.tape.on .tape-play'); await eject();
    if (was !== b) {
      b.parentNode.classList.add('on'); await slide(b);
      player = new Audio(urlOf(l.find((s) => s.id === b.dataset.play), 'big'));
      player.onended = eject;
      player.play().then(() => dev?.classList.add('playing'), () => { stop(); toast('Impossible de lire ce son ici'); });
    }
    sliding = false;
  }));
  $$('[data-erase]', box).forEach((b) => b.addEventListener('click', async () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.classList.add('sure'); return toast('Touchez encore la poubelle pour effacer ce son'); }
    const rec = l.find((s) => s.id === b.dataset.erase);
    const e = soundHit(rec.placeId)?.p.photos?.find((x) => x.id === rec.id);
    for (let i = 0; e?.k && i < e.f; i++) fetch(syncUrl(e.k + '-' + i), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: soundDoc('') }).catch(() => {});  // shortcut: hors réseau, les morceaux restent en ligne (clé secrète)
    await PhotoDB.del(rec.id); window.mvDrive?.removed(rec); drawTapes(box, d);
  }));
}
/* La boîte à cassettes : tous les sons du voyage, rangés par jour ; on en touche une, le dictaphone la joue. */
async function openTapeBox() {
  const t = trip(), all = await PhotoDB.all().catch(() => []);
  const days = t.days.filter((d) => all.some((x) => x.audio && x.placeId === d.id));
  let dlg = $('#tapeBox');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'tapeBox'; dlg.className = 'dicta-view'; document.body.append(dlg); dlg.addEventListener('close', () => { player?.pause(); player = null; }); }
  dlg.innerHTML = `<h3 class="tapebox-title">Ma boîte à cassettes</h3>
    <div class="dicta tapebox-player"><i class="dicta-lamp" aria-hidden="true"></i><span class="dicta-grille"></span><span class="dicta-window"><span class="reel"></span><span class="reel"></span></span>
      <span class="dicta-keys"><button type="button" class="dicta-playkey" aria-label="Arrêter la cassette"></button></span><span class="dicta-legend" aria-hidden="true"><span>lecture</span></span></div>
    ${days.length ? days.map((d) => `<div class="tapebox-day"><b>${esc(dayTitle(d))}</b>${d.date ? ' <small>' + esc(fmtDate(d.date)) + '</small>' : ''}<div class="tapes" data-tapes="${d.id}"></div></div>`).join('')
      : '<p class="muted">Pas encore de cassette. Touchez « son » sur le dictaphone (Journal ou bouton de la carte) pour garder un bruit du voyage.</p>'}
    <div class="row"><span class="grow"></span><button type="button" class="btn" data-close>Fermer</button></div>`;
  $('[data-close]', dlg).onclick = () => dlg.close();
  $('.dicta-playkey', dlg).onclick = () => player?.onended?.();
  $$('[data-tapes]', dlg).forEach((box) => drawTapes(box, dayById(box.dataset.tapes)));
  dlg.showModal();
}
const clockOf = (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/* ================= Firestore (même projet gratuit que la synchro) ================= */
async function fsGet(code) {
  const r = await fetch(syncUrl(code));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return JSON.parse(j.fields?.data?.stringValue || 'null');
}
async function fsPut(code, data) {
  const r = await fetch(syncUrl(code), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { data: { stringValue: JSON.stringify(data) }, updatedAt: { integerValue: String(Date.now()) } } }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
}
const appBase = () => location.origin + location.pathname.replace(/[^/]*$/, '');

/* ================= partage du planning en lecture seule ================= */
// Un instantané du planning (avec heures et trajets déjà calculés) est publié sous un code secret ;
// la page voir.html l'affiche, sans rien pouvoir modifier. Il est republié après chaque changement.
async function buildSnapshot(t) {
  {  // placesOfDay() et legsFor() lisent le voyage courant : on ne publie que celui qui est ouvert
    const days = [];
    for (const d of t.days) {
      const list = placesOfDay(d.id);
      const legs = list.length > 1 ? (await legsFor(list, state.mode, false)).legs : [];
      const arr = arrivalsOf(d, list, legs); const tmin = arr.end;
      const places = list.map((p, i) => ({ name: p.name, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), city: p.city || '', at: Math.round(arr.arrivals[i]), dur: p.duration || 0, note: p.note || '', done: !!p.done }));
      // notes au crayon (repas, trajets) : glissées entre les lieux à l'affichage
      const notes = slotsOf(d).map((x) => ({ at: x.at ? parseHHMM(x.at) : null, end: x.end ? parseHHMM(x.end) : null, text: x.text, note: x.note || '', kind: x.kind || 'note' }));
      days.push({ title: dayTitle(d), date: d.date || '', color: dayColor(d.id), places, notes,
        legs: legs.map((l) => ({ dur: Math.round(l.dur), dist: Math.round(l.dist || 0), how: l.how || MODES[state.mode].how, approx: !!l.approx && !l.manual })),
        end: Math.round(tmin) });
    }
    const other = t.places.filter((p) => !p.dayId).map((p) => ({ name: p.name, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), city: p.city || '', note: p.note || '' }));
    return { v: 1, name: t.name, days, other, at: Date.now() };
  }
}
const shareTimers = {};
async function publishShare(t, manual = false) {
  if (!t.shareCode || t.id !== trip().id) return;
  try {
    await fsPut(t.shareCode, { share: await buildSnapshot(t) });
    t.sharedAt = Date.now(); store();
    if (manual) toast('Planning partagé mis à jour');
  } catch (e) { if (manual) toast('Partage impossible pour l\'instant (réseau ?)'); }
}
function shareSection(t) {
  if (!syncReady()) return '';
  const link = t.shareCode ? appBase() + 'voir.html#' + t.shareCode : '';
  return `<h3>Montrer le planning à mes proches</h3>
    ${t.shareCode ? `<p class="muted">Ce lien montre le planning de « ${esc(t.name)} » jour par jour, avec la carte et les heures. Il se met à jour tout seul quand vous changez le voyage. Personne ne peut le modifier, et vos souvenirs n'y sont pas.</p>
      <div class="share-link">${esc(link)}</div>
      <div class="row wrap"><button class="btn" id="shareSend">Envoyer le lien</button><button class="btn light" id="shareOpen">Voir comme eux</button>
        <button class="btn danger" id="shareStop">Arrêter le partage</button></div>`
    : `<p class="muted">Un lien à envoyer par message : vos proches voient le planning sur une jolie page, sans installer l'app, et peuvent l'imprimer.</p>
      <button class="btn" id="shareOn">Créer le lien du planning</button>`}`;
}
function bindShare(el, t) {
  $('#shareOn', el)?.addEventListener('click', async () => {
    t.shareCode = newSyncCode(); save();
    toast('Création du lien…', 1500);
    await publishShare(t, true); renderCarnet();   // hors réseau : le dire, pas un lien vide en silence
  });
  $('#shareSend', el)?.addEventListener('click', async () => {
    playEnvelope(t.name, 'Le planning, jour par jour');
    await publishShare(t);
    sendLink(appBase() + 'voir.html#' + t.shareCode, 'Planning : ' + t.name, 'Voici le planning de mon voyage « ' + t.name + ' » :');
  });
  $('#shareOpen', el)?.addEventListener('click', async () => { await publishShare(t); window.open('voir.html#' + t.shareCode, '_blank'); });
  $('#shareStop', el)?.addEventListener('click', async () => {
    if (!(await ask('Arrêter le partage ?', 'Le lien envoyé n\'affichera plus rien.', 'Arrêter', true))) return;
    try { await fsPut(t.shareCode, { share: null, stopped: true }); } catch (e) { /* le lien restera figé */ }
    t.shareCode = null; save(); renderCarnet();
  });
}
/* L'enveloppe : en envoyant un lien, une carte postale glisse dans une enveloppe, le rabat se ferme,
   un cachet de cire la scelle et elle s'envole. Purement décoratif : l'envoi part tout de suite
   (le partage du téléphone exige d'être lancé par le toucher). Styles : objets.css. */
function playEnvelope(title, line) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  $('.env-overlay')?.remove();
  const o = document.createElement('div'); o.className = 'env-overlay'; o.setAttribute('aria-hidden', 'true');
  o.innerHTML = `<div class="env"><div class="env-back"></div>
    <div class="env-card"><span class="env-stamp"></span><b>${esc(title)}</b><span>${esc(line)}</span></div>
    <div class="env-front"></div><div class="env-flap"></div><div class="env-seal">M</div></div>`;
  document.body.append(o);
  navigator.vibrate?.([0, 900, 14]);
  setTimeout(() => o.remove(), 2300);
}
async function sendLink(url, title, text) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Lien copié : collez-le dans un message'); } catch (e) { toast(url, 9000); }
}

/* ================= voyage préparé à plusieurs ================= */
// Chaque voyage partagé a son propre code (différent du code de synchro personnel).
// Le document en ligne contient le voyage entier ; chaque appareil le fusionne avec sa copie élément par élément :
// deux personnes qui ajoutent chacune un lieu en même temps gardent les deux.
// Pour cela, chaque champ modifié reçoit une date (trip.fu, « id.champ » ou « table.clé » ou « champ »), chaque
// élément modifié aussi (u), et chaque élément supprimé est noté dans trip.deletedIds. Deux téléphones qui changent
// chacun un champ différent du même lieu (ou une clé différente de punched, legModes, flights…) gardent les deux.
const snaps = {};  // tripId -> {leaves, ids} : état connu pour repérer ce qui a changé
const idArrays = (t) => Object.keys(t).filter((k) => Array.isArray(t[k]) && t[k].length && t[k].every((x) => x && typeof x === 'object' && x.id));
const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
const SKIP = new Set(['updatedAt', 'deletedIds', 'fu']);
function leaves(t) {
  const out = {}, arrs = idArrays(t);
  for (const k of arrs) for (const x of t[k]) for (const [f, v] of Object.entries(x)) if (f !== 'u') out[x.id + '.' + f] = JSON.stringify(v);
  for (const [k, v] of Object.entries(t)) {
    if (SKIP.has(k) || arrs.includes(k)) continue;
    if (isMap(v)) for (const [s, w] of Object.entries(v)) out[k + '.' + s] = JSON.stringify(w);
    else out[k] = JSON.stringify(v);
  }
  return out;
}
function snapshotTrip(t) { snaps[t.id] = { leaves: leaves(t), ids: new Set(idArrays(t).flatMap((k) => t[k].map((x) => x.id))) }; }
function stampChanges(t) {
  const old = snaps[t.id]; if (!old) return snapshotTrip(t);
  const now = Date.now(), cur = leaves(t), items = new Map();
  for (const k of idArrays(t)) for (const x of t[k]) items.set(x.id, x);
  for (const p of new Set([...Object.keys(old.leaves), ...Object.keys(cur)])) {
    if (old.leaves[p] === cur[p]) continue;
    const id = p.slice(0, p.lastIndexOf('.'));
    if (old.ids.has(id) && !items.has(id)) continue;  // élément supprimé : noté plus bas
    (t.fu ||= {})[p] = now;
    if (items.has(id)) items.get(id).u = now;
  }
  for (const id of old.ids) if (!items.has(id)) (t.deletedIds ||= {})[id] = now;
  // on oublie les suppressions de plus de 60 jours
  for (const [id, at] of Object.entries(t.deletedIds || {})) if (now - at > 60 * 86400000) delete t.deletedIds[id];
  snapshotTrip(t);
}
// champ par champ, le changement daté le plus récent gagne ; à égalité (jamais daté), x gagne
function mix(x, y, tx, ty, pre) {
  const r = { ...x };
  for (const f of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (f === 'u' || !((ty.fu?.[pre + f] || 0) > (tx.fu?.[pre + f] || 0))) continue;
    if (f in y) r[f] = y[f]; else delete r[f];
  }
  return r;
}
function mergeTrip(a, b) {
  if (!b) return a; if (!a) return b;
  const newer = (a.updatedAt || 0) >= (b.updatedAt || 0) ? a : b, older = newer === a ? b : a;
  const out = { ...newer };
  const del = { ...(older.deletedIds || {}) };
  for (const [k, v] of Object.entries(newer.deletedIds || {})) del[k] = Math.max(v, del[k] || 0);
  out.deletedIds = del;
  const keys = new Set([...idArrays(a), ...idArrays(b)]);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP.has(k) || keys.has(k)) continue;
    if (isMap(newer[k]) || isMap(older[k])) {
      const m = mix(isMap(newer[k]) ? newer[k] : {}, isMap(older[k]) ? older[k] : {}, newer, older, k + '.');
      if (k in newer || Object.keys(m).length) out[k] = m;
    } else if ((older.fu?.[k] || 0) > (newer.fu?.[k] || 0)) { if (k in older) out[k] = older[k]; else delete out[k]; }
  }
  const alive = new Set();
  for (const k of keys) {
    const A = Array.isArray(newer[k]) ? newer[k] : [], B = Array.isArray(older[k]) ? older[k] : [];
    const pick = {};
    for (const x of B) pick[x.id] = [x, older];
    for (const x of A) { const c = pick[x.id]; pick[x.id] = !c ? [x, newer] : (x.u || 0) >= (c[0].u || 0)
      ? [mix(x, c[0], newer, older, x.id + '.'), newer] : [mix(c[0], x, older, newer, x.id + '.'), older]; }
    const order = [...A.map((x) => x.id), ...B.map((x) => x.id).filter((id) => !A.some((y) => y.id === id))];
    out[k] = order.map((id) => pick[id][0]).filter((x) => !(del[x.id] && del[x.id] >= (x.u || 0)));
    for (const x of out[k]) alive.add(x.id);
  }
  const fu = { ...(older.fu || {}) };
  for (const [p, v] of Object.entries(newer.fu || {})) fu[p] = Math.max(v, fu[p] || 0);
  for (const p of Object.keys(fu)) { const id = p.slice(0, p.lastIndexOf('.')); if (del[id] && !alive.has(id)) delete fu[p]; }
  if (Object.keys(fu).length) out.fu = fu; else delete out.fu;
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  // un lieu dont le jour a disparu redevient « à placer »
  if (Array.isArray(out.places) && Array.isArray(out.days)) {
    const dayIds = new Set(out.days.map((d) => d.id));
    out.places = out.places.map((p) => (p.dayId && !dayIds.has(p.dayId) ? { ...p, dayId: null } : p));
  }
  return out;
}
const groupBusy = {}, groupSeen = {}; let groupTimer = null;
// même principe que la synchro personnelle (app.js) : fusion élément par élément, et l'envoi ne passe
// que si personne n'a écrit depuis notre lecture (sinon on relit et on refusionne)
async function groupSync(t, manual = false) {
  const code = t?.group?.code; if (!code || groupBusy[code]) return;
  if (!navigator.onLine) { if (manual) toast('Pas de réseau : le voyage partagé se mettra à jour plus tard'); return; }
  if (!manual && userIsTyping()) { clearTimeout(groupTimer); groupTimer = setTimeout(() => groupSync(trip()), 3000); return; }
  groupBusy[code] = true;
  try {
    stampChanges(t);
    for (let tries = 0; ; tries++) {
      const { time, data } = await fsRead(code);
      const rt = data?.trip;
      const cur = state.trips.find((x) => x.id === t.id) || t;
      const merged = mergeOneTrip(cur, rt && rt.id === t.id ? { ...rt, group: cur.group, shareCode: cur.shareCode, sharedAt: cur.sharedAt } : cur);
      merged.group = cur.group;
      const i = state.trips.findIndex((x) => x.id === t.id);
      const changedHere = !same(merged, cur) || state.trips[i] !== merged;
      if (i >= 0) state.trips[i] = merged;
      snapshotTrip(merged);
      if (changedHere) { store(); scheduleSync(); if (state.currentTripId === merged.id) renderAll(); }
      const { group, shareCode, sharedAt, ...shared } = merged;  // le lien de lecture et le code restent propres à chacun
      const { group: g2, shareCode: s2, sharedAt: a2, ...remoteShared } = rt || {};
      if (rt && same(shared, remoteShared)) { groupSeen[code] = time; break; }
      const t2 = await fsWrite(code, { group: 1, trip: shared }, time);
      if (t2 !== null) { groupSeen[code] = t2; break; }
      if (tries >= 4) throw new Error('trop de changements en même temps');
    }
    const now = state.trips.find((x) => x.id === t.id);
    if (now?.group) now.group = { ...now.group, at: Date.now() };
    store();
    if (manual) toast('Voyage partagé à jour');
  } catch (e) {
    if (manual) toast('Mise à jour impossible pour l\'instant');
  } finally { groupBusy[code] = false; }
}
function groupSection(t) {
  if (!syncReady()) return '';
  if (!t.group) return `<h3>Préparer ce voyage à plusieurs</h3>
    <p class="muted">Pour un voyage en famille ou entre amis : vos proches reçoivent une invitation, et chacun peut ajouter des lieux, changer le planning ou le budget depuis son téléphone. Tout le monde voit les changements des autres.</p>
    <button class="btn light" id="groupOn">Inviter des proches à le préparer</button>`;
  const when = t.group.at ? 'Mis à jour à ' + new Date(t.group.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : 'Pas encore mis à jour';
  return `<h3>Voyage préparé à plusieurs</h3>
    <p class="muted">Toutes les personnes qui ont ouvert l'invitation peuvent modifier « ${esc(t.name)} ». Les changements de chacun arrivent tout seuls chez les autres en quelques secondes. Gardez l'invitation pour vos proches : elle donne le droit de modifier le voyage. ${esc(when)}.</p>
    <div class="row wrap"><button class="btn" id="groupSend">Envoyer l'invitation</button>
      <button class="btn danger" id="groupOff">Quitter le groupe</button></div>`;
}
const inviteUrl = (t) => appBase() + '#rejoindre=' + t.group.code;
function bindGroup(el, t) {
  $('#groupOn', el)?.addEventListener('click', async () => {
    t.group = { code: newSyncCode(), at: 0 }; save();
    await groupSync(t);
    renderCarnet();
    playEnvelope(t.name, 'Viens le préparer avec moi'); sendLink(inviteUrl(trip()), 'Voyage : ' + t.name, 'Viens préparer le voyage « ' + t.name + ' » avec moi :');
  });
  $('#groupSend', el)?.addEventListener('click', () => playEnvelope(t.name, 'Viens le préparer avec moi') || sendLink(inviteUrl(t), 'Voyage : ' + t.name, 'Viens préparer le voyage « ' + t.name + ' » avec moi :'));
  $('#groupOff', el)?.addEventListener('click', async () => {
    if (!(await ask('Quitter le groupe ?', 'Vous gardez votre copie du voyage, mais elle ne sera plus mise à jour avec celle des autres.', 'Quitter', true))) return;
    delete t.group; save(); renderCarnet();
  });
}
/** Ouverture d'une invitation : …/#rejoindre=CODE */
async function joinFromHash() {
  const m = location.hash.match(/rejoindre=([a-z0-9-]{24,})/i); if (!m) return;
  history.replaceState(null, '', location.pathname);
  const code = m[1].toLowerCase();
  let data;
  try { data = await fsGet(code); } catch (e) { return toast('Invitation illisible pour l\'instant (réseau ?). Rouvrez le lien plus tard.', 5000); }
  const rt = data?.trip;
  if (!rt || !Array.isArray(rt.places)) return toast('Cette invitation n\'existe plus.', 4000);
  const mine = state.trips.find((x) => x.id === rt.id);
  if (mine?.group?.code === code) { state.currentTripId = mine.id; store(); renderAll(); setTimeout(fitAll, 100); return toast('Vous êtes déjà dans ce voyage'); }
  if (!(await ask('Rejoindre « ' + rt.name + ' » ?', rt.places.length + ' lieux, ' + (rt.days || []).length + ' jours. Vous pourrez le modifier avec les autres, et vous verrez leurs changements.', 'Rejoindre'))) return;
  const t = mergeTrip(mine, { ...rt, days: rt.days || [] });
  t.group = { code, at: Date.now() };
  if (mine) state.trips[state.trips.indexOf(mine)] = t; else state.trips.push(t);
  delete (state.deleted || {})[t.id];
  state.currentTripId = t.id; snapshotTrip(t);
  store(); scheduleSync(); routeLayer.clearLayers(); renderAll(); setTimeout(fitAll, 100);
  toast('Voyage ajouté. Il se met à jour avec celui des autres.', 4000);
}

/* ================= branchements ================= */
for (const t of state.trips) snapshotTrip(t);
document.addEventListener('mv:save', () => {
  const t = trip(); if (!t) return;
  stampChanges(t); store();
  if (t.group) { clearTimeout(groupTimer); groupTimer = setTimeout(() => groupSync(trip()), 2500); }
  if (t.shareCode) { clearTimeout(shareTimers[t.id]); shareTimers[t.id] = setTimeout(() => publishShare(t), 15000); }
});
// après la synchro personnelle, des voyages peuvent avoir été remplacés : on repart de leur état
document.addEventListener('mv:synced', () => { for (const t of state.trips) snapshotTrip(t); });
// pour la synchro personnelle (app.js) : fusion élément par élément et repérage des changements
window.mvMergeTrip = mergeTrip;
window.mvStampAll = () => { for (const t of state.trips) stampChanges(t); };
window.mvSnapAll = () => { for (const t of state.trips) snapshotTrip(t); };
// les changements des autres arrivent quand on revient sur l'app, et tant qu'elle est ouverte :
// toutes les 20 s on regarde seulement la date du voyage en ligne, et on ne lit le reste que s'il a bougé
const pullGroups = () => { if (document.visibilityState === 'visible') for (const t of state.trips) if (t.group) groupSync(t); };
document.addEventListener('visibilitychange', pullGroups);
window.addEventListener('online', pullGroups);
setInterval(async () => {
  if (document.visibilityState !== 'visible' || !navigator.onLine) return;
  for (const t of state.trips) {
    const code = t.group?.code; if (!code || groupBusy[code]) continue;
    try { const { time } = await fsRead(code, true); if (time !== groupSeen[code]) groupSync(t); } catch (e) { /* réseau : on réessaiera */ }
  }
}, 20000);
setTimeout(pullGroups, 2500);
window.addEventListener('hashchange', joinFromHash);
setTimeout(joinFromHash, 300);
