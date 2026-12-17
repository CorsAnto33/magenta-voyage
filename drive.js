'use strict';
/* Photos du carnet sauvegardées sur le Google Drive de la voyageuse (15 Go gratuits).
   - Connexion Google dans le navigateur (Google Identity Services), accès limité aux fichiers créés par l'app (drive.file).
   - Chaque photo part dans le dossier « Magenta Voyage » ; tant que le réseau manque (ou en Chine), elle attend sur le téléphone.
   - La liste des photos d'un lieu (p.photos : id, fichier Drive, date) suit la synchro ; un autre appareil télécharge ce qui lui manque.
   Rien ne change tant que GOOGLE_CLIENT_ID est vide. */

// ID client OAuth « Application Web » créé par Anthony dans Google Cloud (projet magenta-voyage-20092). Public par conception.
const GOOGLE_CLIENT_ID = '223951448757-igd5odt2t15icja8lhqb7mrt93kte311.apps.googleusercontent.com';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_KEY = 'mv.drive.v1';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/';
const DRIVE_UP = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

let drive = {};
try { drive = JSON.parse(localStorage.getItem(DRIVE_KEY)) || {}; } catch (e) { drive = {}; }
const driveStore = () => localStorage.setItem(DRIVE_KEY, JSON.stringify(drive));
let driveInfo = { pending: 0, missing: 0, busy: false, error: '' };

/* ---------- connexion ---------- */
let gisPromise = null;
function loadGis() {
  return (gisPromise ||= new Promise((res, rej) => {
    if (window.google?.accounts?.oauth2) return res();
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = res; s.onerror = () => { gisPromise = null; rej(new Error('Google injoignable')); };
    document.head.append(s);
  }));
}
const tokenOk = () => drive.token && drive.exp > Date.now() + 60000;
const TOKEN_URL = '/google-token';  // worker.js : garde le secret Google, donne un accès renouvelable sans fenêtre
const setToken = (j) => { drive.on = true; drive.token = j.access_token; drive.exp = Date.now() + (j.expires_in || 3600) * 1000; if (j.refresh_token) drive.refresh = j.refresh_token; driveStore(); };
async function askToken(body) {
  const j = await (await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  if (j.error === 'invalid_grant') { delete drive.refresh; driveStore(); }  // accès retiré par Google : il faudra appuyer une fois
  if (!j.access_token) throw new Error(j.error || 'refus');
  setToken(j);
}
/** Accès expiré : renouvelé en silence quand cet appareil a déjà dit oui une fois (sinon il faudra un appui). */
const renew = () => drive.refresh && navigator.onLine ? askToken({ refresh: drive.refresh }).catch(() => {}) : null;
/** Demande l'accès (une fenêtre Google s'ouvre : à appeler depuis un appui sur un bouton). */
async function connectDrive(first = false) {
  // app Android : Google refuse sa connexion dans un moteur intégré, elle se fait dans le navigateur
  // (google-retour.html renvoie le code à l'app, qui le passe ici)
  if (window.MaggieApp) return new Promise((res, rej) => {
    window.mvDriveCode = (code) => askToken({ code, app: 1 }).then(res, rej);
    MaggieApp.open('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPE,
      redirect_uri: location.origin + '/google-retour.html', response_type: 'code', access_type: 'offline', prompt: 'consent', ...(drive.email ? { login_hint: drive.email } : {}) }));
  });
  await loadGis();
  const server = await fetch(TOKEN_URL).then((r) => r.ok, () => false);  // ancienne adresse ou secret absent : accès d'une heure
  return new Promise((res, rej) => {
    const cfg = { client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPE, hint: drive.email || undefined,
      error_callback: (e) => rej(new Error(e?.type || 'fenêtre fermée')) };
    if (server) return google.accounts.oauth2.initCodeClient({ ...cfg, ux_mode: 'popup',
      callback: (r) => r.code ? askToken({ code: r.code }).then(res, rej) : rej(new Error(r.error || 'refus')) }).requestCode();
    google.accounts.oauth2.initTokenClient({ ...cfg,
      callback: (r) => r.access_token ? (setToken(r), res()) : rej(new Error(r.error || 'refus')) }).requestAccessToken({ prompt: first ? 'consent' : '' });
  });
}
async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + drive.token } });
  if (r.status === 401) { drive.token = null; driveStore(); throw new Error('reconnexion'); }
  if (!r.ok && r.status !== 404) throw new Error('HTTP ' + r.status);
  return r;
}

/* ---------- dossier « Magenta Voyage » ---------- */
async function folderId() {
  if (drive.folder) return drive.folder;
  // drive.file ne voit que ce que l'app a créé : on retrouve le dossier créé par un autre appareil, sinon on le crée
  const q = encodeURIComponent("name='Magenta Voyage' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const found = await (await api(DRIVE_API + 'files?fields=files(id)&q=' + q)).json();
  drive.folder = found.files?.[0]?.id || (await (await api(DRIVE_API + 'files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Magenta Voyage', mimeType: 'application/vnd.google-apps.folder', description: 'Photos du carnet de voyage' }) })).json()).id;
  driveStore();
  return drive.folder;
}

/* ---------- lien entre photos et lieux (synchronisé avec le voyage) ---------- */
function findPlace(placeId) {
  for (const t of state.trips) { const p = t.places.find((x) => x.id === placeId) || t.days.find((x) => x.id === placeId); if (p) return { t, p }; }
  return null;
}
function touch(t) {
  if (t.id === trip().id) save();  // voyage ouvert : save() date aussi le lieu, pour la fusion à plusieurs
  else { t.updatedAt = Date.now(); store(); scheduleSync(); }
  document.dispatchEvent(new CustomEvent('mv:drive'));
}

/* ---------- envoi, téléchargement, suppression ---------- */
const slug = (s) => String(s || 'photo').replace(/\s*\(.*\)\s*$/, '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60);
async function upload(rec) {
  let hit = findPlace(rec.placeId);
  const d = new Date(rec.at);
  const name = slug(hit?.p.name || rec.placeName) + ' ' + d.toISOString().slice(0, 10) + ' ' + rec.id.slice(0, 4) + (rec.audio ? '.' + (/mp4/.test(rec.type || rec.big.type) ? 'm4a' : 'webm') : '.jpg');
  const meta = { name, parents: [await folderId()], description: [hit?.p.name, hit?.p.city, hit?.t.name].filter(Boolean).join(', '),
    appProperties: { mv: rec.id, place: rec.placeId } };
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  body.append('file', asBlob(rec));
  const j = await (await api(DRIVE_UP, { method: 'POST', body })).json();
  // relue : pendant l'envoi elle a pu être mise dans un lieu, ou rangée
  const cur = await PhotoDB.get(rec.id);
  if (!cur) { setDelQueue([...delQueue(), j.id]); return; }
  cur.driveId = j.id; cur.pending = false;
  await PhotoDB.add(cur);
  hit = findPlace(cur.placeId);
  if (hit) {
    const old = hit.p.photos?.find((x) => x.id === rec.id);  // garde la clé de synchro d'un son (k, f)
    hit.p.photos = (hit.p.photos || []).filter((x) => x.id !== rec.id);
    hit.p.photos.push({ ...old, id: rec.id, d: j.id, at: rec.at, ...(rec.audio && { len: rec.len, s: rec.spot, h: rec.here }) });
    touch(hit.t);
  }
}
// photos qu'on ne peut pas récupérer (effacées du Drive, ou mises par un autre membre d'un voyage partagé)
const skipped = new Set(JSON.parse(localStorage.getItem('mv.drive.skip') || '[]'));
async function download(placeId, ph, tripId) {
  const r = await fetch(DRIVE_API + 'files/' + encodeURIComponent(ph.d) + '?alt=media', { headers: { Authorization: 'Bearer ' + drive.token } });
  if (r.status === 401) { drive.token = null; driveStore(); throw new Error('reconnexion'); }
  if (r.status === 403 || r.status === 404) {
    skipped.add(ph.id); localStorage.setItem('mv.drive.skip', JSON.stringify([...skipped]));
    return false;
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const blob = await r.blob(); const audio = 'len' in ph || blob.type.startsWith('audio');
  const [big, thumb] = audio ? [await blob.arrayBuffer()] : await Promise.all([shrinkImage(blob, 2048, 0.86), shrinkImage(blob, 360, 0.75)]);
  const hit = findPlace(placeId);
  await PhotoDB.add({ id: ph.id, placeId, tripId: hit?.t.id || tripId, placeName: hit?.p.name || ph.place || '', placeGone: !hit, at: ph.at, name: '', big, thumb, audio, type: audio ? blob.type : undefined, len: ph.len, spot: ph.s, here: ph.h, driveId: ph.d, pending: false });
  return true;
}
function delQueue() { try { return JSON.parse(localStorage.getItem('mv.drive.del')) || []; } catch (e) { return []; } }
function setDelQueue(l) { localStorage.setItem('mv.drive.del', JSON.stringify(l)); }

/** Tout ce qui attend : photos à envoyer, photos d'autres appareils à récupérer, suppressions. */
async function runDrive() {
  if (!GOOGLE_CLIENT_ID || !drive.on || driveInfo.busy) return;
  const all = await PhotoDB.all().catch(() => []);
  const have = new Set(all.map((x) => x.id));
  const pending = all.filter((x) => x.pending || (!x.driveId && x.big));
  const missing = [];
  for (const t of state.trips) for (const p of [...t.places, ...t.days]) for (const ph of p.photos || []) if (ph.d && !have.has(ph.id) && !skipped.has(ph.id)) missing.push([p.id, ph]);
  for (const t of state.trips) for (const ph of t.loosePhotos || []) if (!have.has(ph.id) && !skipped.has(ph.id)) missing.push([null, ph, t.id]);
  driveInfo.pending = pending.length; driveInfo.missing = missing.length;
  const dels = delQueue();
  if (!pending.length && !missing.length && !dels.length) return refreshUi();
  if (!tokenOk()) await renew();
  if (!navigator.onLine || !tokenOk()) return refreshUi();
  driveInfo.busy = true; driveInfo.error = ''; refreshUi();
  try {
    for (const id of dels) { await api(DRIVE_API + 'files/' + encodeURIComponent(id), { method: 'DELETE' }); setDelQueue(delQueue().filter((x) => x !== id)); }
    for (const rec of pending) { await upload(rec); driveInfo.pending--; refreshUi(); }
    for (const [placeId, ph, tripId] of missing) { await download(placeId, ph, tripId); driveInfo.missing--; refreshUi(); }
    drive.at = Date.now(); driveStore();
    if (missing.length && currentTab === 'carnet' && !userIsTyping() && !$('.dicta.on')) renderCarnet();
  } catch (e) {
    driveInfo.error = e.message === 'reconnexion' ? 'connexion Google expirée' : 'réseau (' + e.message + ')';
  } finally { driveInfo.busy = false; refreshUi(); }
}
let kickTimer = null;
const kick = () => { clearTimeout(kickTimer); kickTimer = setTimeout(runDrive, 800); };
let uiTimer = null;
function refreshUi() {
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => {
    const box = $('#driveBox'); if (!box) return;
    const t = document.createElement('div'); t.innerHTML = section(); const nb = t.firstElementChild;
    box.replaceWith(nb); bind(nb, false);
  }, 300);
}

/* ---------- section du Carnet ---------- */
function section() {
  if (!GOOGLE_CLIENT_ID) return '';
  if (!drive.on) return `<div id="driveBox"><h3>Sauvegarder mes photos</h3>
    <p class="muted">Vos photos du carnet partent dans un dossier « Magenta Voyage » de votre Google Drive (15 Go gratuits), en bonne qualité. Vous les retrouvez sur vos autres appareils. Sans réseau, ou en Chine, elles attendent sur le téléphone et partent au retour. L'app ne voit que les photos qu'elle a mises sur le Drive.</p>
    <button class="btn" id="driveOn">Relier mon Google Drive</button></div>`;
  const waiting = driveInfo.pending + driveInfo.missing;
  const ask1 = !tokenOk() && !drive.refresh && waiting;  // seul cas où il faut un appui
  const state1 = driveInfo.busy ? 'Envoi en cours…'
    : ask1 ? (driveInfo.pending ? driveInfo.pending + ' photo' + (driveInfo.pending > 1 ? 's attendent' : ' attend') + ' l\'envoi.' : 'Des photos de vos autres appareils attendent.')
    : waiting ? waiting + ' photo' + (waiting > 1 ? 's' : '') + ' en attente du réseau.'
    : 'Toutes les photos sont sauvegardées' + (drive.at ? ' (dernier envoi le ' + new Date(drive.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' à ' + new Date(drive.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ')' : '') + '.';
  return `<div id="driveBox"><h3>Photos sur Google Drive</h3>
    <p class="muted">${esc(state1)}${driveInfo.error ? ' Dernier essai : ' + esc(driveInfo.error) + '.' : ''}</p>
    <div class="row wrap">
      ${ask1 ? '<button class="btn" id="driveGo">Envoyer maintenant</button>' : ''}
      ${drive.folder ? `<a class="text-link" href="https://drive.google.com/drive/folders/${esc(drive.folder)}" target="_blank" rel="noopener">Ouvrir le dossier</a>` : ''}
      <button class="btn danger" id="driveOff">Ne plus sauvegarder sur cet appareil</button>
    </div></div>`;
}
function bind(el, kickAgain = true) {
  const go = async (first) => {
    try { await connectDrive(first); toast('Google Drive relié'); runDrive(); }
    catch (e) { toast(e.message === 'Google injoignable' ? 'Google est injoignable (pas de réseau, ou en Chine)' : 'Connexion à Google annulée'); }
    renderCarnet();
  };
  $('#driveOn', el)?.addEventListener('click', () => go(true));
  $('#driveGo', el)?.addEventListener('click', () => go(false));
  $('#driveOff', el)?.addEventListener('click', async () => {
    if (!(await ask('Arrêter la sauvegarde ici ?', 'Les photos déjà envoyées restent sur votre Google Drive. Les prochaines resteront seulement sur ce téléphone.', 'Arrêter', true))) return;
    try { if (drive.token) google?.accounts?.oauth2?.revoke(drive.token, () => {}); } catch (e) { /* rien */ }
    drive = {}; driveStore(); renderCarnet();
  });
  if (kickAgain && drive.on && !driveInfo.busy) runDriveSoon();
}
let soon = null;
const runDriveSoon = () => { if (!soon) soon = setTimeout(() => { soon = null; runDrive(); }, 1500); };

/** Photo supprimée du carnet : on l'enlève du lieu et du Drive (plus tard si pas de réseau). */
function removed(rec) {
  if (!rec) return;
  const hit = findPlace(rec.placeId);
  if (hit?.p.photos?.some((x) => x.id === rec.id)) { hit.p.photos = hit.p.photos.filter((x) => x.id !== rec.id); touch(hit.t); }
  for (const t of state.trips) if (t.loosePhotos?.some((x) => x.id === rec.id)) { t.loosePhotos = t.loosePhotos.filter((x) => x.id !== rec.id); touch(t); }
  if (rec.driveId && drive.on) { setDelQueue([...delQueue(), rec.driveId]); kick(); }
}

window.mvDrive = { ready: () => !!GOOGLE_CLIENT_ID && !!drive.on, section, bind, kick, removed };
if (GOOGLE_CLIENT_ID) {
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
  document.addEventListener('mv:synced', kick);  // la synchro a pu apporter des photos d'un autre appareil
  setTimeout(kick, 3000);
}
