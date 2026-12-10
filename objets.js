'use strict';
/* Magenta Voyage : d'autres objets du bureau de voyage, qu'on manipule comme en vrai.
   - Le passeport : couverture en cuir dorée, pages guillochées qu'on feuillette (moteur du livre : mvBook dans album.js),
     un tampon encré par pays visité. Un pays tout juste visité est tamponné sous nos yeux à l'ouverture.
   - La boussole : posée sur la carte, son aiguille montre le prochain lieu de la journée.
   Styles : objets.css, valeurs : tokens.css §14. */

/* ================= le passeport ================= */
(() => {
  const PER_PAGE = 3;                     // tampons par page
  const SEEN_KEY = 'mv.stamped.v1';       // pays déjà tamponnés sur cet appareil (le tampon ne se rejoue pas)
  const MONTHS = ['JANV', 'FÉVR', 'MARS', 'AVR', 'MAI', 'JUIN', 'JUIL', 'AOÛT', 'SEPT', 'OCT', 'NOV', 'DÉC'];
  const hash = (s) => {   // bien mélangé : deux codes pays proches n'ont pas le même tampon
    let h = 0x9e3779b9; for (const c of String(s)) { h = Math.imul(h ^ c.charCodeAt(0), 0x5bd1e995); h ^= h >>> 13; }
    return (Math.imul(h ^ (h >>> 15), 0x27d4eb2d) ^ (h >>> 16)) >>> 0;
  };
  const stampDate = (iso) => { if (!iso) return ''; if (String(iso).length === 4) return String(iso); const d = new Date(String(iso).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? '' : `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const longDate = (iso) => String(iso).length === 4 ? 'en ' + iso : new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const upper = (s) => String(s || '').toLocaleUpperCase('fr-FR');
  const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || []; } catch (e) { return []; } };

  /** Les pays visités, du premier au dernier : date de la première arrivée (écrite sur la carte du monde, sinon le jour du premier lieu visité)
   *  et ville du premier lieu visité. Calculés dans carnet.js (countryStamps), qui sait dans quel coin de carte est chaque lieu. */
  const stamps = () => countryStamps();

  /* un tampon : forme et encre choisies selon le pays, toujours les mêmes pour un même pays */
  const SHAPES = ['round', 'rect', 'octo', 'round', 'arch'];
  function stampSvg(s, k) {
    const h = hash(s.cc); const shape = SHAPES[(h >>> 11) % SHAPES.length];
    const ink = `var(--stamp-ink-${1 + (h >>> 3) % 5})`;
    const name = upper(s.name); const date = stampDate(s.at); const city = upper(s.city);
    const fit = (txt, max) => Math.min(1, max / Math.max(1, txt.length));   // les noms longs se resserrent
    let body;
    const train = '<path d="M-7 -4 h14 v8 a2 2 0 0 1 -2 2 h-10 a2 2 0 0 1 -2 -2 z M-7 0 h14 M-4 6 l-2 3 M4 6 l2 3" fill="none" stroke-width="1.4"/><circle cx="-3.5" cy="3" r=".9"/><circle cx="3.5" cy="3" r=".9"/>';
    if (shape === 'round') {
      const id = 'arc' + s.cc + k;
      body = `<circle r="46" fill="none" stroke-width="3"/><circle r="40" fill="none" stroke-width="1.2"/>
        <defs><path id="${id}t" d="M-32 0 A32 32 0 0 1 32 0"/><path id="${id}b" d="M-33 0 A33 33 0 0 0 33 0"/></defs>
        <text font-size="${10.5 * fit(name, 14)}" letter-spacing="1.5" font-weight="800"><textPath href="#${id}t" startOffset="50%" text-anchor="middle">${esc(name)}</textPath></text>
        <text font-size="8" letter-spacing="2" font-weight="700"><textPath href="#${id}b" startOffset="50%" text-anchor="middle" dominant-baseline="hanging">ENTRÉE</textPath></text>
        <g transform="translate(0 -9)">${train}</g>
        <path d="M-24 4 H24 M-24 17 H24" stroke-width="1"/>
        <text y="13.5" font-size="7.6" font-weight="800" text-anchor="middle">${esc(date)}</text>`;
    } else if (shape === 'rect') {
      body = `<rect x="-58" y="-34" width="116" height="68" rx="5" fill="none" stroke-width="3"/><rect x="-53" y="-29" width="106" height="58" rx="2" fill="none" stroke-width="1"/>
        <text y="-12" font-size="${13 * fit(name, 13)}" letter-spacing="1" font-weight="800" text-anchor="middle">${esc(name)}</text>
        <path d="M-44 -5 H44" stroke-width="1"/>
        <text y="9" font-size="7.4" letter-spacing=".6" font-weight="700" text-anchor="middle">ADMIS${date ? ' · ' + esc(date) : ''}</text>
        <text y="22" font-size="${7 * fit(city, 18)}" letter-spacing="1" font-weight="700" text-anchor="middle">${esc(city || 'ARRIVÉE')}</text>`;
    } else if (shape === 'octo') {
      body = `<path d="M-22 -50 H22 L50 -22 V22 L22 50 H-22 L-50 22 V-22 Z" fill="none" stroke-width="3"/><path d="M-19 -43 H19 L43 -19 V19 L19 43 H-19 L-43 19 V-19 Z" fill="none" stroke-width="1"/>
        <text y="-16" font-size="7.5" letter-spacing="2" font-weight="700" text-anchor="middle">ARRIVÉE</text>
        <text y="2" font-size="${11.5 * fit(name, 10)}" letter-spacing="1" font-weight="800" text-anchor="middle">${esc(name)}</text>
        <text y="17" font-size="7.4" font-weight="800" text-anchor="middle">${esc(date)}</text>
        <text y="29" font-size="${6.5 * fit(city, 13)}" letter-spacing="1" font-weight="700" text-anchor="middle">${esc(city)}</text>`;
    } else {   // en arche : un tampon de gare
      body = `<path d="M-52 34 V-6 A52 40 0 0 1 52 -6 V34 Z" fill="none" stroke-width="3"/><path d="M-46 28 V-5 A46 34 0 0 1 46 -5 V28 Z" fill="none" stroke-width="1"/>
        <g transform="translate(0 -20)">${train}</g>
        <text y="2" font-size="${12 * fit(name, 12)}" letter-spacing="1" font-weight="800" text-anchor="middle">${esc(name)}</text>
        <path d="M-36 9 H36" stroke-width="1"/>
        <text y="21" font-size="7.4" font-weight="800" text-anchor="middle">${esc(date)}</text>`;
    }
    const rot = ((h >>> 19) % 25) - 12;
    return `<svg class="stamp stamp-${shape}" viewBox="-62 -54 124 108" style="--ink:${ink};--rot:${rot}deg" role="img" aria-label="Tampon ${esc(s.name)}${date ? ', ' + esc(date) : ''}">
      <g filter="url(#stamp-ink)" fill="currentColor" stroke="currentColor">${body}</g></svg>`;
  }

  function buildFaces() {
    const list = stamps(); const old = new Set(seen());
    const faces = [{ kind: 'cover', html: `<div class="pp-cover">
        <span class="pp-gilt pp-kicker">Carnet de voyage</span>
        <svg class="pp-emblem" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="22"/><ellipse cx="30" cy="30" rx="9" ry="22"/><path d="M8 30 H52 M12 19 H48 M12 41 H48"/><path d="M30 2 V8 M30 52 V58 M2 30 H8 M52 30 H58" stroke-width="2.2"/></svg>
        <span class="pp-gilt pp-title">Passeport</span>
        <span class="pp-chip" aria-hidden="true"></span></div>` }];
    const first = list[0]?.at;
    faces.push({ kind: 'page', html: `<div class="pp-id">
        <div class="pp-id-head">Passeport de voyage <span>P · MV</span></div>
        <div class="pp-id-body"><div class="pp-photo" aria-hidden="true"><span>M</span><i class="pp-holo"></i></div>
          <dl><dt>Titulaire</dt><dd class="pp-name">Magenta</dd>
            <dt>Pays visités</dt><dd>${list.length || 'aucun pour l\'instant'}</dd>
            <dt>Premier tampon</dt><dd>${first ? esc(longDate(first)) : '—'}</dd>
            <dt>Délivré par</dt><dd>Magenta Voyage</dd></dl></div>
        <div class="pp-mrz" aria-hidden="true">P&lt;MAGENTA&lt;&lt;VOYAGE&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;<br>${String(list.length).padStart(2, '0')}MV${(first || '').replace(/-/g, '').slice(2) || '000000'}&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</div>
      </div>` });
    const pages = Math.max(2, Math.ceil(list.length / PER_PAGE) + 1);   // toujours une page vierge à la fin, qui attend le prochain pays
    let fresh = -1;
    for (let pg = 0; pg < pages; pg++) {
      const chunk = list.slice(pg * PER_PAGE, (pg + 1) * PER_PAGE);
      const html = chunk.map((s, i) => {
        const isNew = !old.has(s.cc); if (isNew && fresh < 0) fresh = faces.length;
        // toucher un tampon : changer sa date (un bouton, pour que le livre ne tourne pas la page)
        return `<div class="pp-slot pp-slot-${i}${isNew ? ' pp-new' : ''}"><button type="button" class="pp-stamp-btn" data-stamp="${esc(s.cc)}" title="Changer la date">${stampSvg(s, pg * PER_PAGE + i)}</button></div>`;
      }).join('');
      faces.push({ kind: 'page', html: `<div class="pp-visas"><span class="pp-visas-title">Visas</span>${html}
        ${!list.length && pg === 0 ? '<p class="pp-empty">Cochez un lieu « visité » dans sa fiche : son pays viendra se tamponner ici.</p>' : ''}
        <span class="pp-num">${pg + 2}</span></div>` });
    }
    faces.fresh = fresh;
    return faces;
  }

  /* le filtre d'encre : un tampon en caoutchouc n'encre jamais tout à fait partout */
  const INK_FILTER = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="stamp-ink" x="-10%" y="-10%" width="120%" height="120%">
    <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/>
    <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2 1.75" result="holes"/>
    <feComposite in="SourceGraphic" in2="holes" operator="in" result="inked"/>
    <feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="9" result="w"/>
    <feDisplacementMap in="inked" in2="w" scale="2.2"/></filter></svg>`;

  let faces = null;
  const book = window.mvBook({
    cls: 'passport-dlg',
    buildFaces: () => (faces = buildFaces()),
    names: { end: 'Fin du passeport', close: 'Fermer le passeport' },
    setup: (dlg, refresh) => {
      dlg.insertAdjacentHTML('beforeend', INK_FILTER); $('.al-hint', dlg).textContent = 'Tirez le coin d\'une page pour feuilleter, touchez un tampon pour changer sa date';
      // la date d'un tampon se corrige sur une fiche, comme sur la carte du monde
      $('.al-book', dlg).addEventListener('click', (e) => {
        const b = e.target.closest('[data-stamp]'); if (!b) return;
        const s = stamps().find((x) => x.cc === b.dataset.stamp); if (!s) return;
        $('.world-slip', dlg)?.remove();
        const close = () => slip.remove();
        const slip = dateSlip({ title: s.name, note: s.regions.length > 1 ? 'La date du tampon est la première arrivée dans le pays.' : '', d: s.at, d2: '', noEnd: true, okLabel: 'Enregistrer',
          onOk: (d) => { window.mvStampDate(s.cc, d); close(); refresh(); toast('Tampon ' + s.name + (d ? ' : ' + stampDate(d).toLowerCase() : ' : sans date')); },
          onCancel: close });
        slip.classList.add('pp-slip'); dlg.append(slip);
      });
    },
    opened: (dlg) => {
      // la photo d'identité : la toute première photo du carnet, s'il y en a une
      PhotoDB.all().then((l) => {
        const ph = l.sort((a, b) => a.at - b.at)[0]; const box = $('.pp-photo', dlg); if (!ph || !box) return;
        box.style.backgroundImage = `url("${urlOf(ph)}")`; box.classList.add('has-photo');
      }).catch(() => {});
      // un pays visité depuis la dernière fois : on va à sa page et on le tamponne
      const all = stamps().map((s) => s.cc);
      localStorage.setItem(SEEN_KEY, JSON.stringify(all));
      if (!faces || faces.fresh < 0) return;
      book.goTo(faces.fresh, () => $$('.pp-new', dlg).forEach((el, i) => setTimeout(() => el.classList.add('pressing'), 250 + i * 450)));
    },
  });
  window.mvPassport = { open: book.open };
})();

/* ================= la boussole ================= */
/* Vraie boussole : sur téléphone, une fois touchée, elle suit l'orientation du téléphone (window.mvHeading, nav.js) :
   le N du cadran montre le vrai nord et l'aiguille magenta montre le prochain lieu, là où il est vraiment.
   Sans boussole dans l'appareil (ordinateur), elle se règle sur la carte, nord en haut.
   Toucher la boussole : la réveiller (1re fois), puis montrer le lieu. Toucher son papier : « Y aller » (guidage, nav.js). */
(() => {
  const el = document.createElement('div');
  el.className = 'compass'; el.hidden = true;
  el.innerHTML = `<button type="button" class="compass-body">
      <span class="compass-bail"></span>
      <span class="compass-dial">
        <svg viewBox="-50 -50 100 100"><g class="compass-card"><g class="compass-ticks">${Array.from({ length: 36 }, (_, i) => `<path d="M0 -40 V${i % 9 === 0 ? -33 : i % 3 === 0 ? -35.5 : -37.5}" transform="rotate(${i * 10})"/>`).join('')}</g>
          <text y="-22" class="compass-n">N</text><text x="24" y="3.5">E</text><text y="29">S</text><text x="-24" y="3.5">O</text>
          <path class="compass-rose" d="M0 -14 L3 -3 L14 0 L3 3 L0 14 L-3 3 L-14 0 L-3 -3 Z"/></g>
        </svg>
        <span class="compass-needle"><i></i><i></i></span>
        <span class="compass-pivot"></span>
        <span class="compass-glass"></span>
      </span>
    </button>
    <button type="button" class="compass-label"><b></b><small class="compass-dist"></small><small class="compass-hint" hidden>touchez la boussole pour l'orienter</small><span class="compass-go">Y aller</span></button>`;
  document.body.append(el);
  const needle = $('.compass-needle', el), card = $('.compass-card', el), body = $('.compass-body', el);

  let target = null, angle = 0, shown = 0, vel = 0, dial = 0, dialShown = 0, dialVel = 0, raf = 0, me = null;

  /** Le jour qui compte : aujourd'hui s'il est dans le voyage, sinon la page ouverte de l'agenda, sinon le premier jour. */
  function currentDay() {
    const t = trip(); if (!t.days.length) return null;
    const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return t.days.find((d) => d.date === iso) || t.days[typeof agendaAt === 'number' ? Math.min(agendaAt, t.days.length - 1) : 0] || t.days[0];
  }
  function nextPlace() {
    const d = currentDay(); if (!d) return null;
    const p = placesOfDay(d.id).find((x) => !x.done && isFinite(x.lat));
    return p ? { p, dayId: d.id } : null;
  }
  const bearing = (a, b) => {
    const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
    const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  };
  const rel = (a) => ((a % 360) + 540) % 360 - 180;   // -180…180
  function side(a) {
    const r = rel(a), abs = Math.abs(r);
    if (abs < 22) return 'droit devant';
    if (abs < 70) return r > 0 ? 'un peu sur la droite' : 'un peu sur la gauche';
    if (abs < 135) return r > 0 ? 'sur votre droite' : 'sur votre gauche';
    return 'derrière vous';
  }
  /* l'aiguille ne saute pas : elle tourne, dépasse un peu et se stabilise, comme une vraie aiguille aimantée.
     Le cadran tourne plus lourdement, comme la rose d'une boussole de marine. */
  function spin() {
    const d1 = rel(angle - shown), d2 = rel(dial - dialShown);
    vel = vel * 0.86 + d1 * 0.035; shown += vel;
    dialVel = dialVel * 0.8 + d2 * 0.05; dialShown += dialVel;
    needle.style.transform = `rotate(${shown.toFixed(2)}deg)`;
    card.setAttribute('transform', `rotate(${dialShown.toFixed(2)})`);
    raf = Math.abs(d1) > 0.15 || Math.abs(vel) > 0.05 || Math.abs(d2) > 0.15 || Math.abs(dialVel) > 0.05 ? requestAnimationFrame(spin) : 0;
  }
  const oriented = () => mvHeading.active && !!me;
  function update() {
    const n = window.mvNav?.active ? null : nextPlace();
    target = n?.p || null; el.dataset.day = n?.dayId || '';
    el.hidden = !target;
    if (!target) return;
    // d'où l'on part : ma position si le téléphone la donne, sinon le centre de la carte
    const c = me || (() => { const m = map.getCenter(); return { lat: m.lat, lon: m.lng }; })();
    const dist = haversine(c, target), b = dist < 25 ? null : bearing(c, target);
    const h = oriented() ? mvHeading.value : 0;
    dial = -h;
    if (b != null) angle = b - h;
    el.classList.toggle('oriented', oriented());
    $('.compass-label b', el).textContent = target.name;
    $('.compass-dist', el).textContent = dist < 25 ? (me ? 'vous y êtes' : 'au centre de la carte')
      : 'à ' + fmtDist(dist) + (oriented() ? ', ' + side(b - h) : me ? ' d\'ici' : ' du centre');
    $('.compass-hint', el).hidden = !(mvHeading.supported && !mvHeading.asked);
    body.setAttribute('aria-label', mvHeading.supported && !mvHeading.asked ? 'Orienter la boussole avec le téléphone' : 'Montrer ' + target.name + ' sur la carte');
    $('.compass-label', el).setAttribute('aria-label', 'Y aller : ' + target.name + ', ' + fmtDist(dist));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { shown = angle; dialShown = dial; needle.style.transform = `rotate(${angle}deg)`; card.setAttribute('transform', `rotate(${dial})`); return; }
    if (!raf) raf = requestAnimationFrame(spin);
  }
  body.addEventListener('click', async () => {
    if (!target) return;
    if (mvHeading.supported && !mvHeading.asked) {
      // 1er toucher : la boussole se règle sur le téléphone (l'iPhone demande la permission) et sur la position
      const ok = await mvHeading.enable();
      mvGeo.start(false);
      toast(ok ? 'La boussole suit votre téléphone : tenez-le à plat devant vous.' : 'Le téléphone refuse sa boussole : elle reste réglée sur la carte.', 3500);
      update(); return;
    }
    focusPlace(target);
  });
  $('.compass-label', el).addEventListener('click', () => { if (target) window.mvNav?.start(target, { dayId: el.dataset.day || null }); });
  map.on('move', update);
  document.addEventListener('mv:save', () => setTimeout(update, 0));
  document.addEventListener('mv:synced', () => setTimeout(update, 0));
  // la page de l'agenda change : la boussole suit le jour affiché
  document.addEventListener('scroll', (e) => { if (e.target.classList?.contains('agenda')) { clearTimeout(update.t); update.t = setTimeout(update, 200); } }, true);
  document.addEventListener('click', (e) => { if (e.target.closest('[data-agday], .tabs, .trip-list, [data-trip]')) setTimeout(update, 400); }, true);
  // le téléphone tourne : l'aiguille et le cadran suivent (au plus une fois par image)
  let hq = 0;
  mvHeading.sub(() => { if (!hq) hq = requestAnimationFrame(() => { hq = 0; if (!el.hidden) update(); }); });
  mvGeo.sub((p) => { me = p; update(); });
  // la position n'est suivie d'office que si elle est déjà autorisée : la boussole ne demande rien toute seule
  navigator.permissions?.query({ name: 'geolocation' }).then((p) => {
    if (p.state === 'granted' || mvHeading.asked) mvGeo.start(false); else p.onchange = () => { if (p.state === 'granted') mvGeo.start(false); };
  }).catch(() => {});
  setTimeout(update, 300);
  window.mvCompass = { update };
})();
