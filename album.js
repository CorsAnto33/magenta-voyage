'use strict';
/* Magenta Voyage : l'album photo du voyage.
   Un vrai album qu'on feuillette : couverture en toile, pages crème, photos tenues par des coins collés,
   légendes écrites à la main. On tourne les pages en les tirant au doigt ou à la souris (ou d'un simple toucher
   sur le bord, ou avec les flèches du clavier). Sur ordinateur l'album s'ouvre en double page, sur téléphone page par page.
   Les photos sont celles du carnet (IndexedDB, carnet.js : PhotoDB, urlOf). Styles : objets.css, valeurs : tokens.css §14. */
/** Un livre qu'on feuillette (album, passeport…) : opts = { cls, buildFaces(), names: { end, close }, setup(dlg, refresh) }. */
window.mvBook = function makeBook(opts) {
  let dlg = null, leaves = [], flipped = 0, spread = false, busy = false;
  const buildFaces = opts.buildFaces;

  /* ---------- feuilles : recto / verso ---------- */
  function layout(faces) {
    // double page : recto et verso de chaque feuille se suivent ; page par page : seul le recto se lit, le verso est blanc
    const pages = [];
    if (spread) {
      const f = [...faces];
      if (f.length % 2) f.push({ kind: 'page', html: '' });
      f.push({ kind: 'page', html: '' }, { kind: 'back', html: '' });
      for (let i = 0; i < f.length; i += 2) pages.push([f[i], f[i + 1]]);
    } else {
      for (const x of faces) pages.push([x, { kind: x.kind === 'cover' ? 'cover-in' : 'page', html: '' }]);
      pages.push([{ kind: 'back', html: '' }, { kind: 'page', html: '' }]);
    }
    return pages;
  }
  const faceHtml = (x, side) => `<div class="al-face al-${side} al-${x.kind}">${x.html}</div>`;

  function render(faces) {
    spread = matchMedia('(min-width: 900px)').matches;
    const book = $('.al-book', dlg);
    book.classList.toggle('spread', spread);
    const pages = layout(faces);
    book.innerHTML = pages.map(([a, b], k) => `<div class="al-leaf" data-k="${k}">${faceHtml(a, 'front')}${faceHtml(b, 'backside')}</div>`).join('');
    leaves = [...book.querySelectorAll('.al-leaf')];
    flipped = Math.min(flipped, leaves.length - 1);
    place();
  }

  /* angle de chaque feuille, ordre d'empilement, livre recentré quand il est fermé (ordinateur) */
  function place(turning = -1, angle = 0) {
    const n = leaves.length;
    leaves.forEach((l, k) => {
      const a = k === turning ? angle : k < flipped ? -180 : 0;
      l.style.transform = `rotateY(${a}deg)`;
      // page par page : une feuille déjà tournée sort de la table, on ne la laisse pas dépasser au bord de l'écran
      l.style.visibility = !spread && k !== turning && k < flipped ? 'hidden' : '';
      l.style.zIndex = k === turning ? n + 2 : k < flipped ? k + 1 : n - k + 1;
      l.style.setProperty('--shade', (Math.sin((-a * Math.PI) / 180) * 0.45).toFixed(3));
    });
    const book = $('.al-book', dlg);
    book.style.setProperty('--shift', spread ? (flipped === 0 ? -25 : flipped >= n ? 25 : 0) + '%' : '0%');
    const count = $('.al-count', dlg);
    if (count) count.textContent = flipped === 0 ? 'Couverture' : flipped >= n - (spread ? 0 : 1) ? opts.names.end : (spread ? 'Pages ' + (flipped * 2 - 1) + ' et ' + flipped * 2 : 'Page ' + flipped);
    $('[data-al-prev]', dlg).disabled = flipped === 0;
    $('[data-al-next]', dlg).disabled = flipped >= n - (spread ? 0 : 1);
  }

  function turn(dir) {
    const n = leaves.length; const max = n - (spread ? 0 : 1);
    if (busy || (dir > 0 && flipped >= max) || (dir < 0 && flipped <= 0)) return;
    busy = true;
    const k = dir > 0 ? flipped : flipped - 1; const leaf = leaves[k];
    leaf.classList.add('turning');
    place(k, dir > 0 ? 0 : -180);
    requestAnimationFrame(() => {
      flipped += dir;
      place(k, dir > 0 ? -180 : 0);
      setTimeout(() => { leaf.classList.remove('turning'); busy = false; place(); }, 620);
    });
  }

  /* ---------- tirer une page au doigt ou à la souris ---------- */
  function bindDrag(book) {
    let start = null;
    book.addEventListener('pointerdown', (e) => {
      if (busy || e.button > 0 || e.target.closest('button, label')) return;
      start = { el: e.target, x: e.clientX, y: e.clientY, t: Date.now(), dir: 0, w: leaves[0]?.getBoundingClientRect().width || 300 };
      book.setPointerCapture(e.pointerId);
    });
    book.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      if (!start.dir) {
        if (Math.abs(dx) < 8) return;
        start.dir = dx < 0 ? 1 : -1;
        const max = leaves.length - (spread ? 0 : 1);
        if ((start.dir > 0 && flipped >= max) || (start.dir < 0 && flipped <= 0)) { start.dir = 2; return; }
        start.k = start.dir > 0 ? flipped : flipped - 1;
      }
      if (start.dir === 2) return;
      const p = Math.max(0, Math.min(1, Math.abs(dx) / (start.w * 1.1)));
      start.a = start.dir > 0 ? -180 * p : -180 + 180 * p;
      place(start.k, start.a);
    });
    const end = (e) => {
      if (!start) return;
      const s = start; start = null;
      if (!s.dir) {   // simple toucher : sur une photo, elle s'ouvre ; bord droit = page suivante, bord gauche = page précédente
        if (s.el.closest('[data-tap]')) return s.el.closest('[data-tap]').dispatchEvent(new CustomEvent('mv:tap', { bubbles: true }));
        const r = book.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width;
        if (x > 0.55) turn(1); else if (x < 0.45) turn(-1);
        return;
      }
      if (s.dir === 2) return;
      const fast = Date.now() - s.t < 300;
      const done = s.dir > 0 ? s.a < -70 || (fast && s.a < -15) : s.a > -110 || (fast && s.a > -165);
      const leaf = leaves[s.k]; leaf.classList.add('turning'); busy = true;
      if (done) flipped += s.dir;
      place(s.k, done ? (s.dir > 0 ? -180 : 0) : (s.dir > 0 ? 0 : -180));
      setTimeout(() => { leaf.classList.remove('turning'); busy = false; place(); }, 620);
    };
    book.addEventListener('pointerup', end);
    book.addEventListener('pointercancel', end);
  }

  async function refresh() {
    const faces = await buildFaces(); dlg.dispatchEvent(new CustomEvent('mv:faces', { detail: faces })); render(faces);
    // la page a disparu : on reste sur la dernière page de photos plutôt que sur le dos de l'album
    const last = leaves.length - (spread ? 1 : 2);
    if (flipped > last) { flipped = Math.max(0, last); place(); }
  }
  async function open() {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'album-dlg ' + (opts.cls || '');
      dlg.innerHTML = `<div class="al-head"><span class="al-count"></span><span class="grow"></span>
          <button class="icon-btn" data-al-close aria-label="${opts.names.close}">${icon('close')}</button></div>
        <div class="al-stage"><div class="al-book"></div></div>
        <div class="al-foot"><button class="text-link" data-al-prev>Précédente</button><span class="al-hint">Tirez le coin d'une page pour la tourner</span><button class="text-link" data-al-next>Suivante</button></div>`;
      document.body.append(dlg);
      $('[data-al-close]', dlg).onclick = () => dlg.close();
      $('[data-al-prev]', dlg).onclick = () => turn(-1);
      $('[data-al-next]', dlg).onclick = () => turn(1);
      dlg.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') turn(1); if (e.key === 'ArrowLeft') turn(-1); });
      bindDrag($('.al-book', dlg)); opts.setup?.(dlg, refresh);
      // toucher la table à côté du livre ferme l'album
      $('.al-stage', dlg).addEventListener('click', (e) => { if (e.target.classList.contains('al-stage')) dlg.close(); });
      let faces = null;
      matchMedia('(min-width: 900px)').addEventListener('change', () => { if (dlg.open && faces) { flipped = 0; render(faces); } });
      dlg.addEventListener('mv:faces', (e) => { faces = e.detail; });
    }
    flipped = 0; busy = false;
    const faces = await buildFaces();
    dlg.dispatchEvent(new CustomEvent('mv:faces', { detail: faces }));
    render(faces);
    dlg.showModal();
    opts.opened?.(dlg);
  }
  /** Feuilleter jusqu'à la face n° i (page après page, comme à la main), puis then(). */
  function goTo(i, then) {
    const want = Math.min(spread ? Math.ceil(i / 2) : i, leaves.length - (spread ? 0 : 1));
    const step = () => {
      if (flipped >= want) return then?.();
      if (busy) return setTimeout(step, 80);
      turn(1); setTimeout(step, 380);
    };
    setTimeout(step, 450);
  }
  return { open, goTo, refresh: () => dlg?.open && refresh(), get dlg() { return dlg; } };
};

/* ================= l'album photo du voyage ================= */
(() => {
  const PER_PAGE = 2;            // photos par page
  /* ---------- contenu : une suite de faces (couverture, pages, dos) ---------- */
  async function buildFaces() {
    const t = trip();
    let photos = [];
    try { photos = await PhotoDB.all(); } catch (e) { /* IndexedDB indisponible */ }
    const ids = new Set(t.places.map((p) => p.id));
    // les photos du voyage, y compris celles d'un lieu supprimé depuis (elles restent dans l'album)
    photos = photos.filter((ph) => !ph.audio && (ids.has(ph.placeId) || ph.tripId === t.id));
    const loose = photos.filter((ph) => !ph.placeId && !ph.placeGone);
    photos = photos.filter((ph) => !loose.includes(ph));
    // dans l'ordre du voyage : lieux visités jour après jour, puis les autres
    const order = [...visitedOrder(t), ...t.places.filter((p) => !p.done)];
    const faces = [{ kind: 'cover', html: `<div class="al-cover-label"><span class="al-cover-kicker">Album</span>${esc(t.name)}</div>` }];
    const dates = t.days.map((d) => d.date).filter(Boolean).sort();
    faces.push({ kind: 'page', html: `<div class="al-first"><span class="al-first-title">${esc(t.name)}</span>
      ${dates.length ? `<span class="al-first-dates">${esc(fmtDate(dates[0]))}${dates.length > 1 ? ' – ' + esc(fmtDate(dates[dates.length - 1])) : ''}</span>` : ''}
      <div class="al-tray">
        <label class="al-slot">${icon('camera')}<i></i><i></i><i></i><i></i><span>Ajouter des photos</span><input type="file" accept="image/*" multiple hidden></label>
        ${loose.length ? `<button type="button" class="al-pile"><span class="al-prints">${loose.slice(-3).map((ph) => `<img src="${urlOf(ph)}" alt="" draggable="false">`).join('')}</span>
          <span>${loose.length > 1 ? loose.length + ' photos à coller' : 'une photo à coller'}</span></button>` : ''}
      </div>
      ${photos.length ? '' : '<p class="al-empty">Vos photos viendront se coller ici, page après page.</p>'}</div>` });
    // les lieux supprimés du voyage gardent leurs photos, à la fin, sous le nom qu'ils avaient
    const gone = [];
    for (const ph of photos) if (!ids.has(ph.placeId)) {
      const key = ph.placeId || ph.placeName || '?'; let g = gone.find((x) => x.id === key);
      if (!g) gone.push(g = { id: key, name: ph.placeName || 'Un lieu retiré du voyage', gone: true });
    }
    for (const p of [...order, ...gone]) {
      const list = photos.filter((ph) => (p.gone ? !ids.has(ph.placeId) && (ph.placeId || ph.placeName || '?') === p.id : ph.placeId === p.id)).sort((a, b) => a.at - b.at);
      for (let i = 0; i < list.length; i += PER_PAGE) {
        const chunk = list.slice(i, i + PER_PAGE);
        const note = i === 0 && p.journal ? `<p class="al-note">${esc(p.journal.length > 140 ? p.journal.slice(0, 137) + '…' : p.journal)}</p>` : '';
        faces.push({ kind: 'page', html: `<div class="al-photos al-n${chunk.length}">${chunk.map((ph, k) => `<figure class="al-photo" style="--r:${((ph.id.charCodeAt(0) + k * 7) % 7 - 3) * 0.6}deg">
            <span class="al-frame" data-tap="${esc(ph.id)}" role="button" tabindex="0" aria-label="Voir la photo et sa date"><img src="${urlOf(ph, 'big')}" alt="" decoding="async" draggable="false"><i></i><i></i><i></i><i></i></span>
            <button type="button" class="al-store" data-al-store="${esc(ph.id)}">ranger</button></figure>`).join('')}</div>
          <div class="al-caption">${esc(p.name)}<small>${p.gone ? 'lieu retiré du voyage' : esc(fmtVisit(chunk[0].day || localISO(new Date(chunk[0].at))))}</small></div>${note}` });
      }
    }
    return faces;
  }

  /* ranger une photo : pour Magenta on la met de côté ; techniquement elle est effacée de l'appareil (et du Drive).
     Premier toucher : « vraiment ? » ; second toucher : elle glisse hors de la page. */
  function bindStore(book, refresh) {
    book.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-al-store]'); if (!b) return;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'la ranger ?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'ranger'; } }, 4000); return; }
      const rec = await PhotoDB.get(b.dataset.alStore); if (!rec) return;
      b.hidden = true;
      await Promise.all([liftAway($('img', b.closest('.al-photo'))), PhotoDB.del(rec.id)]);
      window.mvDrive?.removed(rec); await unvisitIfEmpty(rec.placeId);
      refresh();
      toast('Photo rangée', 2500);
    });
  }

  const book = window.mvBook({ cls: '', buildFaces, names: { end: 'Fin de l\'album', close: 'Fermer l\'album' },
    setup: (dlg, refresh) => {
      bindStore($('.al-book', dlg), refresh);
      // la 1re page : un emplacement vide pour ajouter des photos, et la pile de tirages qui attendent leur lieu
      const after = () => { refresh(); if (currentTab === 'carnet') renderCarnet(); };
      const bk = $('.al-book', dlg);
      bk.addEventListener('change', (e) => { if (e.target.closest('.al-slot')) { importPhotos([...e.target.files], after); e.target.value = ''; } });
      // toucher une photo : en grand, avec sa date qu'on peut changer
      bk.addEventListener('mv:tap', (e) => viewPhoto(e.target.dataset.tap, after));
      bk.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.tap) { e.preventDefault(); viewPhoto(e.target.dataset.tap, after); } });
      bk.addEventListener('click', async (e) => { if (!e.target.closest('.al-pile')) return; const n = await firstLoose(); if (n) viewPhoto(n.id, after); });
    } });
  window.mvAlbum = { open: book.open };
})();
