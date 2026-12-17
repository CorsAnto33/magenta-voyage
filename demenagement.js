/* Déménagement de l'app vers sa nouvelle adresse (maggiemonde.fr).
   Changer d'adresse, pour un navigateur, c'est changer de maison : les voyages, les photos du carnet et
   les photos de billets restés sur l'appareil ne suivent pas tout seuls. Ici :
   - à l'ancienne adresse, « Déménager mes affaires » met TOUT dans un carton (réglages, voyages, photos),
     le dépose en ligne sous un code secret (même service gratuit que la synchro, en morceaux de 600 000 signes),
     puis ouvre la nouvelle adresse avec ce code ;
   - à la nouvelle adresse, le carton est déballé : rien n'est effacé à l'ancienne, qui continue de marcher.
   Sur iPhone, l'app posée sur l'écran d'accueil a ses propres tiroirs, séparés de Safari : on peut déballer
   le même carton une seconde fois depuis l'app installée (Plus, lien « Récupérer mes affaires » sous la sauvegarde). */
(() => {
  const NEW_HOST = 'maggiemonde.fr';
  const NEW_URL = 'https://' + NEW_HOST + '/';
  const onNewHost = location.hostname === NEW_HOST;
  const CHUNK = 600000;                      // la règle Firestore refuse au-delà d'environ 800 000 signes par document
  const MOVED = 'mv.moved.v1';               // ancienne adresse : { at, code } une fois le carton déposé
  const ARRIVED = 'mv.arrived.v1';           // nouvelle adresse : { at, code } une fois le carton déballé
  // réglages propres à l'appareil ou à l'adresse, qu'on ne recopie pas
  const SKIP = new Set([MOVED, ARRIVED, 'mv.installHint', 'mv.offline.v1', 'mv.heading', 'mv.moveAsked', 'mv.moveHint']);
  const FB = { apiKey: 'AIzaSyCTuGrvpq0haHW8YBFidI4kwggzJ_In6vI', projectId: 'magenta-voyage-20092' };
  const docUrl = (id, pre = '') => `https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents/sync/${encodeURIComponent(id)}?key=${FB.apiKey}${pre}`;
  const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone || !!window.MaggieApp;
  // app Android : ses affaires d'avant sont dans le navigateur du téléphone ; celui-ci fait le carton (#emballer) et le renvoie à l'app
  const fromBrowser = () => MaggieApp.open(NEW_URL + '#emballer');

  function newCode() {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    const r = crypto.getRandomValues(new Uint8Array(28));
    return [...r].map((x) => abc[x % abc.length]).join('').match(/.{4}/g).join('-');
  }
  const cleanCode = (s) => {
    const m = String(s || '').match(/demenager=([a-z0-9-]{24,})/i);
    return (m ? m[1] : String(s || '')).trim().toLowerCase().replace(/[\s.]+/g, '');
  };

  /* ---------- emballer : blobs (photos) en texte, et retour ---------- */
  const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
  async function pack(v) {
    if (v instanceof Blob) return { __blob: v.type || 'application/octet-stream', b64: await blobToB64(v) };
    if (v instanceof Date) return { __date: v.getTime() };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await pack(x)); return o; }
    if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await pack(x); return o; }
    return v;
  }
  function unpack(v) {
    if (Array.isArray(v)) return v.map(unpack);
    if (v && typeof v === 'object') {
      if (typeof v.__blob === 'string' && typeof v.b64 === 'string') {
        const bin = atob(v.b64); const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new Blob([u], { type: v.__blob });
      }
      if (typeof v.__date === 'number') return new Date(v.__date);
      const o = {}; for (const [k, x] of Object.entries(v)) o[k] = unpack(x); return o;
    }
    return v;
  }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  // bases connues de l'app (au cas où le navigateur ne sait pas les lister)
  const KNOWN_DBS = ['mv-carnet', 'mv-receipts'];
  async function dbNames() {
    let names = [];
    try { names = (await indexedDB.databases()).map((d) => d.name).filter(Boolean); } catch (e) { /* vieux navigateur */ }
    return [...new Set([...names.filter((n) => /^mv-/.test(n)), ...KNOWN_DBS])];
  }
  async function dumpDb(name) {
    let created = false;
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onupgradeneeded = () => { created = true; }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    try {
      if (created || !db.objectStoreNames.length) { db.close(); if (created) indexedDB.deleteDatabase(name); return null; }
      const stores = [];
      for (const sn of db.objectStoreNames) {
        const t = db.transaction(sn, 'readonly'); const s = t.objectStore(sn);
        const [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
        const indexes = [...s.indexNames].map((n) => { const i = s.index(n); return { name: n, keyPath: i.keyPath, unique: i.unique, multiEntry: i.multiEntry }; });
        const records = [];
        for (let i = 0; i < keys.length; i++) records.push([keys[i], await pack(vals[i])]);
        stores.push({ name: sn, keyPath: s.keyPath, autoIncrement: s.autoIncrement, indexes, records });
      }
      return { name, version: db.version, stores };
    } finally { db.close(); }
  }
  async function buildBox() {
    const ls = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && !SKIP.has(k)) ls[k] = localStorage.getItem(k); }
    const idb = [];
    for (const n of await dbNames()) { const d = await dumpDb(n).catch(() => null); if (d) idb.push(d); }
    return { app: 'magenta-voyage-demenagement', v: 1, at: Date.now(), from: location.origin, ls, idb };
  }
  function summary(box) {
    const data = (() => { try { return JSON.parse(box.ls['mv.data.v1'] || 'null'); } catch (e) { return null; } })();
    const count = (db, st) => box.idb.find((d) => d.name === db)?.stores.find((s) => s.name === st)?.records.length || 0;
    return { trips: (data?.trips || []).filter((t) => t.places?.length || t.days?.length).length,
      places: (data?.trips || []).reduce((n, t) => n + (t.places?.length || 0), 0),
      photos: count('mv-carnet', 'photos'), tickets: count('mv-receipts', 'img') };
  }
  const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);
  const sumText = (s) => [plural(s.trips, 'voyage', 'voyages'), plural(s.places, 'lieu', 'lieux'),
    plural(s.photos, 'photo du carnet', 'photos du carnet'), plural(s.tickets, 'photo de billet', 'photos de billets')].join(', ');

  /* ---------- déposer / reprendre le carton en ligne ---------- */
  async function putDoc(id, text) {
    const r = await fetch(docUrl(id, '&currentDocument.exists=false'), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { data: { stringValue: text }, updatedAt: { integerValue: String(Date.now()) } } }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
  }
  async function getDoc(id) {
    const r = await fetch(docUrl(id), { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).fields?.data?.stringValue ?? null;
  }
  async function upload(box, progress) {
    const code = newCode(); const text = JSON.stringify(box);
    const n = Math.ceil(text.length / CHUNK);
    for (let i = 0; i < n; i++) { progress?.(i / (n + 1)); await putDoc(code + '-' + (i + 1), text.slice(i * CHUNK, (i + 1) * CHUNK)); }
    // l'étiquette du carton en dernier : il n'existe qu'une fois complet
    await putDoc(code, JSON.stringify({ app: box.app, v: 1, n, len: text.length, at: box.at, from: box.from, sum: summary(box) }));
    progress?.(1);
    return code;
  }
  async function download(code, progress) {
    const label = await getDoc(code);
    if (!label) throw new Error('introuvable');
    const head = JSON.parse(label);
    if (head.app !== 'magenta-voyage-demenagement') throw new Error('introuvable');
    let text = '';
    for (let i = 1; i <= head.n; i++) { progress?.((i - 1) / head.n); const part = await getDoc(code + '-' + i); if (part == null) throw new Error('incomplet'); text += part; }
    if (text.length !== head.len) throw new Error('incomplet');
    progress?.(1);
    return JSON.parse(text);
  }
  // une fois le carton déballé dans l'app installée (ou hors iPhone), on vide les morceaux en ligne
  async function emptyBox(code) {
    const head = JSON.parse(await getDoc(code) || 'null'); if (!head) return;
    const blank = (id) => fetch(docUrl(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { data: { stringValue: '' }, updatedAt: { integerValue: String(Date.now()) } } }) });
    for (let i = 1; i <= head.n; i++) await blank(code + '-' + i).catch(() => {});
    await blank(code).catch(() => {});
  }

  /* ---------- déballer ---------- */
  async function restoreDb(d) {
    let db = await new Promise((res, rej) => { const r = indexedDB.open(d.name); r.onupgradeneeded = () => {}; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const missing = d.stores.filter((s) => !db.objectStoreNames.contains(s.name));
    if (missing.length) {
      const v = Math.max(db.version + 1, d.version); db.close();
      db = await new Promise((res, rej) => {
        const r = indexedDB.open(d.name, v);
        r.onupgradeneeded = () => { for (const s of missing) {
          const os = r.result.createObjectStore(s.name, { keyPath: s.keyPath ?? undefined, autoIncrement: !!s.autoIncrement });
          for (const i of s.indexes || []) os.createIndex(i.name, i.keyPath, { unique: !!i.unique, multiEntry: !!i.multiEntry });
        } };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('occupé'));
      });
    }
    try {
      for (const s of d.stores) {
        await new Promise((res, rej) => {
          const t = db.transaction(s.name, 'readwrite'); const os = t.objectStore(s.name);
          for (const [k, v] of s.records) { const val = unpack(v); if (os.keyPath != null) os.put(val); else os.put(val, k); }
          t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
        });
      }
    } finally { db.close(); }
  }
  function hasOwnData() {
    const d = readJSON('mv.data.v1');
    return !!d?.trips?.some((t) => t.places?.length || t.days?.length);
  }
  async function unpackBox(box, code) {
    for (const d of box.idb || []) await restoreDb(d);
    // les photos d'abord, les voyages ensuite : si quelque chose casse en route, on peut tout reprendre
    for (const [k, v] of Object.entries(box.ls || {})) if (!SKIP.has(k)) localStorage.setItem(k, v);
    localStorage.setItem(ARRIVED, JSON.stringify({ at: Date.now(), code }));
  }

  /* ---------- écrans ---------- */
  const bar = (p) => `<div class="move-bar"><span style="width:${Math.round(p * 100)}%"></span></div>`;
  function busy(title, text) {
    openModal(`<h2>${esc(title)}</h2><p class="muted" id="moveText">${esc(text)}</p><div id="moveProg">${bar(0)}</div>`, () => false);
    const dlg = $('#modal'); dlg.dataset.dirty = '1';           // ne pas fermer en touchant à côté pendant le transport
    return { set: (p) => { const el = $('#moveProg'); if (el) el.innerHTML = bar(p); }, text: (t) => { const el = $('#moveText'); if (el) el.textContent = t; },
      done: () => { delete dlg.dataset.dirty; dlg.close(); } };
  }
  async function startMove(back) {
    if (!navigator.onLine) { toast('Il faut du réseau pour déménager'); return; }
    const ui = busy('Déménagement', 'Je range vos voyages et vos photos dans un carton…');
    try {
      const box = await buildBox();
      const s = summary(box);
      ui.text('J\'envoie le carton (' + sumText(s) + ')…');
      const code = await upload(box, ui.set);
      localStorage.setItem(MOVED, JSON.stringify({ at: Date.now(), code, sum: s }));
      ui.done();
      if (back === true) showBack(code, s); else showMoved(true);
    } catch (e) {
      ui.done();
      openModal(`<h2>Le carton n'est pas parti</h2><p class="muted">Le réseau a coupé en route, ou il manque de place en ligne. Rien n'a été effacé ici : vous pouvez réessayer.</p>
        <div class="modal-actions"><button class="btn light" value="cancel">Plus tard</button><button class="btn" value="ok">Réessayer</button></div>`, (v) => { if (v === 'ok') setTimeout(startMove, 50); });
    }
  }
  function showMoved(fresh) {
    const m = readJSON(MOVED); if (!m) return;
    const link = NEW_URL + '#demenager=' + m.code;
    const iosApp = iOS;
    openModal(`<h2>${fresh ? 'Le carton est prêt' : 'Votre carton de déménagement'}</h2>
      <p class="muted">${m.sum ? esc(sumText(m.sum)) + ' attendent à la nouvelle adresse.' : ''} Rien n'a été effacé ici.</p>
      ${iosApp ? `<p class="muted"><b>Sur iPhone</b> : touchez « Ouvrir maggiemonde.fr », puis dans Safari le bouton <b>Partager</b>, <b>Sur l'écran d'accueil</b> et <b>Ajouter</b>. Ouvrez la nouvelle app : elle propose toute seule de récupérer vos affaires, le code est déjà copié.</p>` : ''}
      <p class="muted" style="margin:0">Code du carton, si on vous le demande :</p>
      <div class="sync-code" style="word-break:normal;overflow-wrap:anywhere">${esc(m.code)}</div>
      <div class="modal-actions"><button class="btn light" value="copy">Copier le code</button><button class="btn" value="go">Ouvrir maggiemonde.fr</button></div>`,
    (v) => {
      if (v === 'copy') { copy(m.code); return false; }
      if (v === 'go') { copy(m.code, true); window.open(link, '_blank', 'noopener'); }
    });
  }
  function showBack(code, s) {
    openModal(`<h2>Le carton est prêt</h2><p class="muted">${esc(sumText(s))} attendent l'app. Rien n'a été effacé ici.</p>
      <div class="modal-actions"><a class="btn" style="text-decoration:none" href="intent://demenager/${esc(code)}#Intent;scheme=maggiemonde;package=fr.maggiemonde.app;end">Revenir dans l'app</a></div>`, () => {});
  }
  async function copy(text, quiet) {
    try { await navigator.clipboard.writeText(text); if (!quiet) toast('Code copié'); } catch (e) { if (!quiet) toast(text, 8000); }
  }

  async function startArrive(code, auto) {
    code = cleanCode(code);
    if (code.length < 24) { toast('Ce code est trop court'); return; }
    if (hasOwnData() && !(await ask('Remplacer ce qu\'il y a ici ?', 'Les voyages déjà présents à cette adresse seront remplacés par ceux du carton. Avec la synchro, les deux se rejoindront ensuite.', 'Déballer'))) return;
    const ui = busy('Déménagement', 'Je vais chercher le carton…');
    try {
      const box = await download(code, ui.set);
      ui.text('Je range tout (' + sumText(summary(box)) + ')…');
      await unpackBox(box, code);
      if (standalone() || !iOS) emptyBox(code).catch(() => {});
      ui.done();
      sessionStorage.setItem('mv.arrivedToast', sumText(summary(box)));
      history.replaceState(null, '', location.pathname);
      location.reload();
    } catch (e) {
      ui.done();
      const gone = /introuvable/.test(e.message);
      openModal(`<h2>${gone ? 'Carton introuvable' : 'Le carton n\'est pas arrivé'}</h2>
        <p class="muted">${gone ? 'Vérifiez le code, ou refaites le carton depuis l\'ancienne adresse (Plus, « Déménager mes affaires »).' : 'Le réseau a coupé en route. Rien n\'est perdu : le carton attend toujours en ligne.'}</p>
        <div class="modal-actions"><button class="btn light" value="cancel">Plus tard</button>${gone ? '' : '<button class="btn" value="ok">Réessayer</button>'}</div>`,
      (v) => { if (v === 'ok') setTimeout(() => startArrive(code, auto), 50); });
    }
  }
  function askCode(prefill = '') {
    openModal(`<h2>Récupérer mes affaires</h2>
      <p class="muted">Collez le code du carton, affiché à l'ancienne adresse de l'app (Plus, « Déménager mes affaires »).</p>
      <label>Code du carton<input type="text" name="code" required autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="abcd-efgh-…" value="${esc(prefill)}"></label>
      <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Récupérer</button></div>`,
    (v, fd) => { if (v === 'ok') setTimeout(() => startArrive(fd.code), 50); });
    // le code a été copié en partant de l'ancienne adresse : on propose de le coller d'un geste
    navigator.clipboard?.readText?.().then((t) => {
      const c = cleanCode(t); const inp = $('#modalForm input[name=code]');
      if (inp && !inp.value && /^[a-z0-9]{4}(-[a-z0-9]{4}){6}$/.test(c)) inp.value = c;
    }).catch(() => {});
  }

  /* ---------- section dans « Plus » ---------- */
  function fill(el) {
    if (!el) return;
    if (onNewHost) {
      // discret : un simple lien sous la sauvegarde, le déménagement ne sert qu'une fois
      el.innerHTML = `<button class="text-link" id="moveGet" style="color:var(--ink-soft);font-weight:normal">Récupérer mes affaires ${window.MaggieApp ? 'du navigateur' : 'de l\'ancienne adresse'}</button>` +
        // l'app Android = ce site + les vrais pas ; dans l'app, le lien la relance : elle cherche sa nouvelle version et s'installe seule
        (/Android/.test(navigator.userAgent) ? `<a class="text-link" href="${localStorage.mvAndroid === '1' ? 'intent://maj#Intent;scheme=maggiemonde;package=fr.maggiemonde.app;S.browser_fallback_url=https%3A%2F%2Fmaggiemonde.fr%2Fandroid;end' : '/android'}" style="color:var(--ink-soft);font-weight:normal;display:block">${localStorage.mvAndroid === '1' ? 'Mettre à jour l\'app Android' + (localStorage.mvApk ? ' (version ' + localStorage.mvApk + ')' : '') : 'Installer l\'app Android (pour compter les vrais pas)'}</a>` : '');
      $('#moveGet', el).addEventListener('click', () => window.MaggieApp ? fromBrowser() : askCode());
      return;
    }
    const m = readJSON(MOVED);
    el.innerHTML = `<h3>Nouvelle adresse : maggiemonde.fr</h3>
      <p class="muted">L'app a maintenant sa propre adresse. Le déménagement recopie tout là-bas, photos comprises, sans rien effacer ici.${m ? ' Carton fait le ' + new Date(m.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) + ' : refaites-le si vous avez changé des choses depuis.' : ''}</p>
      <div class="row wrap">${m ? '<button class="btn light" id="moveShow">Revoir le code</button>' : ''}<button class="btn" id="moveGo">${m ? 'Refaire le carton' : 'Déménager mes affaires'}</button></div>`;
    $('#moveGo', el).addEventListener('click', startMove);
    $('#moveShow', el)?.addEventListener('click', () => showMoved(false));
  }

  /* ---------- au démarrage ---------- */
  function boot() {
    const done = sessionStorage.getItem('mv.arrivedToast');
    if (done) { sessionStorage.removeItem('mv.arrivedToast'); setTimeout(() => toast('Tout est arrivé : ' + done, 6000), 600); }
    if (onNewHost) {
      const m = location.hash.match(/demenager=([a-z0-9-]{24,})/i);
      if (m) { setTimeout(() => startArrive(m[1], true), 400); return; }
      if (location.hash === '#emballer' && !window.MaggieApp) { history.replaceState(null, '', location.pathname); setTimeout(() => startMove(true), 400); return; }
      // premier lancement à la nouvelle adresse, encore vide : on propose de récupérer ses affaires
      if (!hasOwnData() && !readJSON(ARRIVED) && !localStorage.getItem('mv.moveAsked')) {
        localStorage.setItem('mv.moveAsked', '1');
        setTimeout(() => {
          openModal(`<h2>Bienvenue chez Maggie Monde</h2>
            <p class="muted">${window.MaggieApp ? 'Vos voyages et vos photos sont restés dans le navigateur du téléphone. Ils peuvent vous suivre ici, en un geste.' : 'Vous aviez déjà l\'app à son ancienne adresse ? Vos voyages et vos photos peuvent vous suivre ici.'}</p>
            <div class="modal-actions"><button class="btn light" value="cancel">Non, je commence</button><button class="btn" value="ok">Récupérer mes affaires</button></div>`,
          (v) => { if (v === 'ok') setTimeout(window.MaggieApp ? fromBrowser : askCode, 50); });
        }, 900);
      }
      return;
    }
    // ancienne adresse : un mot sur la carte, seulement une fois la nouvelle en ligne
    if (readJSON(MOVED) || localStorage.getItem('mv.moveHint')) return;
    fetch(NEW_URL + 'manifest.webmanifest', { mode: 'cors', cache: 'no-store' }).then((r) => r.ok && r.json()).then((j) => {
      if (!j || !/Maggie/i.test(j.name || '')) return;
      const hint = $('#moveHint'); if (!hint) return;
      hint.hidden = false;
      hint.addEventListener('click', (e) => {
        if (e.target.closest('.x')) { localStorage.setItem('mv.moveHint', '1'); hint.hidden = true; return; }
        hint.hidden = true; startMove();
      });
    }).catch(() => {});
  }

  window.mvMove = { fill, onNewHost, startMove, askCode, _test: { buildBox, unpackBox, upload, download, summary } };
  boot();
})();
