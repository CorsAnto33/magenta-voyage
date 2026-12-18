'use strict';
/* La pochette à billets (10/12) : une pochette en papier kraft où l'on glisse les captures des billets
   (QR Eurostar, entrée de musée, ETA, réservation). D'un toucher, le billet sort en plein écran sur fond blanc,
   l'écran reste allumé : on le présente au portique, même sans réseau.
   - trip.tickets = [{ id, label, dayId, at }] : synchronisé (fusion élément par élément de carnet.js).
   - L'image reste sur l'appareil (IndexedDB « mv-receipts », clé « tk:<id> »), en grande taille pour que le QR se lise.
   - 11/12 : le billet est lu (Tesseract.js, recopié dans vendor/tesseract : gratuit, sans clé, tout sur le téléphone) ;
     x.info = { no, dep, arr, car, seat, ref } vérifiés par Magenta, puis recopiés sur le trajet du jour (trip.flights).
   - 12/12 : l'image part aussi en ligne (même service gratuit que la synchro, document sync/<x.img> au code secret) :
     les autres appareils et les autres voyageurs la récupèrent et la gardent pour la sortir sans réseau. */
(() => {
  const KEY = (id) => 'tk:' + id;
  const tickets = (t = trip()) => (t.tickets ||= []);
  const urls = {};  // id -> object URL déjà créée

  async function keepImage(file) {
    // assez grand pour un QR code (2400 px), en PNG si c'est une capture d'écran (netteté), sinon JPEG fin
    const img = await createImageBitmap(file);
    const k = Math.min(1, 2400 / Math.max(img.width, img.height));
    if (k === 1 && file.size < 4e6) return file;
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.92));
  }
  async function imageURL(id) {
    if (urls[id]) return urls[id];
    const b = await photoDB.get(KEY(id)).catch(() => null);
    return b ? (urls[id] = URL.createObjectURL(b)) : null;
  }
  /* ---------- l'image en ligne : un document par billet, en JPEG d'au plus ~450 Ko (la règle refuse au-delà de ~800 000 signes) ---------- */
  const FB = { apiKey: 'AIzaSyCTuGrvpq0haHW8YBFidI4kwggzJ_In6vI', projectId: 'magenta-voyage-20092' };
  const docUrl = (id) => `https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents/sync/${encodeURIComponent(id)}?key=${FB.apiKey}`;
  const b64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
  async function sendImage(x, blob) {
    let side = 2000, small;
    do { small = await shrinkImage(blob, side, 0.88); side = Math.round(side * 0.8); } while (small.size > 450000 && side > 600);
    const code = newSyncCode() + '-tk';
    const r = await fetch(docUrl(code), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { data: { stringValue: await b64(small) }, updatedAt: { integerValue: String(Date.now()) } } }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    x.img = code;
  }
  async function fetchImage(x) {
    const r = await fetch(docUrl(x.img), { cache: 'no-store' }); if (!r.ok) return null;
    const s = (await r.json()).fields?.data?.stringValue; if (!s) return null;
    const blob = await (await fetch('data:image/jpeg;base64,' + s)).blob();
    await photoDB.put(KEY(x.id), blob);
    return blob;
  }
  /** Envoie les images pas encore en ligne, récupère celles venues d'ailleurs. Rien sans réseau : on réessaie plus tard. */
  let busy = false;
  async function syncImages() {
    if (busy || !navigator.onLine) return; busy = true;
    let sent = 0, got = 0;
    try {
      for (const t of state.trips) for (const x of t.tickets || []) {
        const have = await photoDB.get(KEY(x.id)).catch(() => null);
        try {
          if (have && !x.img) { await sendImage(x, have); sent++; if (t.id !== trip().id) t.updatedAt = Date.now(); }
          else if (!have && x.img && await fetchImage(x)) got++;
        } catch (e) { /* réseau : la prochaine fois */ }
      }
    } finally { busy = false; }
    if (sent) save();
    if (got && $('.pochette')) renderTab();
  }
  window.addEventListener('online', syncImages);
  document.addEventListener('mv:synced', syncImages);
  setTimeout(syncImages, 4000);

  const dayLabel = (id) => { const d = id && dayById(id); return d ? dayTitle(d) + (d.date ? ', ' + fmtDate(d.date) : '') : ''; };
  const sorted = () => {
    const t = trip(); const di = (x) => { const i = t.days.findIndex((d) => d.id === x.dayId); return i < 0 ? 1e6 : i; };
    return tickets().slice().sort((a, b) => di(a) - di(b) || (a.at || 0) - (b.at || 0));
  };

  /* ---------- lire le billet ---------- */
  const V = (f) => new URL('vendor/tesseract/' + f, location.href).href;
  let ocr = null;  // le lecteur, chargé une seule fois (≈ 7 Mo la première fois, puis gardé par le navigateur)
  async function readText(blob) {
    ocr ||= (async () => {
      if (!window.Tesseract) await new Promise((ok, ko) => document.head.appendChild(Object.assign(document.createElement('script'), { src: V('tesseract.min.js'), onload: ok, onerror: ko })));
      return Tesseract.createWorker(['eng', 'fra'], 1, { workerPath: V('worker.min.js'), corePath: V('tesseract-core-simd-lstm.wasm.js'), langPath: V('').replace(/\/$/, '') });
    })().catch((e) => { ocr = null; throw e; });
    return (await (await ocr).recognize(blob)).data.text;
  }
  /* un PDF : chaque page devient une image nette (pour le QR) et son texte est lu tel quel, sans erreur de lecture */
  async function pdfPages(file) {
    const pdfjs = await import(new URL('vendor/pdfjs/pdf.min.mjs', location.href).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const out = [];
    for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
      const page = await doc.getPage(n); const v0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 2400 / Math.max(v0.width, v0.height) });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const text = (await page.getTextContent()).items.map((x) => x.str + (x.hasEOL ? '\n' : ' ')).join('');
      out.push({ blob: await new Promise((r) => c.toBlob(r, 'image/png')), text });
    }
    return out;
  }
  // attendre que la fenêtre (billet, puis « ne dit pas pareil ») soit refermée
  async function modalFree() {
    const dlg = $('#modal');
    do { if (dlg.open) await new Promise((r) => dlg.addEventListener('close', r, { once: true })); await new Promise((r) => setTimeout(r, 200)); } while (dlg.open);
  }
  const MOIS = [/^jan/, /^f[eé]v|^feb/, /^mar/, /^avr|^apr/, /^ma[iy]/, /^juin|^jun/, /^juil|^jul/, /^ao|^aug/, /^sep/, /^oct/, /^nov/, /^d[eé]c/];
  /** Ce qu'on reconnaît sur un billet (train, avion, musée) : numéro, date, heures, voiture, place, référence. */
  function parseTicket(s, days = []) {
    const hit = (re) => s.match(re)?.[1] || '';
    const T = '([01]?\\d|2[0-3]) ?[:hH] ?([0-5]\\d)\\b';  // 07:01, 7h01 (jamais 12.50 : c'est un prix)
    const hm = (re) => { const x = s.match(re); return x ? x[1].padStart(2, '0') + ':' + x[2] : ''; };
    const i = {};
    // « Eurostar 9004 » : la compagnie est souvent en titre, le numéro plus bas (« Train 9004 »)
    const brand = hit(/\b(eurostar|tgv inoui|tgv|ouigo|thalys|ice|intercit[eé]s?|ter|lner|gwr|avanti|shinkansen)\b/i) || (/paris/i.test(s) && /pancras/i.test(s) ? 'Eurostar' : '');
    const num = hit(/\b(?:eurostar|tgv inoui|tgv|ouigo|thalys|ice|intercit[eé]s?|ter|lner|gwr|avanti|shinkansen|train)\s*(?:n°|nº|no\.?|number|num[eé]ro)?\s*:?\s*(\d{3,5})\b/i);
    if (num) i.no = (brand ? (brand.length < 4 || / /.test(brand) ? brand.toUpperCase() : brand[0].toUpperCase() + brand.slice(1).toLowerCase()) : 'Train') + ' ' + num;
    const fl = s.match(/\b(?:[Ff]light|FLIGHT|[Vv]ol|VOL)\b\s*(?:n°|nº|[Nn]o\.?|[Nn]umber)?\s*:?\s*([A-Z\d]{2}) ?(\d{1,4})\b/);
    if (fl && /[A-Z]/.test(fl[1])) i.no = fl[1] + ' ' + fl[2];
    // carte d'embarquement sans « Vol » devant (easyJet : « EJU8402 », siège « 20B* », dossier « KDSLFCX » seuls)
    const bare = !i.no && /embarquement|boarding|gate|porte/i.test(s) && s.match(/\b([A-Z]{3}\d{3,4}|[A-Z\d]{2} \d{3,4})\b/);
    if (bare) i.no = bare[1];
    i.dep = hm(new RegExp('(?:departure|d[ée]part|dep\\.?|leaves?)\\D{0,25}?' + T, 'i'));
    i.arr = hm(new RegExp('(?:arrival|arriv[ée]e|arr\\.?|arrives?)\\D{0,25}?' + T, 'i'));
    // sans mots autour (« Paris 07:01  Londres 08:30 ») : la 1re heure est le départ, la 2e l'arrivée
    const all = [...s.matchAll(new RegExp('\\b' + T, 'g'))].map((x) => x[1].padStart(2, '0') + ':' + x[2]);
    if (!i.dep) { i.dep = all[0] || ''; i.arr ||= all[1] || ''; }
    i.car = hit(/\b(?:coach|voiture|carriage|car|wagen)\s*(?:n°|nº|no\.?)?\s*:?\s*(\d{1,3})\b/i);
    i.seat = hit(/\b(?:seat|place|si[eè]ge|sitz)\s*(?:n°|nº|no\.?)?\s*:?\s*(\d{1,3}[A-K]?)\b/i);
    // une référence est en capitales et contient une lettre (pas « confirmée »)
    i.seat ||= isFlight(i.no) ? hit(/\b(\d{1,2}[A-K])\*?(?=\s)/) : '';
    i.ref = [...s.matchAll(/\b(?:booking ref(?:erence)?|reference|r[ée]f[ée]rence|r[ée]servation|dossier|pnr|confirmation|booking code)\s*(?:n°|nº|no\.?|number|code)?\s*:?\s*([A-Za-z0-9]{5,10})\b/gi)]
      .map((x) => x[1]).find((x) => /^[A-Z0-9]+$/.test(x) && /[A-Z]/.test(x))
      // vol : le dossier est souvent seul, 6 ou 7 capitales (pas sur la ligne du nom « CLARKE, MAGENTA »)
      || (isFlight(i.no) && s.split('\n').filter((l) => !l.includes(',')).join('\n').match(/\b([A-Z]{6,7})\b/)?.[1]) || '';
    // la date : celle d'un jour du voyage si possible
    const iso = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 ? (y ? (+y < 100 ? 2000 + +y : +y) : 0) + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') : '';
    const mo = (w) => MOIS.findIndex((re) => re.test(w.toLowerCase())) + 1;
    const ds = [];
    for (const x of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) ds.push(iso(x[1], x[2], x[3]));
    for (const x of s.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) ds.push(iso(x[3], x[2], x[1]));
    for (const x of s.matchAll(/\b(\d{1,2})(?:er|st|nd|rd|th)? ([a-zéû]{3,9})\.?(?: (\d{4}))?/gi)) if (mo(x[2])) ds.push(iso(x[3], mo(x[2]), x[1]));
    for (const x of s.matchAll(/\b([a-z]{3,9})\.? (\d{1,2})(?:,? (\d{4}))?\b/gi)) if (mo(x[1])) ds.push(iso(x[3], mo(x[1]), x[2]));
    // sans année : celle du jour du voyage qui tombe ce jour-là
    const full = ds.filter(Boolean).map((d) => d.startsWith('0-') ? days.find((x) => x.slice(4) === d.slice(1)) || (days[0] || String(new Date().getFullYear())).slice(0, 4) + d.slice(1) : d).filter(Boolean);
    i.date = full.find((d) => days.includes(d)) || full[0] || '';
    // vol : les deux codes d'aéroport (CDG, LGW), dans l'ordre du billet ; pas sur la ligne du nom, ni un mois (DEC)
    if (isFlight(i.no)) {
      const codes = [...new Set([...s.split('\n').filter((l) => !l.includes(',')).join('\n').matchAll(/\b([A-Z]{3})\b/g)].map((x) => x[1])
        .filter((c) => !MOIS.some((re) => re.test(c.toLowerCase())) && !/^(MME|MRS|MLE|PNR|REF|SEQ|BAG)$/.test(c) && !i.no.startsWith(c)))];
      [i.from = '', i.to = ''] = codes;
    }
    for (const k of Object.keys(i)) if (!i[k]) delete i[k];
    return i;
  }
  const FIELDS = [['no', 'Train ou vol', 'Eurostar 9014'], ['dep', 'Départ', ''], ['arr', 'Arrivée', ''], ['car', 'Voiture', '12'], ['seat', 'Place', '61'], ['ref', 'Référence', 'ABC123'], ['from', 'De (aéroport)', 'CDG'], ['to', 'À (aéroport)', 'LGW']];
  const isFlight = (no) => /^(?=.*[A-Z])[A-Z\d]{2} ?\d{1,4}$|^[A-Z]{3}\d{3,4}$/.test(no || '');
  const infoLine = ({ info: i = {}, label = '' }) => [label.toUpperCase() !== (i.no || '').toUpperCase() && i.no, i.dep && 'départ ' + i.dep, i.arr && 'arrivée ' + i.arr, i.car && 'voiture ' + i.car, i.seat && 'place ' + i.seat, i.ref && 'résa ' + i.ref].filter(Boolean).join(', ');
  /** Recopie le billet sur le grand trajet de son jour. Une case vide est remplie tout de suite ; ce qui diffère
      du planning n'est pas changé mais renvoyé dans diffs [{ txt, apply }], que Magenta valide ou non. */
  const NAMES = { no: 'Train', dep: 'Départ', arr: 'Arrivée', car: 'Voiture', seat: 'Place', ref: 'Résa' };
  const digits = (v) => (v.match(/\d+/g) || []).join('');
  function copyToLeg(t, x) {
    const i = x.info; if (!x.dayId || !i?.no) return null;
    // un vol fait au moins 100 km, un train 20 : jamais un petit trajet en ville
    const list = placesOfDay(x.dayId); let best = null, bd = isFlight(i.no) ? 100000 : 20000;
    for (let k = 0; k + 1 < list.length; k++) { const d = haversine(list[k], list[k + 1]); if (d >= bd) { bd = d; best = [list[k], list[k + 1]]; } }
    if (!best) return null;
    const [a, b] = best; const plane = isFlight(i.no);
    const f = ((t.flights ||= {})[legKey(a, b)] ||= {});
    if (f.no && digits(f.no) !== digits(i.no)) return null;  // ce trajet porte déjà un autre billet
    const diffs = [];
    for (const n of ['no', 'dep', 'arr', 'car', 'seat', 'ref']) {
      if (!i[n] || f[n] === i[n] || (n === 'car' && plane) || (n === 'arr' && !plane)) continue;
      if (f[n]) diffs.push({ txt: `${NAMES[n]} : ${f[n]} dans le planning, ${i[n]} sur le billet`, apply: () => { f[n] = i[n]; } });
      else f[n] = i[n];
    }
    if (!plane && i.dep && i.arr) {
      // les deux heures du train (chacune en heure locale) donnent la vraie durée du trajet
      const m = (parseHHMM(i.arr) - parseHHMM(i.dep) - tzShift(a, b, dayById(x.dayId)?.date) + 1440) % 1440;
      const k = overrideKey(legModeOf(a, b), a, b); const old = t.legOverrides?.[k];
      const set = () => { (t.legOverrides ||= {})[k] = m; };
      if (old == null) set();
      else if (old !== m) diffs.push({ txt: `Durée du trajet : ${fmtDur(old * 60)} dans le planning, ${fmtDur(m * 60)} sur le billet`, apply: set });
    }
    // une heure prévue au départ après celle du train ne tient plus
    if (i.dep && a.at && parseHHMM(a.at) > parseHHMM(i.dep)) diffs.push({ txt: `Heure prévue à ${a.name} : ${a.at}, après le départ du billet (${i.dep}). L'enlever`, apply: () => { delete a.at; } });
    if (plane && legModeOf(a, b) !== 'plane') {
      // un vol sur un trajet pris pour un train (moins de 1 000 km) : c'est l'avion
      const setPlane = () => { (t.legModes ||= {})[legKey(a, b)] = 'plane'; };
      if (t.legModes?.[legKey(a, b)]) diffs.push({ txt: `Moyen : ${MODES[legModeOf(a, b)].label.toLowerCase()} dans le planning, avion sur le billet`, apply: setPlane }); else setPlane();
    }
    if (plane) syncArrivalSlot(a, b, f);
    return { leg: best, diffs, f, plane };
  }
  /** Le vol du billet n'a pas de trajet dans le planning : on pose ses deux aéroports au bon jour (créé s'il manque). */
  async function addLeg(t, x) {
    const i = x.info;
    let d = dayById(x.dayId) || t.days.find((y) => y.date && y.date === i.date);
    if (!d && !i.date) return toast('Billet glissé dans la pochette');
    let a, b;
    try { [a, b] = await Promise.all([i.from, i.to].map(async (c) => (await geocode(c + ' airport'))[0])); } catch (err) { return toast('Hors réseau : le vol sera à ajouter au planning plus tard', 4000); }
    if (!a || !b) return toast('Les aéroports du billet n\'ont pas été trouvés : ajoutez-les au planning à la main', 4500);
    if (!d) { d = { id: uid(), date: i.date, label: '', start: '09:00' }; t.days.push(d); t.days.sort((p, q) => (p.date || '9').localeCompare(q.date || '9')); }
    x.dayId = d.id;
    // un vol du matin ouvre la journée, un vol de l'après-midi la ferme
    const list = placesOfDay(d.id), first = i.dep && parseHHMM(i.dep) < 720;
    const mk = (r, k, duration) => ({ id: uid(), name: r.name, address: r.address, lat: r.lat, lon: r.lon, country: r.country, cc: r.cc, city: r.city, dayId: d.id, order: k, duration, note: '', done: false });
    const pa = mk(a, first ? 0 : list.length, 60), pb = mk(b, first ? 1 : list.length + 1, 30);
    if (first) list.forEach((p, k) => (p.order = k + 2));
    t.places.push(pa, pb);
    copyToLeg(t, x);
    save(); renderAll();
    toast(`Vol ajouté au ${dayTitle(d)} : ${pa.name} → ${pb.name}`, 4500);
  }

  /** Le billet ne dit pas pareil que le planning : une ligne par différence, cochée ; Magenta décoche ce qu'elle garde. */
  function askFixes({ leg: [a, b], diffs, f, plane }) {
    openModal(`<h2>Le billet ne dit pas pareil</h2>
      <p class="muted" style="margin:0">Trajet ${esc(a.name)} → ${esc(b.name)}. Cochez ce qu'il faut corriger d'après le billet.</p>
      ${diffs.map((d, k) => `<label style="flex-direction:row;align-items:flex-start;gap:var(--space-4)"><input type="checkbox" name="d${k}" checked> ${esc(d.txt)}</label>`).join('')}
      <div class="modal-actions"><span class="grow"></span><button class="btn light" value="cancel" formnovalidate>Garder le planning</button><button class="btn" value="ok">Corriger</button></div>`,
    (v, fd) => {
      if (v !== 'ok') return;
      const n = diffs.filter((d, k) => fd['d' + k] && (d.apply(), true)).length;
      if (plane) syncArrivalSlot(a, b, f);
      save(); renderTab(); if (n) toast(n > 1 ? n + ' corrections faites d\'après le billet' : 'Corrigé d\'après le billet');
    });
  }

  /* ---------- en cas de souci : une fiche par pays du voyage (vérifié le 11/12/2026 sur diplomatie.gouv.fr) ---------- */
  const SOS = {
    GB: { name: 'Royaume-Uni', urg: [['Police, ambulance, pompiers', '999'], ['Conseil médical (pas urgent)', '111']], amb: ['Ambassade de France à Londres', '+44 20 7073 1000'] },
    CN: { name: 'Chine', urg: [['Police', '110'], ['Ambulance', '120'], ['Pompiers', '119']], amb: ['Ambassade de France à Pékin', '+86 10 8531 2000'] },
    JP: { name: 'Japon', urg: [['Police', '110'], ['Police, en français possible', '+81 3 3503 8484'], ['Ambulance, pompiers', '119']], amb: ['Ambassade de France à Tokyo', '+81 3 5798 6000'] },
    FR: { name: 'France', urg: [['Urgences', '112'], ['SAMU', '15'], ['Police', '17'], ['Pompiers', '18']] },
  };
  const tel = (n) => `<a href="tel:${n.replace(/\s/g, '')}">${esc(n)}</a>`;
  function sosCard() {
    const ccs = [...new Set(trip().places.map((p) => p.cc).filter((c) => SOS[c]))].sort((a, b) => (a === 'FR') - (b === 'FR'));
    return `<div class="sos-card"><h4>En cas de souci</h4>
      ${ccs.map((c) => `<p class="sos-c"><b>${SOS[c].name}</b></p>${SOS[c].urg.map(([k, n]) => `<p><span>${k}</span>${tel(n)}</p>`).join('')}${SOS[c].amb ? `<p><span>${SOS[c].amb[0]}</span>${tel(SOS[c].amb[1])}</p>` : ''}`).join('')}
      <p class="sos-c"><b>Carte bancaire perdue ou volée</b></p><p><span>Opposition (serveur interbancaire, payant)</span>${tel('+33 892 705 705')}</p>
      <p class="muted">Avant de partir, notez aussi le numéro d'opposition de votre banque : certaines n'utilisent pas le serveur interbancaire.</p></div>`;
  }

  /* ---------- la vue dans « Préparer » ---------- */
  function render(el) {
    const list = sorted();
    el.innerHTML = `
      <div class="pochette">
        <div class="poch-back" aria-hidden="true"></div>
        <div class="poch-tickets">${list.map((x, i) => `<button type="button" class="poch-ticket" data-tk="${esc(x.id)}" style="--i:${i};--day:${x.dayId ? dayColor(x.dayId) : 'var(--ink-faint)'}">
            <span class="poch-label">${esc(x.label || 'Billet')}</span><small>${esc([dayLabel(x.dayId), infoLine(x)].filter(Boolean).join(', '))}</small></button>`).join('')}</div>
        <div class="poch-front"><span class="poch-title">Mes billets</span>
          <span class="poch-sub">${list.length ? list.length + (list.length > 1 ? ' billets glissés dedans' : ' billet glissé dedans') + '. Touchez-en un pour le sortir.' : 'Rangez-y la capture de chaque billet : Eurostar, musées, réservations.'}</span></div>
      </div>
      <label class="btn poch-add"><input type="file" accept="image/*,application/pdf" hidden id="tkFile">Ranger un billet dans la pochette</label>
      <p class="muted note">Le billet en PDF ou une capture d'écran (le QR code doit être bien visible). Les images s'ouvrent sans réseau, et passent aussi sur vos autres appareils et chez ceux qui partagent le voyage.</p>${sosCard()}`;
    $$('[data-tk]', el).forEach((b) => b.addEventListener('click', () => show(b.dataset.tk)));
    // sur ordinateur, déposer le fichier sur la pochette = le choisir (sinon le navigateur l'ouvrirait et quitterait l'app)
    el.ondragover = (e) => e.preventDefault();
    el.ondrop = (e) => { e.preventDefault(); const i = $('#tkFile', el); if (!i || !e.dataTransfer.files.length) return; i.files = e.dataTransfer.files; i.dispatchEvent(new Event('change')); };
    $('#tkFile', el).addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        let pages; try { pages = await pdfPages(f); } catch (err) { return toast('Ce PDF n\'a pas pu être ouvert'); }
        // une page = un billet (aller, retour…), l'un après l'autre
        for (const pg of pages) { await modalFree(); edit(null, pg.blob, pg.text); await new Promise((r) => setTimeout(r, 100)); }
        return;
      }
      let blob; try { blob = await keepImage(f); } catch (err) { return toast('Cette image n\'a pas pu être lue'); }
      edit(null, blob);
    });
  }

  /* ---------- nommer un billet ---------- */
  async function edit(x, blob = null, text = null) {
    const isNew = !x; const t = trip();
    x ||= { id: uid(), label: '', dayId: dayCardDay(t)?.d.id || null, at: Date.now() };
    const form = openModal(`<h2>${isNew ? 'Un billet dans la pochette' : 'Ce billet'}</h2>
      <label>Ce que c'est<input type="text" name="label" value="${esc(x.label)}" placeholder="Eurostar aller, British Museum 10 h…" maxlength="60" required></label>
      <label>Pour quel jour<select name="dayId"><option value="">Pas de jour précis</option>${t.days.map((d) => `<option value="${esc(d.id)}" ${d.id === x.dayId ? 'selected' : ''}>${esc(dayLabel(d.id))}</option>`).join('')}</select></label>
      <fieldset class="flight"><legend>Lu sur le billet <span data-reading></span></legend>
        ${FIELDS.map(([n, l, ph]) => `<label>${l}<input name="${n}" ${n === 'dep' || n === 'arr' ? 'type="time"' : `type="text" placeholder="${ph}" autocomplete="off" autocapitalize="characters"`} value="${esc(x.info?.[n] || '')}"></label>`).join('')}</fieldset>
      <div class="modal-actions">${isNew ? '' : '<button class="btn danger" value="del" formnovalidate>Retirer de la pochette</button><span class="grow"></span>'}
        <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">${isNew ? 'Glisser dedans' : 'Enregistrer'}</button></div>`,
    async (v, fd) => {
      if (v === 'del') {
        setTimeout(async () => {  // la fenêtre se ferme d'abord, puis on demande
          if (!(await ask('Retirer ce billet ?', x.label || 'Billet', 'Retirer', true))) return;
          t.tickets = tickets(t).filter((y) => y.id !== x.id);
          setTimeout(() => { if (!trip().tickets?.some((y) => y.id === x.id)) photoDB.del(KEY(x.id)).catch(() => {}); }, 10000);  // après « Remettre »
          if (urls[x.id]) { URL.revokeObjectURL(urls[x.id]); delete urls[x.id]; }
          save(); renderTab();
        }, 50);
        return;
      }
      if (v !== 'ok') return;
      x.label = (fd.label || '').trim() || 'Billet'; x.dayId = fd.dayId || null;
      const info = {}; for (const [n] of FIELDS) { const v = (fd[n] || '').trim(); if (v) info[n] = v.toUpperCase(); }  // en capitales, comme le billet du trajet
      if (seen?.date) info.date = seen.date;  // pour poser un vol à une date qui n'a pas encore de jour
      if (Object.keys(info).length || read) x.info = info;
      const leg = copyToLeg(t, x);
      if (blob) {
        try { await photoDB.put(KEY(x.id), blob); } catch (err) { return toast('Le téléphone n\'a plus de place pour cette image'); }
      }
      if (isNew) tickets(t).push(x);
      save(); renderTab(); if (blob) syncImages();
      if (!leg && isFlight(x.info?.no) && x.info.from && x.info.to) return addLeg(t, x);  // le vol n'est pas encore dans le planning (le retour…)
      if (leg?.diffs.length) setTimeout(() => askFixes(leg), 50);  // la fenêtre du billet se ferme d'abord
      else if (leg) toast('Recopié aussi sur le trajet ' + leg.leg[0].name + ' → ' + leg.leg[1].name, 3200); else if (isNew) toast('Billet glissé dans la pochette');
    });
    // on lit le billet pendant que la fenêtre est ouverte ; ce que Magenta a déjà tapé n'est jamais remplacé
    let read = false, seen = x.info; const st = $('[data-reading]', form); const sel = $('[name="dayId"]', form), day0 = sel.value;
    const src = blob || (!x.info && await photoDB.get(KEY(x.id)).catch(() => null));
    if (!src) return;
    st.textContent = ': je le lis…';
    let i; try { i = parseTicket(text || await readText(src), t.days.map((d) => d.date).filter(Boolean)); } catch (err) { if (st.isConnected) st.textContent = ''; return; }
    if (!st.isConnected) return;  // fenêtre déjà fermée
    read = true; seen = i;
    const set = (n, v) => { const el = $(`[name="${n}"]`, form); if (el && v && !el.value) el.value = v; };
    for (const [n] of FIELDS) set(n, i[n]);
    set('label', i.no && (isFlight(i.no) ? 'Vol ' + i.no : i.no));
    const day = t.days.find((d) => d.date && d.date === i.date); if (day && sel.value === day0) sel.value = day.id;
    st.textContent = Object.keys(i).length ? ': vérifiez d\'un coup d\'œil' : ': rien trouvé, à remplir si besoin';
  }

  /* ---------- le billet sorti en plein écran ---------- */
  let lock = null;
  async function show(id) {
    const list = sorted(); let i = list.findIndex((x) => x.id === id); if (i < 0) return;
    const dlg = document.createElement('dialog'); dlg.className = 'tk-show';
    dlg.innerHTML = `<div class="tk-show-top"><div><b class="tk-show-label"></b><small class="tk-show-day"></small></div>
        <button type="button" class="icon-btn" data-edit aria-label="Modifier ce billet">${icon('pencil')}</button>
        <button type="button" class="icon-btn" data-close aria-label="Ranger le billet">${icon('close')}</button></div>
      <div class="tk-show-img"></div>
      <div class="tk-show-nav"><button type="button" class="text-link" data-prev>précédent</button><span class="tk-show-n"></span><button type="button" class="text-link" data-next>suivant</button></div>`;
    document.body.appendChild(dlg);
    const paint = async () => {
      const x = list[i];
      $('.tk-show-label', dlg).textContent = x.label || 'Billet';
      $('.tk-show-day', dlg).textContent = [dayLabel(x.dayId), infoLine(x)].filter(Boolean).join(', ');
      $('.tk-show-n', dlg).textContent = list.length > 1 ? (i + 1) + ' sur ' + list.length : '';
      $('[data-prev]', dlg).hidden = $('[data-next]', dlg).hidden = list.length < 2;
      const box = $('.tk-show-img', dlg); const u = await imageURL(x.id) || (x.img && navigator.onLine && await fetchImage(x).catch(() => null) && await imageURL(x.id));
      box.innerHTML = u ? `<img src="${u}" alt="${esc(x.label || 'Billet')}">`
        : `<p class="muted">${x.img ? 'L\'image de ce billet arrive dès que le réseau revient.' : 'L\'image de ce billet est encore sur l\'autre appareil : elle arrive dès qu\'il aura du réseau.'}</p>`;
    };
    const close = () => dlg.close();
    $('[data-close]', dlg).onclick = close;
    $('[data-edit]', dlg).onclick = () => { const x = list[i]; close(); edit(x); };
    $('[data-prev]', dlg).onclick = () => { i = (i - 1 + list.length) % list.length; paint(); };
    $('[data-next]', dlg).onclick = () => { i = (i + 1) % list.length; paint(); };
    // glisser de côté pour passer au billet suivant
    let x0 = null;
    dlg.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    dlg.addEventListener('pointerup', (e) => { if (x0 == null || list.length < 2) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 60) { i = (i + (dx < 0 ? 1 : -1) + list.length) % list.length; paint(); } });
    dlg.addEventListener('close', () => { lock?.release().catch(() => {}); lock = null; dlg.remove(); });
    await paint(); dlg.showModal(); navigator.vibrate?.(12);
    try { lock = await navigator.wakeLock?.request('screen'); } catch (err) { /* pas grave : l'écran peut s'éteindre */ }
  }

  window.mvPochette = { render, show, parse: parseTicket, count: () => tickets().length };
})();
