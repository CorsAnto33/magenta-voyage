'use strict';
/* Se déplacer avec l'app : « Y aller » guide jusqu'au prochain lieu, à la manière de Google Maps
   (l'app que Magenta utilise tous les jours) : point bleu qui suit le téléphone, carte qui tourne dans le sens
   de la marche, prochaine indication en haut, temps et heure d'arrivée en bas, « Recentrer » si on a bougé la carte.
   Services gratuits : marche par OSRM (routing.openstreetmap.de), transports en commun par Transitous.
   Limite d'un site installé : il ne peut pas guider écran éteint. L'écran reste donc allumé pendant le trajet,
   et « Google Maps » ouvre le même trajet dans l'app Google pour un long trajet (bloqué en Chine).
   Contient aussi le cap du téléphone (window.mvHeading) et la position suivie (window.mvGeo), utilisés par la boussole. */

/* ---------- le cap du téléphone : vers où pointe le haut de l'écran (0 = nord) ---------- */
window.mvHeading = (() => {
  let on = false, listening = false, value = null, sx = 0, sy = 0, sawAbs = false;
  const subs = new Set();
  const supported = typeof DeviceOrientationEvent !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  function push(h) {
    const scr = screen.orientation?.angle ?? window.orientation ?? 0;
    const r = ((h + scr + 360) % 360) * Math.PI / 180;
    // lissage : l'aiguille ne tremble pas, comme une vraie aiguille dans son bain d'huile
    if (value == null) { sx = Math.cos(r); sy = Math.sin(r); } else { sx = sx * 0.82 + Math.cos(r) * 0.18; sy = sy * 0.82 + Math.sin(r) * 0.18; }
    value = (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360;
    subs.forEach((f) => f(value));
  }
  const onAbs = (e) => { if (e.alpha == null) return; sawAbs = true; push(360 - e.alpha); };
  const onRel = (e) => {
    if (e.webkitCompassHeading != null) return push(e.webkitCompassHeading);   // iPhone
    if (e.absolute && e.alpha != null && !sawAbs) push(360 - e.alpha);
  };
  /** À appeler depuis un geste (toucher) : l'iPhone demande la permission. */
  async function enable() {
    if (on) return true;
    if (!supported) return false;
    let granted = true;
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { granted = await DeviceOrientationEvent.requestPermission() === 'granted'; } catch (e) { granted = false; }
    }
    if (!listening) { listening = true; window.addEventListener('deviceorientationabsolute', onAbs); window.addEventListener('deviceorientation', onRel); }
    // refusé, ou pas de boussole dans le téléphone : on attend quand même un instant qu'elle donne signe de vie
    if (!granted) { await new Promise((r) => setTimeout(r, 1000)); if (value == null) return false; }
    on = true;
    localStorage.setItem('mv.heading', '1');
    return true;
  }
  // Android ne demande rien : déjà activée une fois, elle se rallume toute seule
  if (supported && localStorage.getItem('mv.heading') && typeof DeviceOrientationEvent.requestPermission !== 'function') enable();
  return {
    enable, supported,
    get value() { return value; },
    get active() { return on && value != null; },
    get asked() { return on; },
    sub: (f) => subs.add(f), unsub: (f) => subs.delete(f),
  };
})();

/* ---------- la position suivie ---------- */
window.mvGeo = (() => {
  let id = null, last = null, precise = false;
  const subs = new Set();
  function start(high = false) {
    if (!navigator.geolocation) return false;
    if (id != null && (precise || !high)) return true;
    if (id != null) navigator.geolocation.clearWatch(id);
    precise = high;
    id = navigator.geolocation.watchPosition((p) => {
      const c = p.coords;
      last = { lat: c.latitude, lon: c.longitude, acc: c.accuracy || 30, course: c.heading, speed: c.speed, t: p.timestamp };
      subs.forEach((f) => f(last));
    }, (e) => subs.forEach((f) => f(null, e)), { enableHighAccuracy: high, maximumAge: high ? 1000 : 30000, timeout: 30000 });
    return true;
  }
  function relax() { if (id != null && precise) { navigator.geolocation.clearWatch(id); id = null; precise = false; start(false); } }
  return { start, relax, get last() { return last; }, sub: (f) => subs.add(f), unsub: (f) => subs.delete(f) };
})();

/* ================= le guidage ================= */
(() => {
  const FOOT = OSRM + 'routed-foot/route/v1/foot/';
  const FAR_M = 40000;          // au-delà : pas d'itinéraire à pied/en métro, juste la direction + Google Maps
  const VOICE_KEY = 'mv.nav.voice', NORTH_KEY = 'mv.nav.north', TIP_KEY = 'mv.nav.tip';
  const r2d = 180 / Math.PI, d2r = Math.PI / 180;

  /* ---------- petits outils ---------- */
  const bearing = (a, b) => {
    const y = Math.sin((b.lon - a.lon) * d2r) * Math.cos(b.lat * d2r);
    const x = Math.cos(a.lat * d2r) * Math.sin(b.lat * d2r) - Math.sin(a.lat * d2r) * Math.cos(b.lat * d2r) * Math.cos((b.lon - a.lon) * d2r);
    return (Math.atan2(y, x) * r2d + 360) % 360;
  };
  function decodePolyline(str, precision = 6) {
    const f = 10 ** precision, out = []; let i = 0, lat = 0, lon = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let res = 0, shift = 0, b;
        do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
        const v = res & 1 ? ~(res >> 1) : res >> 1;
        if (k) lon += v; else lat += v;
      }
      out.push([lat / f, lon / f]);
    }
    return out;
  }
  const clock = (d) => frHour(d.getHours() * 60 + d.getMinutes());
  const minutes = (sec) => sec < 60 ? 'moins d\'1 min' : fmtDur(sec);
  const sayDist = (m) => m < 1000 ? (m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50) + ' m' : fmtDist(m);
  const transitWord = (mode) => ({ SUBWAY: 'le métro', METRO: 'le métro', TRAM: 'le tram', BUS: 'le bus', COACH: 'le car', FERRY: 'le bateau',
    FUNICULAR: 'le funiculaire', AERIAL_LIFT: 'le téléphérique', AIRPLANE: 'l\'avion' })[mode] || 'le train';
  // le métro de Londres n'a pas ses couleurs dans les données (Transitous) : celles des plans du métro
  const TUBE = { Bakerloo: 'B36305', Central: 'E32017', Circle: 'FFD300', District: '00782A', 'Hammersmith & City': 'F3A9BB', Jubilee: 'A0A5A9',
    Metropolitan: '9B0056', Northern: '000000', Piccadilly: '003688', Victoria: '0098D4', 'Waterloo & City': '95CDBA' };
  const stopName = (n) => (n || '').replace(/ Underground Station$/, '');
  /** L'étiquette d'une ligne, à sa couleur, comme sur les plans : « Jubilee », « bus 14 ». */
  function lineTag(l, withMode) {
    const bg = l.color || tok('ink-soft'), h = /^#[0-9a-f]{6}$/i.test(bg) ? bg : '#000000';
    const lum = [1, 3, 5].reduce((s, i, k) => s + parseInt(h.substr(i, 2), 16) * [0.299, 0.587, 0.114][k], 0) / 255;
    const name = (withMode && /BUS|COACH/.test(l.mode) ? 'bus ' : '') + (l.line || transitWord(l.mode).replace(/^l(e |')/, ''));
    return `<span class="nav-tag" style="--line:${bg};--line-ink:${l.textColor || (lum > 0.6 ? tok('ink') : tok('shine'))}">${esc(name)}</span>`;
  }

  /* ---------- les flèches, dessinées au trait comme les pictos ---------- */
  function arrowSvg(kind, angle = 0) {
    const head = (x, y, a) => { const p = (t) => [x + 6 * Math.sin((a + t) * d2r), y - 6 * Math.cos((a + t) * d2r)].map((v) => v.toFixed(1)).join(' ');
      return `M${p(145)} L${x.toFixed(1)} ${y.toFixed(1)} L${p(-145)}`; };
    let d;
    if (kind === 'uturn') d = 'M15 21 V10 a4 4 0 0 0 -8 0 V15 ' + head(7, 15, 180);
    else if (kind === 'roundabout') d = 'M12 21 V16 M12 16 a4 4 0 1 1 3 -1.2 M15 14.8 L19 9 ' + head(19, 9, 35);
    else if (kind === 'arrive') d = 'M8 21 V4 M8 4.5 C11 3 13 6.5 17.5 5 V12.5 C13 14 11 10.5 8 12';
    else if (kind === 'board') d = 'M7 4.5 h10 a2 2 0 0 1 2 2 V15 a2 2 0 0 1 -2 2 H7 a2 2 0 0 1 -2 -2 V6.5 a2 2 0 0 1 2 -2 Z M5 11 h14 M8.5 14 h.01 M15.5 14 h.01 M8 17 l-2 3.5 M16 17 l2 3.5';
    else if (kind === 'alight') d = 'M9 4.5 h6 M12 4.5 V13 M8 9 L12 13 L16 9 M5 19.5 h14';
    else {
      // tourner : la tige monte du bas puis part dans la direction voulue (0 = tout droit, -90 = à gauche…)
      const ex = 12 + 8 * Math.sin(angle * d2r), ey = 11 - 8 * Math.cos(angle * d2r);
      d = angle === 0 ? 'M12 21 V3.5 ' + head(12, 3.5, 0) : `M12 21 V12 Q12 11 ${(12 + 2 * Math.sin(angle * d2r)).toFixed(1)} ${(11 - 2 * Math.cos(angle * d2r)).toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)} ` + head(ex, ey, angle);
    }
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  }
  const MOD_ANGLE = { 'sharp left': -135, left: -90, 'slight left': -40, straight: 0, 'slight right': 40, right: 90, 'sharp right': 135 };
  const MOD_TEXT = { 'sharp left': 'Tournez franchement à gauche', left: 'Tournez à gauche', 'slight left': 'Prenez légèrement à gauche', straight: 'Continuez tout droit',
    'slight right': 'Prenez légèrement à droite', right: 'Tournez à droite', 'sharp right': 'Tournez franchement à droite', uturn: 'Faites demi-tour' };
  const MOTIS_MOD = { HARD_LEFT: 'sharp left', LEFT: 'left', SLIGHTLY_LEFT: 'slight left', CONTINUE: 'straight', SLIGHTLY_RIGHT: 'slight right',
    RIGHT: 'right', HARD_RIGHT: 'sharp right', UTURN_LEFT: 'uturn', UTURN_RIGHT: 'uturn' };

  /** Une indication en français à partir d'une manœuvre OSRM (type + modifier). */
  function turnText(type, mod, street, exit) {
    const on = street ? ' sur ' + street : '';
    if (type === 'depart') return { text: street ? 'Suivez ' + street : 'Partez', arrow: 'turn', angle: 0 };
    if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn' || type === 'exit roundabout' || type === 'exit rotary')
      return { text: 'Au rond-point, prenez la ' + (exit ? exit + (exit === 1 ? 're' : 'e') + ' sortie' : 'sortie') + on, arrow: 'roundabout' };
    if (mod === 'uturn') return { text: 'Faites demi-tour' + on, arrow: 'uturn' };
    if (type === 'fork') return { text: 'À l\'embranchement, restez ' + (/left/.test(mod) ? 'à gauche' : 'à droite') + on, arrow: 'turn', angle: /left/.test(mod) ? -40 : 40 };
    if (type === 'end of road') return { text: 'Au bout de la rue, tournez ' + (/left/.test(mod) ? 'à gauche' : 'à droite') + on, arrow: 'turn', angle: /left/.test(mod) ? -90 : 90 };
    if ((type === 'new name' || type === 'continue' || type === 'notification') && (!mod || mod === 'straight')) return { text: 'Continuez' + on, arrow: 'turn', angle: 0 };
    return { text: (MOD_TEXT[mod] || 'Continuez') + on, arrow: 'turn', angle: MOD_ANGLE[mod] ?? 0 };
  }

  /* ---------- calcul des itinéraires ---------- */
  async function walkRoute(a, b) {
    const j = await fetchJSON(FOOT + coordStr([a, b]) + '?steps=true&overview=full&geometries=geojson&alternatives=false', 15000);
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.code || 'pas de route');
    const r = j.routes[0];
    const steps = (r.legs[0]?.steps || []).filter((s) => s.maneuver.type !== 'arrive').map((s) => ({
      at: [s.maneuver.location[1], s.maneuver.location[0]], ...turnText(s.maneuver.type, s.maneuver.modifier, s.name, s.maneuver.exit) }));
    return { kind: 'walk', legs: [{ kind: 'walk', pts: r.geometry.coordinates.map(([lo, la]) => [la, lo]), steps }], dur: r.duration, dist: r.distance, eta: null };
  }
  async function transitRoute(a, b) {
    const q = 'fromPlace=' + a.lat.toFixed(6) + ',' + a.lon.toFixed(6) + '&toPlace=' + b.lat.toFixed(6) + ',' + b.lon.toFixed(6) +
      '&numItineraries=3&maxPreTransitTime=1800&maxPostTransitTime=1800';
    const j = await fetchJSON(TRANSITOUS + 'v5/plan?' + q, 20000);
    const its = (j.itineraries || []).filter((it) => (it.legs || []).some((l) => l.mode && l.mode !== 'WALK'));
    if (!its.length) throw new Error('pas de transport');
    const best = its.reduce((x, y) => (new Date(y.endTime) < new Date(x.endTime) ? y : x));
    const legs = best.legs.map((l) => {
      const g = l.legGeometry;
      const pts = g?.points ? decodePolyline(g.points, g.precision ?? 6) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
      if (pts.length < 2) pts.push([l.to.lat, l.to.lon]);
      if (l.mode === 'WALK') {
        // « CONTINUE » = tout droit, souvent 20 fois de suite dans une gare : on ne garde que les vrais changements
        const steps = (l.steps || []).filter((s) => s.relativeDirection !== 'CONTINUE').map((s) => {
          const sp = s.polyline?.points ? decodePolyline(s.polyline.points, s.polyline.precision ?? 6)[0] : null;
          const mod = MOTIS_MOD[s.relativeDirection];
          const t = s.relativeDirection === 'DEPART' ? turnText('depart', null, s.streetName) : s.relativeDirection === 'STAIRS' ? { text: 'Prenez les escaliers', arrow: 'turn', angle: 0 }
            : s.relativeDirection === 'ELEVATOR' ? { text: 'Prenez l\'ascenseur', arrow: 'turn', angle: 0 }
            : /CIRCLE/.test(s.relativeDirection) ? turnText('roundabout', null, s.streetName) : turnText('turn', mod, s.streetName);
          return sp ? { at: sp, ...t } : null;
        }).filter(Boolean);
        const toName = l.to.name === 'END' ? b.name : stopName(l.to.name);
        if (!steps.length) steps.push({ at: pts[0], text: 'Marchez jusqu\'à ' + (toName || 'l\'arrêt'), arrow: 'turn', angle: 0 });
        return { kind: 'walk', pts, steps, toName, dur: l.duration };
      }
      // displayName peut être le numéro du train (« XR152300 » pour l'Elizabeth line) : le nom de la ligne passe avant
      const line = l.routeShortName || l.routeLongName || l.displayName || l.tripShortName || '';
      const color = l.routeColor || (/London Underground/.test(l.agencyName) && TUBE[line]);
      return { kind: 'transit', mode: l.mode, pts, line, head: stopName(l.headsign || l.tripTo?.name || ''),
        from: stopName(l.from.name), to: stopName(l.to.name), track: l.from.track, dep: new Date(l.startTime), arr: new Date(l.endTime),
        stops: (l.intermediateStops || []).map((s) => ({ lat: s.lat, lon: s.lon, name: stopName(s.name) })),
        color: color ? '#' + String(color).replace('#', '') : null, textColor: l.routeTextColor ? '#' + l.routeTextColor : null };
    });
    return { kind: 'transit', legs, dur: best.duration, dist: legs.reduce((s, l) => s + polyLen(l.pts), 0), eta: new Date(best.endTime) };
  }
  function straightRoute(a, b) {
    return { kind: 'line', legs: [{ kind: 'line', pts: [[a.lat, a.lon], [b.lat, b.lon]], steps: [] }], dur: null, dist: haversine(a, b), eta: null };
  }
  const polyLen = (pts) => pts.slice(1).reduce((s, p, i) => s + haversine({ lat: pts[i][0], lon: pts[i][1] }, { lat: p[0], lon: p[1] }), 0);

  /** Met l'itinéraire « à plat » : une seule ligne, des distances cumulées et la liste des indications. */
  function flatten(route, target) {
    const pts = [], cum = [], instr = [];
    let s = 0;
    const addPts = (list) => list.forEach((p, i) => {
      if (pts.length) { const q = pts[pts.length - 1]; if (i === 0 && q[0] === p[0] && q[1] === p[1]) return; s += haversine({ lat: q[0], lon: q[1] }, { lat: p[0], lon: p[1] }); }
      pts.push(p); cum.push(s);
    });
    route.legs.forEach((l) => {
      const start = pts.length;
      addPts(l.pts);
      l.s0 = cum[Math.max(0, start - 1)] ?? 0; l.s1 = s; l.i0 = Math.max(0, start - 1); l.i1 = pts.length - 1;
      if (l.kind === 'walk') l.steps.forEach((st) => instr.push({ ...st, s: snapAlong(pts, cum, st.at, l.i0, l.i1), leg: l }));
      if (l.kind === 'transit') {
        const n = l.stops.length + 1;
        const dir = l.head ? ' direction ' + l.head : '';
        instr.push({ kind: 'board', s: l.s0, leg: l, arrow: 'board', text: 'Prenez ' + transitWord(l.mode) + (l.line ? ' ' + l.line : '') + dir,
          html: 'Prenez ' + transitWord(l.mode) + ' ' + lineTag(l) + esc(dir),
          sub: (l.from ? 'à ' + l.from + (l.track ? ', quai ' + l.track : '') + ', ' : '') + 'départ à ' + clock(l.dep) + ' · ' + n + ' arrêt' + (n > 1 ? 's' : '') + (l.to ? ', descendre à ' + l.to : '') });
        l.stopS = l.stops.map((st) => snapAlong(pts, cum, [st.lat, st.lon], l.i0, l.i1));
        instr.push({ kind: 'alight', s: l.s1, leg: l, arrow: 'alight', text: 'Descendez à ' + (l.to || 'l\'arrêt'), sub: 'arrivée à ' + clock(l.arr) });
      }
    });
    instr.push({ kind: 'arrive', s, arrow: 'arrive', text: 'Vous arrivez à ' + target.name });
    instr.sort((a, b) => a.s - b.s);
    return { ...route, pts, cum, total: s, instr };
  }
  function snapAlong(pts, cum, at, i0 = 0, i1 = pts.length - 1) {
    let best = Infinity, bs = cum[i0];
    for (let i = i0; i < i1; i++) { const r = projSeg(at, pts[i], pts[i + 1]); if (r.d < best) { best = r.d; bs = cum[i] + r.t * (cum[i + 1] - cum[i]); } }
    return bs;
  }
  /** Projection d'un point sur un segment, en mètres sur un plan local (assez juste à l'échelle d'une ville). */
  function projSeg(p, a, b) {
    const k = Math.cos(p[0] * d2r) * 111320, ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * 110540, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * 110540;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    return { t, d: Math.hypot(ax + t * dx, ay + t * dy) };
  }

  /* ================= l'écran de guidage ================= */
  const ui = document.createElement('div');
  ui.className = 'nav-ui'; ui.hidden = true;
  ui.innerHTML = `
    <div class="nav-top" aria-live="polite">
      <div class="nav-step"><span class="nav-arrow"></span><div class="nav-say"><b class="nav-dist"></b><span class="nav-text"></span><small class="nav-sub"></small></div></div>
      <div class="nav-then" hidden></div>
    </div>
    <button type="button" class="nav-compass" title="Nord en haut" aria-label="Nord en haut"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="n" d="M12 2 L17 12 H7 Z"/><path d="M12 22 L7 12 H17 Z"/></svg></button>
    <button type="button" class="nav-recenter" hidden>${icon('locate')}<span>Recentrer</span></button>
    <div class="nav-foot">
      <button type="button" class="nav-sum" aria-expanded="false" aria-controls="navMore">
        <span class="nav-handle" aria-hidden="true"></span>
        <b class="nav-time"></b><span class="nav-info"></span><span class="nav-to"></span>
      </button>
      <p class="nav-legs" hidden></p>
      <div class="nav-row">
        <div class="nav-modes" role="group" aria-label="Comment y aller">
          <button type="button" data-navmode="walk">À pied</button><button type="button" data-navmode="transit">Transports</button>
        </div>
        <a class="text-link nav-gmaps-now" target="_blank" rel="noopener">Google Maps</a>
        <span class="grow"></span>
        <button type="button" class="icon-btn nav-voice" aria-pressed="false" title="Voix">${icon('voice')}</button>
        <button type="button" class="nav-stop">Arrêter</button>
      </div>
      <div class="nav-more" id="navMore" hidden>
        <ol class="nav-list"></ol>
        <label class="nav-opt"><input type="checkbox" class="nav-north"> Garder le nord en haut (la carte ne tourne plus)</label>
        <p class="nav-note">L'écran reste allumé pendant le trajet. Écran éteint ou app fermée, le guidage s'arrête :
          c'est la limite d'une app installée depuis un site. Pour un long trajet, Google Maps continue même téléphone en poche.</p>
        <a class="text-link nav-gmaps" target="_blank" rel="noopener">Ouvrir ce trajet dans Google Maps</a>
      </div>
    </div>
    <div class="nav-arrived" hidden>
      <div class="nav-arrived-card">
        <h2>Vous y êtes</h2><p class="nav-arrived-name"></p>
        <div class="nav-arrived-actions"></div>
      </div>
    </div>`;
  document.body.append(ui);
  const q = (s) => ui.querySelector(s);

  const navLayer = L.layerGroup();
  let me = null, meMarker = null, accCircle = null, route = null, target = null, dayId = null, modeWanted = 'auto', modeUsed = null;
  let follow = true, active = false, lastS = 0, offCount = 0, routing = false, lastRouteAt = 0, wake = null, spoken = new Set(), arrived = false;
  let rot = 0, rotShown = 0, rotRaf = 0, lastInstr = null;
  let manualRot = null, tilt = 0, big = false, zk = 1;   // tournée à deux doigts (null = suit le sens de la marche), inclinaison, carte agrandie pour l'inclinaison, loupe du double-toucher-glisser

  /* ---------- la carte : plus grande que l'écran pour pouvoir tourner, centrée sur le point bleu ---------- */
  const mapEl = map.getContainer();
  function layoutMap() {
    const vw = innerWidth, vh = (window.visualViewport?.height || innerHeight);
    const ux = vw / 2, uy = vh * (parseFloat(tok('nav-follow-y')) || 0.66);
    let R = Math.ceil(Math.hypot(Math.max(ux, vw - ux), Math.max(uy, vh - uy))) + 8;
    if (big) R = Math.max(R, Math.ceil(Math.hypot(ux, uy) * 2.2));   // inclinée, le loin rétrécit : il faut plus de carte pour remplir le haut
    Object.assign(mapEl.style, { left: ux - R + 'px', top: uy - R + 'px', width: 2 * R + 'px', height: 2 * R + 'px', right: 'auto', bottom: 'auto' });
    map.invalidateSize({ pan: false });
  }
  function unlayoutMap() {
    ['left', 'top', 'width', 'height', 'right', 'bottom', 'transform'].forEach((k) => (mapEl.style[k] = ''));
    map.invalidateSize({ pan: false });
  }
  const northUp = () => localStorage.getItem(NORTH_KEY) === '1';
  /** Le cap qui fait tourner la carte : la boussole du téléphone, ou la direction du déplacement en train/bus. */
  function currentHeading() {
    if (me?.speed > 2.5 && me.course != null && !isNaN(me.course)) return me.course;
    return mvHeading.active ? mvHeading.value : (me?.course != null && !isNaN(me.course) && me.speed > 0.8 ? me.course : null);
  }
  function applyRotation() {
    const h = currentHeading();
    rot = manualRot ?? (follow && !northUp() && h != null ? h : 0);
    if (!rotRaf) rotRaf = requestAnimationFrame(stepRot);
    // le cône du point bleu montre où l'on regarde
    const cone = meMarker?.getElement()?.querySelector('.nav-cone');
    if (cone) { cone.style.display = h == null ? 'none' : ''; cone.style.transform = `rotate(${(h ?? 0).toFixed(1)}deg)`; }
    const arr = q('.nav-arrow.live svg');
    if (arr && me && target) arr.style.transform = `rotate(${((bearing(me, target) - (h ?? 0)) + 360) % 360}deg)`;
  }
  function stepRot() {
    const diff = ((rot - rotShown + 540) % 360) - 180;
    rotShown = (rotShown + diff * 0.2 + 360) % 360;
    // une seule transformation (carte de la GPU) par image ; la variable ne touche que la carte, pas toute la page
    mapEl.style.transform = (tilt ? `perspective(1000px) rotateX(${tilt.toFixed(1)}deg) ` : '') + (rotShown > 0.05 && rotShown < 359.95 ? `rotate(${(-rotShown).toFixed(2)}deg)` : '') + (zk !== 1 ? ` scale(${zk.toFixed(3)})` : '');
    mapEl.style.setProperty('--map-rot', (-rotShown).toFixed(2) + 'deg');
    q('.nav-compass svg').style.transform = `rotate(${(-rotShown).toFixed(2)}deg)`;
    rotRaf = Math.abs(diff) > 0.1 ? requestAnimationFrame(stepRot) : 0;
  }
  function setFollow(on) {
    follow = on;
    // Recentrer : la carte retourne dans le sens de la marche ; glisser : elle garde son angle (comme Google Maps)
    manualRot = on ? null : manualRot ?? rotShown;
    q('.nav-recenter').hidden = on;
    if (on) {
      if (me) map.setView([me.lat, me.lon], Math.max(map.getZoom(), modeUsed === 'transit' && inTransit() ? 15 : 17), { animate: true });
    }
    applyRotation();
  }
  // carte tournée : un glissement du doigt à l'écran devient le même glissement sur la carte
  map.dragging._draggable?.on('predrag', function () {
    if (!active || !rotShown) return;
    const a = rotShown * d2r, d = this._newPos.subtract(this._startPos);
    this._newPos = this._startPos.add(L.point(d.x * Math.cos(a) - d.y * Math.sin(a), d.x * Math.sin(a) + d.y * Math.cos(a)));
  });
  // un doigt qui fait glisser la carte : elle bouge tout de suite et ne suit plus le point bleu (« Recentrer »)
  map.on('dragstart', () => { if (active && follow) setFollow(false); });
  q('.nav-recenter').addEventListener('click', () => setFollow(true));
  // la boussole : nord en haut et carte à plat ; touchée encore, la carte retourne dans le sens de la marche
  q('.nav-compass').addEventListener('click', () => { manualRot = manualRot === 0 && follow ? null : 0; setTilt(0); applyRotation(); });

  const frame = () => { if (!rotRaf) rotRaf = requestAnimationFrame(stepRot); };   // au plus un dessin par image, quel que soit le nombre d'événements
  function setTilt(v) {
    tilt = Math.max(0, Math.min(45, v));
    // agrandie une seule fois (pas à chaque passage par 0) : la carte ne recharge pas ses tuiles en plein geste
    if (tilt && !big) { big = true; layoutMap(); if (follow && me) map.setView([me.lat, me.lon], map.getZoom(), { animate: false }); }
    frame();
  }
  /* ---------- souris (PC) : Ctrl + glisser ou clic droit glissé = tourner (gauche-droite) et incliner (haut-bas), comme Google Maps ---------- */
  let ms = null;
  mapEl.addEventListener('mousedown', (e) => {
    if (!active || !(e.ctrlKey || e.button === 2)) return;
    e.stopPropagation(); e.preventDefault();   // pas de glissement Leaflet
    ms = { x: e.clientX, y: e.clientY, r: rotShown, t: tilt };
  }, true);
  addEventListener('mousemove', (e) => {
    if (!ms) return;
    manualRot = (ms.r - (e.clientX - ms.x) * 0.4 + 720) % 360; rot = manualRot;
    setTilt(ms.t - (e.clientY - ms.y) * 0.3);
  });
  addEventListener('mouseup', () => { ms = null; });
  mapEl.addEventListener('contextmenu', (e) => { if (active) e.preventDefault(); });

  /* ---------- deux doigts : tourner la carte, ou l'incliner en glissant vers le haut (gestes de Google Maps) ---------- */
  const two = (t) => ({ a: Math.atan2(t[1].clientY - t[0].clientY, t[1].clientX - t[0].clientX) * r2d,
    y: (t[0].clientY + t[1].clientY) / 2, d: Math.hypot(t[1].clientX - t[0].clientX, t[1].clientY - t[0].clientY) });
  let g2 = null;
  mapEl.addEventListener('touchstart', (e) => { g2 = active && e.touches.length === 2 ? { ...two(e.touches), r: rotShown, t: tilt, mode: null } : null; }, { passive: true });
  mapEl.addEventListener('touchmove', (e) => {
    if (!g2 || e.touches.length !== 2) return;
    const n = two(e.touches), da = ((n.a - g2.a + 540) % 360) - 180, dy = n.y - g2.y;
    g2.mode ||= Math.abs(da) > 12 ? 'rot' : Math.abs(dy) > 30 && Math.abs(n.d - g2.d) < 30 ? 'tilt' : null;
    if (g2.mode === 'rot') { manualRot = (g2.r - da + 360) % 360; rot = manualRot; frame(); }
    if (g2.mode === 'tilt') setTilt(g2.t - dy * 0.3);
    // Leaflet mesure l'écart des doigts sur la carte tournée/inclinée, qui change à chaque image : il croyait à un pincement
    // et zoomait tout seul (la carte « sautait »). Pendant qu'on tourne ou incline, il ne voit plus les doigts.
    if (g2.mode) e.stopPropagation();
  }, { passive: true, capture: true });
  mapEl.addEventListener('touchend', (e) => { if (e.touches.length < 2) g2 = null; }, { passive: true });

  /* ---------- un doigt : toucher deux fois et glisser pour zoomer (vers le bas = plus près) ---------- */
  let lastTap = null, dz = null;
  mapEl.addEventListener('pointerdown', (e) => {
    const near = lastTap && Date.now() - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40;
    dz = active && e.pointerType === 'touch' && e.isPrimary && near ? { y: e.clientY, z: map.getZoom(), moved: false } : null;
  }, true);
  mapEl.addEventListener('pointermove', (e) => {
    if (!dz || !e.isPrimary) return;
    if (Math.abs(e.clientY - dz.y) > 8) dz.moved = true;
    if (!dz.moved) return;
    e.stopPropagation();   // ni glissement de la carte, ni « Recentrer »
    // pendant le geste : une loupe (simple agrandissement) ; la carte ne se redessine qu'au lâcher
    zk = 2 ** (Math.max(3, Math.min(19, dz.z + (e.clientY - dz.y) / 120)) - dz.z); frame();
  }, true);
  mapEl.addEventListener('touchmove', (e) => { if (dz?.moved) e.stopPropagation(); }, true);   // Leaflet écoute aussi les touchmove
  const dzEnd = (e) => {
    if (dz?.moved) { const z = Math.round(dz.z + Math.log2(zk)); zk = 1; stepRot(); map.setZoom(z, { animate: false }); lastTap = null; }
    else if (e.isPrimary) lastTap = { t: Date.now(), x: e.clientX, y: e.clientY };
    dz = null;
  };
  mapEl.addEventListener('pointerup', dzEnd, true); mapEl.addEventListener('pointercancel', dzEnd, true);

  /* ---------- le point bleu ---------- */
  function drawMe() {
    if (!me) return;
    const ll = [me.lat, me.lon];
    if (!meMarker) {
      meMarker = L.marker(ll, { interactive: false, keyboard: false, zIndexOffset: 2000,
        icon: L.divIcon({ className: 'nav-me', iconSize: [64, 64], iconAnchor: [32, 32], html: '<span class="nav-cone"></span><span class="nav-dot"></span>' }) }).addTo(navLayer);
      accCircle = L.circle(ll, { radius: me.acc, interactive: false, stroke: false, fillColor: tok('gps'), fillOpacity: 0.12 }).addTo(navLayer);
    } else { meMarker.setLatLng(ll); accCircle.setLatLng(ll).setRadius(Math.min(me.acc, 200)); }
  }
  function drawRouteLine() {
    navLayer.eachLayer((l) => { if (l !== meMarker && l !== accCircle) navLayer.removeLayer(l); });
    if (!route) return;
    route.legs.forEach((l) => {
      if (l.kind === 'transit') {
        L.polyline(l.pts, { color: tok('ink'), weight: 10, opacity: 0.55, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(navLayer);
        L.polyline(l.pts, { color: l.color || tok('ink-soft'), weight: 6, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(navLayer);
        // les arrêts, comme sur un plan de métro : ronds blancs, plus gros là où l'on monte et descend
        const stop = (ll, big) => L.circleMarker(ll, { radius: big ? 7 : 3.5, weight: big ? 4 : 2, color: l.color || tok('ink-soft'), fillColor: tok('shine'), fillOpacity: 1, interactive: false }).addTo(navLayer);
        l.stops.forEach((st) => stop([st.lat, st.lon], false)); stop(l.pts[0], true); stop(l.pts[l.pts.length - 1], true);
      } else if (l.kind === 'line') {
        L.polyline(l.pts, { color: tok('gps'), weight: 3, dashArray: '2 9', opacity: 0.8, interactive: false }).addTo(navLayer);
      } else {
        // à pied : des points bleus, comme dans Google Maps
        L.polyline(l.pts, { color: tok('shine'), weight: 11, dashArray: '0.1 13', lineCap: 'round', interactive: false }).addTo(navLayer);
        L.polyline(l.pts, { color: tok('gps'), weight: 7, dashArray: '0.1 13', lineCap: 'round', interactive: false }).addTo(navLayer);
      }
    });
    meMarker?.bringToFront?.();
  }

  /* ---------- où en est-on sur le trajet ---------- */
  function progress() {
    if (!route || !me) return null;
    const p = [me.lat, me.lon]; let best = Infinity, bs = 0;
    for (let i = 0; i < route.pts.length - 1; i++) {
      const r = projSeg(p, route.pts[i], route.pts[i + 1]);
      const s = route.cum[i] + r.t * (route.cum[i + 1] - route.cum[i]);
      // on préfère avancer : un bout de rue déjà parcouru qui repasse à côté ne nous fait pas reculer
      const cost = r.d + (s < lastS - 40 ? 60 : 0);
      if (cost < best) { best = cost; bs = s; }
    }
    const off = best - (bs < lastS - 40 ? 60 : 0);
    return { s: bs, off };
  }
  const inTransit = () => route?.legs.some((l) => l.kind === 'transit' && lastS > l.s0 + 30 && lastS < l.s1 - 30);

  function render() {
    if (!active) return;
    const pr = progress();
    if (pr) {
      lastS = Math.max(lastS - 15, pr.s);
      const leg = route.legs.find((l) => lastS >= l.s0 && lastS <= l.s1);
      const tol = leg?.kind === 'transit' ? 250 : Math.max(35, Math.min(me.acc, 80));
      offCount = pr.off > tol ? offCount + 1 : 0;
      if (offCount >= 3 && route.kind !== 'line' && Date.now() - lastRouteAt > 15000) { offCount = 0; buildRoute(true); }
      // à vol d'oiseau : on retente un vrai itinéraire de temps en temps (le réseau revient) ou si l'on a bougé
      if (route.kind === 'line' && (Date.now() - lastRouteAt > 30000 || haversine(me, route.from) > 300)) buildRoute(true, true);
    }
    // arrivée
    if (me && target && !arrived && haversine(me, target) < Math.max(25, Math.min(me.acc, 50))) return showArrived();
    const top = q('.nav-top');
    if (!route) {
      q('.nav-arrow').innerHTML = ''; q('.nav-arrow').dataset.k = ''; q('.nav-dist').textContent = '';   // sinon la flèche ne revenait plus au 2e « Y aller »
      q('.nav-text').textContent = me ? 'Calcul de l\'itinéraire…' : 'Recherche de votre position…';
      q('.nav-sub').textContent = me ? '' : 'Autorisez la position si le téléphone la demande.';
      q('.nav-then').hidden = true;
      return;
    }
    let i = route.instr.findIndex((x) => x.s > lastS + 4 || (x.kind === 'alight' && lastS < x.s - 30));
    if (i < 0) i = route.instr.length - 1;
    const cur = route.instr[i], next = route.instr[i + 1];
    const dist = Math.max(0, cur.s - lastS);
    top.classList.toggle('in-transit', cur.kind === 'alight' && lastS > cur.leg.s0 + 30);
    top.classList.toggle('on-line', cur.kind === 'board' || cur.kind === 'alight');
    if (cur.leg?.kind === 'transit') top.style.setProperty('--line', cur.leg.color || tok('ink-soft'));
    // la grosse flèche
    const arrowKey = route.kind === 'line' ? 'line' : cur.arrow + ':' + (cur.angle ?? '');
    if (q('.nav-arrow').dataset.k !== arrowKey) {
      q('.nav-arrow').dataset.k = arrowKey;
      q('.nav-arrow').innerHTML = arrowSvg(route.kind === 'line' ? 'turn' : cur.arrow, cur.angle || 0);
      q('.nav-arrow').classList.toggle('live', route.kind === 'line');
    }
    if (route.kind === 'line') {
      q('.nav-dist').textContent = fmtDist(haversine(me, target));
      q('.nav-text').textContent = 'Direction ' + target.name;
      q('.nav-sub').textContent = route.far ? 'C\'est loin d\'ici : la flèche montre la direction, Google Maps donnera le trajet.' : 'Pas d\'itinéraire pour l\'instant (pas de réseau ?) : la flèche montre la direction.';
    } else if (cur.kind === 'alight' && lastS > cur.leg.s0 + 30) {
      const ahead = cur.leg.stops.filter((st, k) => cur.leg.stopS[k] > lastS + 20), left = ahead.length + 1;
      q('.nav-dist').textContent = left === 1 ? 'Prochain arrêt' : 'Encore ' + left + ' arrêts';
      q('.nav-text').textContent = cur.text;
      q('.nav-sub').textContent = (left > 1 ? 'prochain arrêt : ' + ahead[0].name + ' · ' : '') + cur.sub;
    } else {
      q('.nav-dist').textContent = cur.kind === 'board' && dist < 25 ? 'Ici' : sayDist(dist);
      q('.nav-text').innerHTML = cur.html || esc(cur.text);
      q('.nav-sub').textContent = cur.kind === 'board' ? cur.sub + (cur.leg.dep > Date.now() ? ' (dans ' + minutes((cur.leg.dep - Date.now()) / 1000) + ')' : '') : '';
    }
    const showThen = next && route.kind !== 'line' && next.s - cur.s < 120 && cur.kind !== 'alight';
    q('.nav-then').hidden = !showThen;
    if (showThen) q('.nav-then').innerHTML = `Ensuite ${arrowSvg(next.arrow, next.angle || 0)} <span>${esc(next.text)}</span>`;
    // en bas : le temps qu'il reste
    const remain = Math.max(0, route.total - lastS);
    let eta;
    if (route.eta) eta = route.eta > Date.now() ? route.eta : new Date(Date.now() + remain / 1.3 * 1000);  // en retard sur l'horaire : on estime
    else if (route.dur && route.dist) eta = new Date(Date.now() + remain * route.dur / route.dist * 1000);
    else eta = new Date(Date.now() + (route.kind === 'line' ? haversine(me, target) : remain) / 1.25 * 1000);
    const secs = Math.max(0, (eta - Date.now()) / 1000);
    q('.nav-time').textContent = route.far ? fmtDist(haversine(me, target)) : minutes(secs);
    q('.nav-info').textContent = route.far ? 'trop loin pour y aller à pied' : fmtDist(route.kind === 'line' ? haversine(me, target) : remain) + ' · arrivée à ' + clock(eta);
    // l'indication qui change : la voix la lit
    if (lastInstr !== cur) { lastInstr = cur; renderList(i); }
    speak(cur, dist);
  }

  function renderList(fromI) {
    q('.nav-list').innerHTML = route.instr.map((x, i) => `<li class="${i < fromI ? 'past' : i === fromI ? 'now' : ''}">${arrowSvg(x.arrow, x.angle || 0)}<span>${x.html || esc(x.text)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>${
      i > fromI && route.kind !== 'line' && x.kind !== 'alight' ? `<em>${sayDist(x.s - route.instr[i - 1].s)}</em>` : ''}</li>`).join('');
  }

  /* ---------- la voix (désactivée par défaut, on n'est pas toujours seule) ---------- */
  const voiceOn = () => localStorage.getItem(VOICE_KEY) === '1';
  function syncVoiceBtn() { const b = q('.nav-voice'); b.setAttribute('aria-pressed', voiceOn()); b.title = voiceOn() ? 'Couper la voix' : 'Lire les indications à voix haute'; b.classList.toggle('on', voiceOn()); }
  function say(text) {
    if (!voiceOn() || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; u.rate = 1;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  function speak(cur, dist) {
    const key = route.instr.indexOf(cur) + ':' + route.kind;
    if (cur.kind === 'alight') {
      const left = cur.leg.stopS.filter((s) => s > lastS + 20).length + 1;
      if (left === 1 && !spoken.has(key)) { spoken.add(key); say('Prochain arrêt : ' + cur.leg.to + '. Préparez-vous à descendre.'); }
      return;
    }
    const near = cur.kind === 'board' ? 60 : 35;
    if (dist <= near && !spoken.has(key)) { spoken.add(key); say(cur.text); }
    else if (dist > 150 && !spoken.has(key + 'far')) { spoken.add(key + 'far'); say('Dans ' + sayDist(dist).replace(' m', ' mètres') + ', ' + cur.text.charAt(0).toLowerCase() + cur.text.slice(1)); }
  }
  q('.nav-voice').addEventListener('click', () => {
    localStorage.setItem(VOICE_KEY, voiceOn() ? '0' : '1'); syncVoiceBtn();
    if (voiceOn()) say('La voix est activée.'); else window.speechSynthesis?.cancel();
  });

  /* ---------- calcul / recalcul ---------- */
  function pickMode() {
    if (modeWanted !== 'auto') return modeWanted;
    return haversine(me, target) < AUTO_WALK_M ? 'walk' : 'transit';
  }
  async function buildRoute(reroute = false, quiet = false) {
    if (!me || !target || routing) return;
    routing = true; lastRouteAt = Date.now();
    const from = { lat: me.lat, lon: me.lon }, far = haversine(from, target) > FAR_M;
    let r = null; modeUsed = far ? 'line' : pickMode();
    if (!far) {
      try { r = modeUsed === 'transit' ? await transitRoute(from, target) : await walkRoute(from, target); }
      catch (e) {
        // pas de métro trouvé : à pied si c'est raisonnable
        if (modeUsed === 'transit' && haversine(from, target) < 6000) { try { r = await walkRoute(from, target); modeUsed = 'walk'; if (!reroute) toast('Pas de transport trouvé : itinéraire à pied'); } catch (e2) { /* ligne droite */ } }
      }
    }
    if (!active) { routing = false; return; }
    if (!r) { r = straightRoute(from, target); r.far = far; modeUsed = far ? 'line' : modeUsed; }
    r.from = from;
    const wasLine = route?.kind === 'line';
    route = flatten(r, target); lastS = 0; lastInstr = null; if (!(wasLine && r.kind === 'line')) spoken = new Set();
    routing = false;
    ui.classList.toggle('nav-line', r.kind === 'line');
    if (reroute && !(quiet && r.kind === 'line')) toast('Nouvel itinéraire', 1500);
    // le trajet d'un coup d'œil, comme Google Maps : « 4 min à pied › Jubilee › 2 min › Elizabeth line › 10 min »
    q('.nav-legs').hidden = r.kind !== 'transit';
    q('.nav-legs').innerHTML = r.kind !== 'transit' ? '' : r.legs.filter((l) => l.kind === 'transit' || l.dur >= 60)
      .map((l) => l.kind === 'transit' ? lineTag(l, true) : `<span>${Math.round(l.dur / 60)} min à pied</span>`).join('<i>›</i>');
    syncModeBtns(); drawRouteLine(); updateGmaps(); render();
    if (!follow || reroute) return;
    map.setView([me.lat, me.lon], modeUsed === 'walk' ? 17 : 16, { animate: false });
  }
  function syncModeBtns() {
    ui.querySelectorAll('[data-navmode]').forEach((b) => { const on = b.dataset.navmode === (route?.kind === 'transit' ? 'transit' : modeUsed === 'walk' ? 'walk' : ''); b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  }
  ui.querySelectorAll('[data-navmode]').forEach((b) => b.addEventListener('click', () => {
    modeWanted = b.dataset.navmode; route = null; drawRouteLine(); render(); buildRoute();
  }));
  function updateGmaps() {
    const mode = route?.kind === 'transit' || (route?.kind !== 'walk' && haversine(me || target, target) > AUTO_WALK_M) ? 'transit' : 'walking';
    // en Chine Google est bloqué : Amap (高德), qui veut des coordonnées chinoises GCJ-02
    const cn = target.cc === 'CN';
    q('.nav-gmaps-now').textContent = cn ? 'Amap' : 'Google Maps';
    q('.nav-gmaps').textContent = cn ? 'Ouvrir ce trajet dans Amap' : 'Ouvrir ce trajet dans Google Maps';
    const [lat, lon] = cn ? gcj02(target.lat, target.lon) : [target.lat, target.lon];
    q('.nav-gmaps').href = q('.nav-gmaps-now').href = cn
      ? `https://uri.amap.com/navigation?to=${lon},${lat},${encodeURIComponent(target.name || '')}&mode=${mode === 'walking' ? 'walk' : 'bus'}&coordinate=gaode&callnative=1`
      : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=${mode}` + (me ? `&origin=${me.lat},${me.lon}` : '');
  }

  /* ---------- position reçue ---------- */
  function onPos(p, err) {
    if (!active) return;
    if (!p) {
      if (err?.code === 1) { toast('Sans la position, l\'app ne peut pas guider. Autorisez-la dans les réglages du téléphone.', 5000); stop(); }
      return;
    }
    const first = !me; me = p;
    drawMe();
    if (first) { buildRoute(); map.setView([me.lat, me.lon], 17, { animate: false }); }
    else if (follow) map.panTo([me.lat, me.lon], { animate: true, duration: 0.8, easeLinearity: 1 });
    applyRotation(); render();
  }
  const onHeading = () => { if (active) applyRotation(); };

  /* ---------- arrivée ---------- */
  function nextOfDay() {
    if (!dayId) return null;
    return placesOfDay(dayId).find((p) => p.id !== target.id && !p.done && isFinite(p.lat)) || null;
  }
  function showArrived() {
    arrived = true;
    say('Vous y êtes : ' + target.name + '.');
    const box = q('.nav-arrived'); box.hidden = false;
    q('.nav-arrived-name').textContent = target.name;
    const nx = nextOfDay();
    q('.nav-arrived-actions').innerHTML = (target.done ? '' : '<button type="button" class="btn light" data-a="visited">C\'est visité</button>') +
      (nx ? `<button type="button" class="btn" data-a="next">La suite : ${esc(nx.name)}</button>` : '') +
      '<button type="button" class="text-link" data-a="end">Terminer</button>';
    q('.nav-arrived-actions').onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'visited') {
        if (typeof setVisited === 'function') setVisited(target, true); else { target.done = true; target.visitedAt = localISO(); }
        save(); renderAll(); e.target.closest('button').remove(); toast('Coché dans le carnet');
        return;
      }
      if (a === 'next' && nx) return goTo(nx);
      stop();
    };
  }

  /* ---------- démarrer / arrêter ---------- */
  function goTo(p) {
    target = p; route = null; arrived = false; lastS = 0; spoken = new Set(); offCount = 0;
    q('.nav-arrived').hidden = true;
    q('.nav-to').textContent = 'vers ' + p.name;
    drawRouteLine(); updateGmaps(); render();
    if (me) buildRoute();
  }
  async function start(p, opts = {}) {
    if (!p || !isFinite(p.lat)) return;
    if (!navigator.geolocation) return toast('Ce téléphone ne donne pas sa position');
    dayId = opts.dayId ?? p.dayId ?? null; modeWanted = 'auto';
    // la boussole du téléphone (l'iPhone demande ici, pendant le toucher)
    mvHeading.enable().then(() => applyRotation());
    if (!active) {
      active = true; me = null; follow = true;
      document.body.classList.add('navigating'); ui.hidden = false;
      map.closePopup(); navLayer.addTo(map);
      map.touchZoom.disable(); map.options.touchZoom = 'center'; map.touchZoom.enable();
      map.scrollWheelZoom.disable(); map.options.scrollWheelZoom = 'center'; map.scrollWheelZoom.enable();
      map.options.doubleClickZoom = 'center';
      layoutMap(); setFollow(true);
      mvGeo.sub(onPos); mvHeading.sub(onHeading);
      mvGeo.start(true);
      if (mvGeo.last && Date.now() - mvGeo.last.t < 60000) setTimeout(() => onPos(mvGeo.last), 0);
      keepAwake(); syncVoiceBtn();
      q('.nav-north').checked = northUp();
      if (!localStorage.getItem(TIP_KEY)) { localStorage.setItem(TIP_KEY, '1'); setTimeout(() => toast('Gardez l\'app ouverte pendant le trajet : écran éteint, le guidage s\'arrête.', 5000), 1200); }
    }
    goTo(p);
  }
  function stop() {
    if (!active) return;
    active = false; route = null; target = null; me = null;
    mvGeo.unsub(onPos); mvHeading.unsub(onHeading); mvGeo.relax();
    navLayer.clearLayers(); navLayer.remove(); meMarker = null; accCircle = null;
    ui.hidden = true; q('.nav-arrived').hidden = true; q('.nav-more').hidden = true; q('.nav-sum').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('navigating');
    rot = 0; rotShown = 0; manualRot = null; tilt = 0; map.options.doubleClickZoom = true; cancelAnimationFrame(rotRaf); rotRaf = 0; mapEl.style.removeProperty('--map-rot'); big = false; zk = 1;
    map.dragging.enable();
    map.touchZoom.disable(); map.options.touchZoom = true; map.touchZoom.enable();
    map.scrollWheelZoom.disable(); map.options.scrollWheelZoom = true; map.scrollWheelZoom.enable();
    unlayoutMap();
    window.speechSynthesis?.cancel();
    wake?.release?.().catch(() => {}); wake = null;
    window.mvCompass?.update();
  }
  async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch (e) { wake = null; } }
  document.addEventListener('visibilitychange', () => { if (active && document.visibilityState === 'visible') keepAwake(); });
  window.addEventListener('resize', () => { if (active) { layoutMap(); if (follow && me) map.setView([me.lat, me.lon], map.getZoom(), { animate: false }); } });
  q('.nav-stop').addEventListener('click', stop);
  q('.nav-sum').addEventListener('click', () => {
    const open = q('.nav-more').hidden; q('.nav-more').hidden = !open; q('.nav-sum').setAttribute('aria-expanded', open);
  });
  q('.nav-north').addEventListener('change', (e) => { localStorage.setItem(NORTH_KEY, e.target.checked ? '1' : '0'); applyRotation(); });
  document.addEventListener('keydown', (e) => { if (active && e.key === 'Escape' && !document.querySelector('dialog[open]')) stop(); });

  /** Démarrer la journée : le premier lieu pas encore visité de ce jour. */
  function startDay(id) {
    const p = placesOfDay(id).find((x) => !x.done && isFinite(x.lat));
    if (!p) return toast(placesOfDay(id).length ? 'Tout est déjà visité ce jour-là' : 'Ce jour n\'a pas encore de lieux');
    start(p, { dayId: id });
  }
  /** GPS (WGS-84) → coordonnées chinoises GCJ-02 (sinon le lieu tombe ~300 m à côté dans Amap). Formule publique habituelle. */
  function gcj02(lat, lon) {
    const A = 6378245, EE = 0.00669342162296594323, x = lon - 105, y = lat - 35;
    let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x)) + (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3
      + (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3 + (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
    let dLon = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x)) + (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3
      + (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3 + (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
    const r = lat / 180 * Math.PI; let m = 1 - EE * Math.sin(r) ** 2; const sm = Math.sqrt(m);
    dLat = (dLat * 180) / ((A * (1 - EE)) / (m * sm) * Math.PI); dLon = (dLon * 180) / (A / sm * Math.cos(r) * Math.PI);
    return [lat + dLat, lon + dLon];
  }
  window.mvNav = { start, startDay, stop, _gcj02: gcj02, get active() { return active; }, _decode: decodePolyline, _turnText: turnText };
})();
