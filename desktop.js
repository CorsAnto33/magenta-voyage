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
  const wideW = () => Math.min(maxW(), Math.max(760, Math.round(innerWidth * 0.58)));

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

  /* bouton près du titre : carnet large (planning sur deux colonnes) ou normal */
  const widen = document.createElement('button');
  widen.className = 'icon-btn widen';
  document.querySelector('.topbar').appendChild(widen);
  const isWide = () => panelW() >= 700;
  function syncWiden() {
    const w = isWide();
    widen.innerHTML = icon('widen') + (w ? 'réduire' : 'élargir');
    widen.title = w ? 'Revenir à un carnet étroit' : 'Élargir le carnet : planning et lieux sur deux colonnes';
  }
  widen.addEventListener('click', () => {
    setWidth(isWide() ? null : wideW());
    setTimeout(() => { if (typeof fitAll === 'function') fitAll(); }, 80);
  });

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
  sheet.addEventListener('mouseover', (e) => {
    if (!DESK.matches) return;
    const row = e.target.closest('[data-pid]');
    const id = row?.dataset.pid || null;
    if (id === lit) return;
    if (lit) pinOf(lit)?.classList.remove('hover');
    lit = id;
    if (id) pinOf(id)?.classList.add('hover');
  });
  sheet.addEventListener('mouseleave', () => { if (lit) pinOf(lit)?.classList.remove('hover'); lit = null; });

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
