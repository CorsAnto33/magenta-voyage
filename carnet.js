'use strict';
/* Carnet de voyage : journal (mes photos, mes notes, « visité »), carte des pays visités à colorier,
   statistiques, partage du planning en lecture seule, et voyage préparé à plusieurs (co-édition).
   Ce fichier s'appuie sur app.js (chargé avant) : state, trip(), save(), store(), openModal(), toast()…
   Les photos restent sur l'appareil (IndexedDB) : la synchro n'emporte que les textes. */

/* ================= photos personnelles (IndexedDB) ================= */
const PhotoDB = (() => {
  let dbp = null;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('mv-carnet', 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore('photos', { keyPath: 'id' });
      s.createIndex('placeId', 'placeId');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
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
const blobUrls = new Map();  // évite de recréer une URL à chaque affichage
function urlOf(rec, which = 'thumb') {
  const k = rec.id + which;
  if (!blobUrls.has(k)) blobUrls.set(k, URL.createObjectURL(rec[which]));
  return blobUrls.get(k);
}

const todayISO = () => localISO();
function setVisited(p, on) {
  p.done = on;
  p.visitedAt = on ? (p.visitedAt || todayISO()) : null;
}

/** Un lieu est supprimé : ses photos ne le sont pas. Elles restent sur l'appareil et dans l'album, avec le nom du lieu,
 *  et leurs liens Drive passent dans trip.loosePhotos pour que les autres appareils les gardent aussi. */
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
    el.innerHTML = `<div class="journal">
      <div class="journal-head">
        <span class="journal-title">Mon carnet</span>
        <div class="visit-line">
          <label class="visit-check"><input type="checkbox" ${p.done ? 'checked' : ''}><span class="box"></span>
            ${p.done ? 'Visité le' : 'Pas encore visité'}</label>
          ${p.done ? `<label class="visit-date" title="Changer la date">
            <span class="visit-date-ink">${p.visitedAt ? esc(fmtVisit(p.visitedAt)) : '…'}</span>
            <input type="date" value="${esc(p.visitedAt || '')}" max="${localISO()}" aria-label="Date de la visite"></label>` : ''}
        </div>
      </div>
      <textarea class="journal-text" placeholder="Ce que j'ai vu, goûté, ressenti…">${esc(p.journal || '')}</textarea>
      <div class="my-photos">${photos.map((ph) => `<button type="button" class="my-photo" data-ph="${ph.id}"><img src="${urlOf(ph)}" alt=""></button>`).join('')}
        <label class="add-photo">${icon('camera')}<span>${photos.length ? 'Ajouter' : 'Mes photos'}</span>
          <input type="file" accept="image/*" multiple hidden></label>
      </div>
    </div>`;
    $('.visit-check input', el).addEventListener('change', (e) => {
      setVisited(p, e.target.checked); save(); renderAll(); draw();
      if (e.target.checked) toast(p.name + ' : visité');
    });
    // la date est écrite au stylo sur la ligne : un appui ouvre le calendrier du téléphone
    const when = $('.visit-date input', el);
    if (when) {
      when.addEventListener('click', () => { try { when.showPicker(); } catch (e) { /* le navigateur l'ouvre seul */ } });
      when.addEventListener('change', () => {
        if (!when.value || when.value === p.visitedAt) return;
        p.visitedAt = when.value; save(); renderAll(); draw();
      });
    }
    const ta = $('.journal-text', el); let tmr;
    ta.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => { p.journal = ta.value; save(); }, 600); });
    ta.addEventListener('blur', () => { if ((p.journal || '') !== ta.value) { p.journal = ta.value; save(); } });
    $('.add-photo input', el).addEventListener('change', async (e) => {
      const files = [...e.target.files]; if (!files.length) return;
      toast(files.length > 1 ? 'Ajout de ' + files.length + ' photos…' : 'Ajout de la photo…', 1500);
      try {
        for (const f of files) {
          // bonne qualité pour l'écran et la sauvegarde Drive ; l'original reste dans la galerie
          const [big, thumb] = await Promise.all([shrinkImage(f, 2048, 0.86), shrinkImage(f, 360, 0.75)]);
          await PhotoDB.add({ id: uid(), placeId: p.id, placeName: p.name, tripId: trip().id, at: Date.now(), name: f.name, big, thumb, pending: true });
        }
        window.mvDrive?.kick();
        if (!p.done) { setVisited(p, true); save(); renderAll(); }
      } catch (err) { toast('La photo n\'a pas pu être enregistrée sur ce téléphone'); }
      draw();
    });
    $$('[data-ph]', el).forEach((b) => b.addEventListener('click', () => viewPhoto(b.dataset.ph, draw)));
  };
  draw();
};

/** Photo en grand, avec suppression. */
async function viewPhoto(id, after) {
  const rec = await PhotoDB.get(id); if (!rec) return;
  let dlg = $('#photoView');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'photoView'; dlg.className = 'photo-view'; document.body.append(dlg); }
  dlg.innerHTML = `<img src="${urlOf(rec, 'big')}" alt="">
    <div class="photo-view-bar"><span class="muted">${esc(new Date(rec.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }))}</span>
      <span class="grow"></span><button class="btn danger" data-del>Ranger</button><button class="btn" data-close>Fermer</button></div>`;
  $('[data-close]', dlg).onclick = () => dlg.close();
  $('img', dlg).onclick = () => dlg.close();
  const del = $('[data-del]', dlg);
  del.onclick = async () => {
    // deux appuis : la fiche du lieu est déjà une fenêtre, on confirme sur place
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Vraiment la ranger ?'; return; }
    dlg.close(); await PhotoDB.del(id); window.mvDrive?.removed(rec); after?.(); if (currentTab === 'carnet') renderCarnet();
    toast('Photo rangée. L\'original reste dans la galerie du téléphone.');
  };
  dlg.showModal();
}

/* ================= pays visités ================= */
const COUNTRY_NAMES = {};  // code -> nom français (rempli par la carte des pays)
let countriesGeo = null;
async function loadCountries() {
  if (!countriesGeo) {
    countriesGeo = await (await fetch('data/pays.json')).json();
    for (const f of countriesGeo.features) if (f.properties.a2) COUNTRY_NAMES[f.properties.a2] = f.properties.n;
  }
  return countriesGeo;
}
/** {code: 'visited' | 'planned'} : visité = un lieu coché ou colorié à la main ; prévu = un lieu dans un voyage. */
function countryStatus() {
  const st = {};
  for (const t of state.trips) for (const p of t.places) {
    if (!p.cc) continue;
    if (p.done) st[p.cc] = 'visited'; else if (!st[p.cc]) st[p.cc] = 'planned';
  }
  for (const [cc, v] of Object.entries(state.countries || {})) {
    if (v.v) st[cc] = 'visited'; else if (st[cc] === 'visited') st[cc] = 'planned';
  }
  return st;
}
const countryName = (cc) => COUNTRY_NAMES[cc] || state.trips.flatMap((t) => t.places).find((p) => p.cc === cc)?.country || cc;
const hashColor = (s) => COLORS[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];

async function openWorldMap() {
  let geo;
  try { geo = await loadCountries(); } catch (e) { return toast('La carte du monde n\'a pas pu se charger'); }
  let dlg = $('#worldDlg');
  if (dlg) dlg.remove();
  dlg = document.createElement('dialog'); dlg.id = 'worldDlg'; dlg.className = 'world-dlg';
  dlg.innerHTML = `<div class="world-head"><div class="grow"><div class="world-title">Mes pays</div><div class="world-count muted"></div></div>
      <button class="btn" data-close>Fermer</button></div>
    <div id="worldMap"></div>
    <p class="world-help muted">Touchez un pays pour le colorier, ou pour l'effacer. Les pays où vous avez coché un lieu « visité » se colorient tout seuls. Les pointillés montrent les pays prévus.</p>`;
  document.body.append(dlg);
  dlg.showModal();
  const wm = L.map($('#worldMap', dlg), { zoomControl: false, attributionControl: false, worldCopyJump: false, minZoom: 1, maxZoom: 7, zoomSnap: 0.25,
    maxBounds: [[-65, -200], [85, 200]], renderer: L.svg({ padding: 0.3 }) });
  wm.fitBounds([[-50, -150], [75, 160]]);
  let st = countryStatus();
  const style = (f) => {
    const cc = f.properties.a2, s = st[cc];
    if (s === 'visited') return { fillColor: hashColor(cc), fillOpacity: 0.85, color: hashColor(cc), weight: 1.2, opacity: 0.9, className: 'wc-wash' };
    if (s === 'planned') return { fillColor: tok('paper'), fillOpacity: 0.7, color: tok('magenta'), weight: 1.3, dashArray: '3 4', opacity: 0.8 };
    return { fillColor: tok('paper'), fillOpacity: 0.55, color: tok('ink-faint'), weight: 0.6, opacity: 0.9 };
  };
  const layer = L.geoJSON(geo, { style, onEachFeature: (f, l) => {
    l.on('click', () => {
      const cc = f.properties.a2; if (!cc) return toast(f.properties.n);
      const on = st[cc] !== 'visited';
      (state.countries ||= {})[cc] = { v: on, at: Date.now() };
      // un pays effacé à la main alors qu'il a des lieux visités : on garde le choix de la main
      store(); scheduleSync();
      st = countryStatus(); layer.setStyle(style); count();
      toast(f.properties.n + (on ? ' colorié' : (st[cc] === 'planned' ? ' : prévu, pas encore visité' : ' effacé')));
    });
  } }).addTo(wm);
  const count = () => {
    const v = Object.entries(st).filter(([, s]) => s === 'visited').map(([cc]) => countryName(cc)).sort((a, b) => a.localeCompare(b, 'fr'));
    const pl = Object.values(st).filter((s) => s === 'planned').length;
    $('.world-count', dlg).textContent = (v.length ? v.length + ' pays visité' + (v.length > 1 ? 's' : '') + ' : ' + v.join(', ') : 'Aucun pays colorié pour l\'instant') +
      (pl ? '. ' + pl + ' prévu' + (pl > 1 ? 's' : '') + '.' : '.');
  };
  count();
  // sur un téléphone le monde entier est minuscule : on cadre d'abord sur les pays visités ou prévus
  const mine = L.latLngBounds([]);
  layer.eachLayer((l) => { if (st[l.feature.properties.a2] && l.feature.properties.a2 !== 'RU') mine.extend(l.getBounds()); });
  setTimeout(() => { wm.invalidateSize(); if (mine.isValid()) wm.fitBounds(mine.pad(0.5), { maxZoom: 4 }); }, 50);
  $('[data-close]', dlg).onclick = () => dlg.close();
  dlg.addEventListener('close', () => { wm.remove(); dlg.remove(); if (currentTab === 'carnet') renderCarnet(); });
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
  const st = countryStatus();
  let photos = 0; try { photos = await PhotoDB.count(); } catch (e) { /* rien */ }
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
      <span><b>Mon album photo</b><br><span class="muted">Feuilleter les photos de ce voyage</span></span></button>
    <button class="passport-card" id="passportBtn"><span class="passport-mini" aria-hidden="true"></span>
      <span><b>Mon passeport</b><br><span class="muted">${s.countries ? s.countries + (s.countries > 1 ? ' tampons, un par pays visité' : ' tampon pour l\'instant') : 'Un tampon pour chaque pays visité'}</span></span></button>
    <button class="world-card" id="worldBtn">
      <span><b>Ma carte du monde</b><br><span class="muted">Colorier les pays où je suis allée</span></span></button>

    <h3>Journal de ce voyage</h3>
    ${visited.length ? byDay.map((g) => `<div class="jday">
        <div class="jday-title"><span class="swatch" style="background:${g.d ? dayColor(g.d.id) : UNPLANNED}"></span>${g.d ? esc(dayTitle(g.d)) + (g.d.date ? '<small>' + esc(fmtDate(g.d.date)) + '</small>' : '') : 'Hors planning'}</div>
        ${g.list.map((p) => `<div class="jentry" data-jp="${p.id}">
          <div class="jentry-name">${esc(p.name)}${p.visitedAt ? `<small>${esc(fmtDate(p.visitedAt))}</small>` : ''}</div>
          <div class="jthumbs" data-thumbs="${p.id}"></div>
          ${p.journal ? `<div class="jtext can-copy">${esc(p.journal)}</div>` : '<div class="muted">Pas encore de souvenirs écrits.</div>'}
        </div>`).join('')}</div>`).join('')
      : `<div class="empty-state" style="padding:12px"><span class="hand">Le carnet attend vos souvenirs</span>
        Ouvrez la fiche d'un lieu et cochez « visité », puis ajoutez vos photos et quelques mots.</div>`}
    ${shareSection(t)}
    ${groupSection(t)}
    ${window.mvDrive?.section() || ''}
    ${window.mvDrive?.ready() ? '' : '<p class="muted note">Vos photos restent sur cet appareil, en taille réduite. Elles ne passent ni par la synchro ni par la sauvegarde. Les originaux restent dans la galerie du téléphone.</p>'}`;
  $('#worldBtn', el).addEventListener('click', openWorldMap);
  $('#albumBtn', el).addEventListener('click', () => window.mvAlbum?.open());
  $('#passportBtn', el).addEventListener('click', () => window.mvPassport?.open());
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
    await publishShare(t); renderCarnet();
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
// Pour cela, chaque élément modifié reçoit une date (u) et chaque élément supprimé est noté dans trip.deletedIds.
const snaps = {};  // tripId -> {itemId: json} : état connu pour repérer ce qui a changé
const idArrays = (t) => Object.keys(t).filter((k) => Array.isArray(t[k]) && t[k].length && t[k].every((x) => x && typeof x === 'object' && x.id));
function snapshotTrip(t) {
  const m = {};
  for (const k of idArrays(t)) for (const x of t[k]) { const { u, ...rest } = x; m[x.id] = JSON.stringify(rest); }
  snaps[t.id] = m;
}
function stampChanges(t) {
  const old = snaps[t.id]; if (!old) return snapshotTrip(t);
  const now = Date.now(), seen = new Set();
  for (const k of idArrays(t)) for (const x of t[k]) {
    seen.add(x.id);
    const { u, ...rest } = x;
    if (old[x.id] !== JSON.stringify(rest)) x.u = now;
  }
  for (const id of Object.keys(old)) if (!seen.has(id)) (t.deletedIds ||= {})[id] = now;
  // on oublie les suppressions de plus de 60 jours
  for (const [id, at] of Object.entries(t.deletedIds || {})) if (now - at > 60 * 86400000) delete t.deletedIds[id];
  snapshotTrip(t);
}
function mergeTrip(a, b) {
  if (!b) return a; if (!a) return b;
  const newer = (a.updatedAt || 0) >= (b.updatedAt || 0) ? a : b, older = newer === a ? b : a;
  const out = { ...newer };
  const del = { ...(older.deletedIds || {}) };
  for (const [k, v] of Object.entries(newer.deletedIds || {})) del[k] = Math.max(v, del[k] || 0);
  out.deletedIds = del;
  const keys = new Set([...idArrays(a), ...idArrays(b)]);
  for (const k of keys) {
    const A = Array.isArray(newer[k]) ? newer[k] : [], B = Array.isArray(older[k]) ? older[k] : [];
    const pick = {};
    for (const x of [...B, ...A]) { const c = pick[x.id]; if (!c || (x.u || 0) >= (c.u || 0)) pick[x.id] = x; }
    const order = [...A.map((x) => x.id), ...B.map((x) => x.id).filter((id) => !A.some((y) => y.id === id))];
    out[k] = order.map((id) => pick[id]).filter((x) => !(del[x.id] && del[x.id] >= (x.u || 0)));
  }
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
      const changedHere = JSON.stringify(merged) !== JSON.stringify(cur) || state.trips[i] !== merged;
      if (i >= 0) state.trips[i] = merged;
      snapshotTrip(merged);
      if (changedHere) { store(); scheduleSync(); if (state.currentTripId === merged.id) renderAll(); }
      const { group, shareCode, sharedAt, ...shared } = merged;  // le lien de lecture et le code restent propres à chacun
      const { group: g2, shareCode: s2, sharedAt: a2, ...remoteShared } = rt || {};
      if (rt && JSON.stringify(shared) === JSON.stringify(remoteShared)) { groupSeen[code] = time; break; }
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
