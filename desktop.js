/* Version ordinateur : largeur du carnet réglable, bouton « Élargir », survol ligne ↔ épingle, raccourcis clavier.
   Mise en page : desktop.css. Rien ne change sur téléphone (tout dépend de DESK, 900 px et plus). */
(() => {
  const DESK = matchMedia('(min-width: 900px)');
  const root = document.documentElement;
  const sheet = document.getElementById('sheet');
  const KEY = 'mv.panelW';
  const cssNum = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0;
  const minW = () => cssNum('--panel-min') || 380;
  const maxW = () => Math.max(minW(), Math.round(innerWidth * (cssNum('--panel-max-ratio') || 0.66)));
  const panelW = () => sheet.getBoundingClientRect().width;
  const wideW = maxW;  // « élargir » = le plus large possible : le plus de jours côte à côte dans l'agenda

  let mapTimer = null;
  function refreshMap() {
    if (typeof map === 'undefined') return;
    cancelAnimationFrame(mapTimer);
    mapTimer = requestAnimationFrame(() => map.invalidateSize({ pan: true, animate: false }));
  }
  function setWidth(px, keep = true) {
    if (px == null) { root.style.removeProperty('--panel-w'); if (keep) localStorage.removeItem(KEY); }
    else {
      px = Math.round(Math.min(maxW(), Math.max(minW(), px)));
      root.style.setProperty('--panel-w', px + 'px');
      if (keep) localStorage.setItem(KEY, String(px));
    }
    refreshMap(); syncWiden();
  }

  /* poignée sur le bord droit : glisser, ou flèches du clavier, double-clic = largeur de départ */
  const grip = document.createElement('div');
  grip.className = 'panel-resize';
  grip.tabIndex = 0;
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'vertical');
  grip.setAttribute('aria-label', 'Largeur du carnet');
  grip.title = 'Glisser pour élargir ou réduire le carnet (double-clic : largeur de départ)';
  sheet.appendChild(grip);
  let dragX = null, dragW = 0;
  grip.addEventListener('pointerdown', (e) => {
    if (!DESK.matches) return;
    dragX = e.clientX; dragW = panelW();
    grip.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => { if (dragX != null) setWidth(dragW + e.clientX - dragX, false); });
  const endDrag = () => {
    if (dragX == null) return;
    dragX = null; document.body.classList.remove('resizing');
    setWidth(panelW());
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', () => setWidth(null));
  grip.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === 'ArrowLeft') setWidth(panelW() - step);
    else if (e.key === 'ArrowRight') setWidth(panelW() + step);
    else return;
    e.preventDefault();
  });

  /* bouton près du titre : carnet large (plusieurs jours côte à côte) ou normal */
  const widen = document.createElement('button');
  widen.className = 'icon-btn widen';
  document.querySelector('.topbar').appendChild(widen);
  const isWide = () => panelW() >= 700;
  function syncWiden() {
    const w = isWide();
    widen.innerHTML = icon('widen') + (w ? 'réduire' : 'élargir');
    widen.title = w ? 'Revenir à un carnet étroit' : 'Élargir le carnet : plus de jours côte à côte dans le planning';
  }
  widen.addEventListener('click', () => {
    setWidth(isWide() ? null : wideW());
    setTimeout(() => { if (typeof fitAll === 'function') fitAll(); }, 80);
  });

  /* passer au petit bureau depuis le carnet à gauche */
  const toDesk = document.createElement('button');
  toDesk.className = 'icon-btn to-desk';
  toDesk.innerHTML = icon('fit') + 'bureau';
  toDesk.title = 'Disposer chaque partie en feuilles libres sur la carte';
  document.querySelector('.topbar').appendChild(toDesk);
  toDesk.addEventListener('click', () => window.mvDesk?.setMode('bureau'));

  const saved = +localStorage.getItem(KEY);
  if (saved && DESK.matches) setWidth(saved, false); else syncWiden();
  // fenêtre redimensionnée : la largeur retenue reste dans les bornes
  window.addEventListener('resize', () => {
    const s = +localStorage.getItem(KEY);
    if (DESK.matches && s) setWidth(s, false); else syncWiden();
  });
  DESK.addEventListener?.('change', refreshMap);

  /* survol d'une ligne de lieu : son épingle se soulève sur la carte */
  let lit = null;
  const pinOf = (id) => markerById[id]?.getElement()?.querySelector('.wc-pin');
  document.addEventListener('mouseover', (e) => {
    if (!DESK.matches) return;
    const row = e.target.closest('[data-pid]');
    const id = row?.dataset.pid || null;
    if (id === lit) return;
    if (lit) pinOf(lit)?.classList.remove('hover');
    lit = id;
    if (id) pinOf(id)?.classList.add('hover');
  });


  /* clavier : « / » pour chercher un lieu, Échap pour fermer les résultats */
  document.addEventListener('keydown', (e) => {
    const t = e.target, typing = t.closest?.('input, textarea, select, [contenteditable="true"]');
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !document.querySelector('dialog[open]')) {
      e.preventDefault(); document.getElementById('searchInput').focus();
    } else if (e.key === 'Escape' && t.id === 'searchInput') {
      document.getElementById('searchResults').hidden = true; t.blur();
    }
  });

  /* invitation à installer : le texte parle d'ordinateur, pas de téléphone */
  const hint = document.getElementById('installHint');
  if (hint && DESK.matches && hint.firstChild?.nodeType === 3) hint.firstChild.textContent = "Installer l'app sur cet ordinateur ";
})();

/* ============ Le petit bureau ============
   Sur ordinateur, chaque partie de l'app (lieux, planning, trajets, préparer, carnet, plus) devient une feuille
   posée sur la carte. On la prend par son ruban ou son titre pour la déplacer, par le coin corné pour l'agrandir,
   on la range avec la croix et on la ressort depuis la barre du bas. Positions retenues dans « mv.desk.v1 ».
   Le titre du voyage et la recherche se déplacent aussi (en tirant le ruban du titre).
   Les onglets du téléphone restent tels quels : on y revient dès que la fenêtre passe sous 900 px. */
(() => {
  const DESK = matchMedia('(min-width: 900px)');
  const KEY = 'mv.desk.v1';
  const tokNum = (name, d) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || d;
  const sheetBody = document.querySelector('.sheet-body');
  const topbar = document.querySelector('.topbar');
  const NAMES = [...document.querySelectorAll('.tabs [data-tab]')].map((b) => ({ id: b.dataset.tab, label: b.textContent.trim() }));
  const TITLES = { places: 'Mes lieux', plan: 'Planning', times: 'Trajets', prep: 'Préparer', carnet: 'Carnet', more: 'Plus' };
  let desk;
  try { desk = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { desk = {}; }
  desk.mode ||= 'bureau'; desk.wins ||= {}; desk.order ||= [];
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(desk)); } catch (e) { /* plein */ } };
  // ordinateur : bureau sauf si on a choisi « carnet à gauche » ; téléphone : seulement si on l'a demandé dans « Plus »
  const on = () => (DESK.matches ? desk.mode === 'bureau' : !!desk.phone);
  let active = false;

  /* emplacements de départ, d'après la taille de l'écran */
  function defaults() {
    const W = innerWidth, H = innerHeight, mid = (w) => Math.round((W - w) / 2);
    if (W < 900) {   // téléphone : petites feuilles (tokens --desk-phone-w/h), le planning en bas, les autres en escalier
      const w = Math.round((W - 20) * tokNum('--desk-phone-w', .78)), h = Math.round(H * tokNum('--desk-phone-h', .42));
      const sheet = (i) => ({ x: 10 + i * 14, y: 104 + i * 22, w, h, open: false });
      return { topbar: { x: 10, y: 10, w: W - 20 }, plan: { x: 10, y: H - h - 84, w, h, open: true },
        places: sheet(0), times: sheet(1), prep: sheet(2), carnet: sheet(1), more: sheet(3) };
    }
    return {
      topbar: { x: 22, y: 18, w: 430 },
      plan:   { x: 22, y: 150, w: 450, h: Math.max(360, H - 250), open: true },
      places: { x: W - 510, y: 86, w: 420, h: Math.min(560, Math.round(H * .62)), open: true },
      times:  { x: mid(440) + 40, y: 90, w: 440, h: Math.min(620, H - 160), open: false },
      prep:   { x: mid(420) + 90, y: 120, w: 420, h: Math.min(600, H - 170), open: false },
      carnet: { x: mid(440) + 10, y: 70, w: 440, h: Math.min(640, H - 140), open: false },
      more:   { x: mid(400) + 120, y: 140, w: 400, h: Math.min(580, H - 180), open: false },
    };
  }
  const pos = (id) => (desk.wins[id] ||= { ...defaults()[id] });
  /* 9/12 : feuilles plus petites au départ. Les tailles retenues avant ce changement sont oubliées une fois
     (on garde quelles feuilles étaient ouvertes), pour que tout le monde profite des nouvelles tailles. */
  if (desk.v !== 2) {
    const d = defaults();
    Object.keys(desk.wins).forEach((id) => { if (d[id]) desk.wins[id] = { ...d[id], ...(id !== 'topbar' ? { open: !!desk.wins[id].open } : {}) }; });
    desk.v = 2; keep();
  }

  /* --- les feuilles --- */
  const wins = {};
  NAMES.forEach(({ id }, i) => {
    const w = document.createElement('section');
    w.className = 'desk-win'; w.dataset.win = id;
    w.style.setProperty('--tilt', (i % 2 ? 1 : -1) * (id === 'prep' ? 1.8 : 1) + '');
    w.setAttribute('aria-label', TITLES[id] || id);
    w.innerHTML = `<div class="win-paper">
        <header class="win-head"><h2>${TITLES[id] || id}</h2>
          <button class="icon-btn win-close" title="Ranger cette feuille" aria-label="Ranger cette feuille">${icon('close')}</button></header>
        <div class="win-body"></div></div>
      <span class="win-tape" aria-hidden="true"></span>
      <span class="win-fold" title="Tirer pour agrandir" aria-hidden="true"></span>`;
    document.body.appendChild(w);
    wins[id] = w;
    w.addEventListener('pointerdown', () => front(id), true);
    w.querySelector('.win-close').addEventListener('click', () => close(id));
    dragger(w, [w.querySelector('.win-head'), w.querySelector('.win-tape')], (dx, dy, start) => {
      const p = pos(id); p.x = start.x + dx; p.y = start.y + dy; place(id);
    }, () => ({ x: pos(id).x, y: pos(id).y }));
    dragger(w, [w.querySelector('.win-fold')], (dx, dy, start) => {
      const p = pos(id); p.w = Math.max(tokNum('--desk-min-w', 150), start.w + dx); p.h = Math.max(tokNum('--desk-min-h', 110), start.h + dy); place(id);
    }, () => ({ w: pos(id).w, h: pos(id).h }));
  });

  let noClickUntil = 0;
  addEventListener('click', (ev) => { if (Date.now() < noClickUntil) { ev.stopPropagation(); ev.preventDefault(); } }, true);

  /* glisser à la souris : appelle move(dx, dy, départ) ; un simple clic reste un clic */
  function dragger(win, handles, move, startOf) {
    handles.forEach((h) => h.addEventListener('pointerdown', (e) => {
      if (!active || e.button !== 0 || e.target.closest('button:not(.trip-btn), input, select, a')) return;
      const x0 = e.clientX, y0 = e.clientY, start = startOf(); let moved = false;
      const mv = (ev) => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        if (!moved) { moved = true; getSelection()?.removeAllRanges(); win.classList.add('lifting'); document.body.classList.add('desk-dragging'); }
        move(dx, dy, start);
      };
      const up = () => {
        removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        if (!moved) return;
        win.classList.remove('lifting'); document.body.classList.remove('desk-dragging'); keep();
        // le clic qui suit un glisser ne doit rien ouvrir (ruban du titre = liste des voyages)
        noClickUntil = Date.now() + 80;
      };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    }));
  }

  /* garde toujours le haut de la feuille attrapable, même si l'écran rapetisse */
  function clampPos(p, minVisible = 120) {
    const W = innerWidth, H = innerHeight;
    if (p.w) p.w = Math.min(p.w, W - 24);
    if (p.h) p.h = Math.min(p.h, H - 24);
    p.x = Math.min(Math.max(p.x, minVisible - (p.w || 300)), W - minVisible);
    p.y = Math.min(Math.max(p.y, 4), H - 60);
  }
  function place(id) {
    const p = pos(id); clampPos(p);
    const w = wins[id];
    Object.assign(w.style, { left: p.x + 'px', top: p.y + 'px', width: p.w + 'px', height: p.h + 'px' });
    w.style.setProperty('--k', zoomOf(p));
    w.hidden = !p.open;
  }
  /* le contenu suit la taille de la feuille : agrandir la feuille en tirant le coin agrandit le texte, les pictos
     et les marges (CSS zoom). On prend le plus petit des deux rapports (largeur, hauteur) : élargir seulement
     garde la même taille de texte et laisse le planning passer sur deux colonnes. Bornes pour rester lisible. */
  function zoomOf(p) {
    const phone = innerWidth < 900;
    // téléphone : une feuille pleine largeur et demi-hauteur = taille normale ; les feuilles de départ sont à ~0,8
    const refW = phone ? innerWidth - 20 : 420, refH = phone ? innerHeight * .5 : 520;
    const k = Math.min(p.w / refW, p.h / refH);
    return Math.round(Math.min(tokNum('--desk-zoom-max', 1.7), Math.max(tokNum('--desk-zoom-min', .5), k)) * 100) / 100;
  }
  function placeTopbar() {
    const p = pos('topbar'); clampPos(p, 160);
    Object.assign(topbar.style, { left: p.x + 'px', top: p.y + 'px', width: p.w + 'px' });
  }
  dragger(topbar, [document.getElementById('tripBtn')], (dx, dy, start) => {
    const p = pos('topbar'); p.x = start.x + dx; p.y = start.y + dy; placeTopbar();
  }, () => ({ x: pos('topbar').x, y: pos('topbar').y }));

  /* la feuille touchée passe dessus, se redresse, et devient l'onglet « courant » pour le reste de l'app */
  function front(id) {
    desk.order = [...desk.order.filter((x) => x !== id), id];
    desk.order.forEach((x, i) => wins[x]?.style.setProperty('--z', i + 1));
    Object.entries(wins).forEach(([x, w]) => w.classList.toggle('front', x === id));
    if (active) currentTab = id;
    syncDock();
  }
  function open(id) {
    const p = pos(id); const wasOpen = p.open; p.open = true; place(id); front(id);
    if (!wasOpen || !wins[id].querySelector('.tab-panel')?.childElementCount) renderOne(id);
    keep();
  }
  function close(id) {
    pos(id).open = false; place(id); keep();
    const top = [...desk.order].reverse().find((x) => pos(x).open);
    if (top) front(top); else syncDock();
  }

  /* téléphone : toucher la carte à côté des feuilles range celle du dessus (un déplacement de carte ne compte pas) */
  if (typeof map !== 'undefined') map.on('click', () => {
    if (!active || !matchMedia('(max-width: 899px)').matches) return;
    const top = [...desk.order].reverse().find((x) => pos(x).open);
    if (top) close(top);
  });

  /* --- la barre du bas : une étiquette par feuille --- */
  const dock = document.createElement('nav');
  dock.className = 'desk-dock'; dock.setAttribute('aria-label', 'Feuilles du bureau');
  dock.innerHTML = NAMES.map(({ id, label }) => `<button data-dock="${id}">${label}</button>`).join('') +
    `<span class="dock-sep" aria-hidden="true"></span>
     <button class="dock-small" data-act="tidy" title="Remettre chaque feuille à sa place de départ">tout ranger</button>
     <button class="dock-small" data-act="carnet"></button>`;
  document.body.appendChild(dock);
  dock.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.dock) {
      const id = b.dataset.dock, p = pos(id);
      if (p.open && wins[id].classList.contains('front')) close(id); else open(id);
    } else if (b.dataset.act === 'tidy') {
      const d = defaults(); desk.wins = {}; Object.assign(desk.wins, d);
      Object.keys(wins).forEach(place); placeTopbar(); front('plan'); renderOpen(); keep();
    } else if (b.dataset.act === 'carnet') { if (DESK.matches) setMode('carnet'); else setPhone(false); }
  });
  function syncDock() {
    dock.querySelectorAll('[data-dock]').forEach((b) => {
      const id = b.dataset.dock, p = pos(id);
      b.classList.toggle('open', !!p.open);
      b.classList.toggle('front', !!p.open && wins[id].classList.contains('front'));
      b.title = p.open ? (wins[id].classList.contains('front') ? 'Ranger cette feuille' : 'Mettre cette feuille dessus') : 'Sortir cette feuille';
    });
  }

  /* --- rendu : toutes les feuilles ouvertes, pas seulement l'onglet courant --- */
  const baseRenderTab = renderTab, baseShowTab = showTab;
  function renderOne(id) {
    const keepTab = currentTab; currentTab = id;
    try { baseRenderTab(); } catch (e) { console.error(e); }
    currentTab = keepTab;
  }
  function renderOpen() {
    const keepTab = currentTab;
    // les trajets redessinent et recadrent la carte : on ne les recalcule que s'ils sont la feuille du dessus
    NAMES.forEach(({ id }) => { if (pos(id).open && (id !== 'times' || id === keepTab)) renderOne(id); });
    currentTab = keepTab;
  }
  renderTab = function () {
    if (active) return renderOpen();
    const r = baseRenderTab();
    if (currentTab === 'more' && !DESK.matches) addPhoneOption();
    return r;
  };
  /* téléphone : dans « Plus », de quoi essayer la vue bureau (désactivée au départ) */
  function addPhoneOption() {
    const el = document.getElementById('tab-more');
    if (!el || el.querySelector('.view-card')) return;
    const card = document.createElement('div');
    card.className = 'view-card';
    card.innerHTML = `<h3 style="margin-top:0">Vue bureau</h3>
      <div class="muted">Comme sur l'ordinateur : chaque partie devient une feuille qu'on déplace au doigt sur la carte, en la tenant par son titre. On revient à la vue habituelle avec « vue téléphone » dans la barre du bas.</div>
      <button class="btn small" type="button">Essayer sur ce téléphone</button>`;
    card.querySelector('button').addEventListener('click', () => setPhone(true));
    const syncH = [...el.querySelectorAll('h3')].find((h) => /Synchroniser/.test(h.textContent));
    el.insertBefore(card, syncH || null);
  }
  showTab = function (name) { if (!active) return baseShowTab(name); currentTab = name; open(name); renderOne(name); };

  /* la carte se recadre dans l'espace laissé libre entre les feuilles (gauche / droite) et au-dessus de la barre du bas */
  if (typeof map !== 'undefined') {
    const fit = map.fitBounds.bind(map);
    map.fitBounds = function (b, o = {}) {
      if (!active) return fit(b, o);
      const W = innerWidth, H = innerHeight; let left = 0, right = 0;
      Object.entries(wins).forEach(([id, w]) => {
        if (!pos(id).open) return;
        const r = w.getBoundingClientRect();
        if (r.left + r.width / 2 < W / 2) left = Math.max(left, r.right); else right = Math.max(right, W - r.left);
      });
      if (W - left - right < 320) left = right = 0;   // trop serré : tant pis, on prend toute la carte
      const pad = o.padding || [40, 40];
      return fit(b, { ...o, padding: undefined, paddingTopLeft: [left + pad[0], pad[1]], paddingBottomRight: [right + pad[0], pad[1] + 70] });
    };
  }

  /* --- entrer et sortir du bureau --- */
  function enter() {
    if (active) return;
    active = true;
    document.body.classList.add('bureau');
    NAMES.forEach(({ id }) => {
      const panel = document.getElementById('tab-' + id);
      panel.hidden = false;
      wins[id].querySelector('.win-body').appendChild(panel);
      place(id);
    });
    placeTopbar();
    const top = [...desk.order].reverse().find((x) => pos(x).open) || NAMES.find(({ id }) => pos(id).open)?.id;
    if (top) front(top); else syncDock();
    desk.order.forEach((x, i) => wins[x]?.style.setProperty('--z', i + 1));
    renderOpen();
    if (typeof map !== 'undefined') setTimeout(() => { map.invalidateSize({ pan: false }); if (typeof fitAll === 'function') fitAll(); }, 50);
  }
  function leave() {
    if (!active) return;
    active = false;
    document.body.classList.remove('bureau');
    NAMES.forEach(({ id }) => sheetBody.appendChild(document.getElementById('tab-' + id)));
    Object.values(wins).forEach((w) => (w.hidden = true));
    topbar.style.removeProperty('left'); topbar.style.removeProperty('top'); topbar.style.removeProperty('width');
    baseShowTab(NAMES.some((n) => n.id === currentTab) ? currentTab : 'places');
    if (typeof map !== 'undefined') setTimeout(() => map.invalidateSize({ pan: false }), 50);
  }
  function apply() {
    const b = dock.querySelector('[data-act="carnet"]');
    b.textContent = DESK.matches ? 'carnet à gauche' : 'vue téléphone';
    b.title = DESK.matches ? 'Revenir au carnet fixe à gauche de la carte' : 'Revenir à la vue habituelle du téléphone';
    if (on()) enter(); else leave();
  }
  function setMode(m) { desk.mode = m; keep(); apply(); }
  function setPhone(v) { desk.phone = v; keep(); apply(); if (!v) toast('Vue téléphone'); }
  window.mvDesk = { setMode, setPhone };
  DESK.addEventListener?.('change', apply);
  addEventListener('resize', () => { if (active) { Object.keys(wins).forEach(place); placeTopbar(); } });
  apply();
})();
