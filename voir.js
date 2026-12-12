'use strict';
/* Page de lecture seule d'un planning partagé : voir.html#CODE */
const FB = { apiKey: 'AIzaSyCTuGrvpq0haHW8YBFidI4kwggzJ_In6vI', projectId: 'magenta-voyage-20092' };
const $ = (s) => document.querySelector(s);
// couleurs de la charte (tokens.css), comme tok() dans app.js
const ROOT_STYLE = getComputedStyle(document.documentElement);
const tok = (name) => ROOT_STYLE.getPropertyValue('--' + name).trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmtDur(sec) {
  const m = Math.round(sec / 60); if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return h + ' h' + (r ? ' ' + String(r).padStart(2, '0') : '');
  return Math.floor(h / 24) + ' j ' + (h % 24) + ' h';
}
function fmtDist(m) { if (!m) return ''; return m < 1000 ? Math.round(m) + ' m' : (m < 10000 ? (m / 1000).toFixed(1).replace('.', ',') : Math.round(m / 1000)) + ' km'; }
function frHour(t) { const m = ((Math.round(t) % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return h + ' h' + (mm ? ' ' + String(mm).padStart(2, '0') : ''); }
const fmtDate = (iso) => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '';

function fail(msg) { $('#vTitle').textContent = 'Planning introuvable'; $('#vSub').textContent = msg; $('#vMap').hidden = true; }

async function load() {
  const code = location.hash.slice(1).trim();
  if (code.length < 24) return fail('Le lien semble incomplet. Demandez à la personne qui l\'a envoyé de le renvoyer.');
  let data;
  try {
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents/sync/${encodeURIComponent(code)}?key=${FB.apiKey}`);
    if (r.status === 404) return fail('Ce planning n\'est plus partagé.');
    if (!r.ok) throw new Error(r.status);
    data = JSON.parse((await r.json()).fields?.data?.stringValue || '{}');
  } catch (e) { return fail('Impossible de le charger pour l\'instant. Vérifiez la connexion et rechargez la page.'); }
  const s = data.share;
  if (!s) return fail('Ce planning n\'est plus partagé.');
  render(s);
}

function render(s) {
  document.title = s.name + ' · planning';
  $('#vTitle').textContent = s.name;
  const n = s.days.reduce((a, d) => a + d.places.length, 0) + (s.other?.length || 0);
  const dates = s.days.map((d) => d.date).filter(Boolean).sort();
  $('#vSub').textContent = [s.days.length + (s.days.length > 1 ? ' jours' : ' jour'), n + (n > 1 ? ' lieux' : ' lieu'),
    dates.length ? 'du ' + fmtDate(dates[0]) + ' au ' + fmtDate(dates[dates.length - 1]) : ''].filter(Boolean).join(', ') +
    '. Mis à jour le ' + new Date(s.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) + ' à ' + new Date(s.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '.';

  // notes au crayon (repas, trajets) entre le lieu « from » et le lieu « to », selon leur heure
  const notesIn = (d, from, to) => (d.notes || []).filter((n) => {
    const t = n.at ?? Infinity, lo = from < 0 ? -Infinity : d.places[from].at, hi = to >= d.places.length ? Infinity : d.places[to].at;
    return from < 0 && !d.places.length ? true : t >= lo && t < hi;
  }).map((n) => `<div class="slot slot-${esc(n.kind)}"><span class="slot-time">${n.at != null ? frHour(n.at) + (n.end != null ? ' – ' + frHour(n.end) : '') : ''}</span><span class="slot-text">${esc(n.text)}${n.note ? ` <i>(${esc(n.note)})</i>` : ''}</span></div>`).join('');
  $('#vDays').innerHTML = s.days.map((d, di) => `<article class="day" style="--day:${esc(d.color)}">
      <div class="day-head"><div class="title">${esc(d.title)}<small>${d.date ? esc(fmtDate(d.date)) + ', ' : ''}${d.places.length ? 'départ à ' + frHour(d.places[0].at) : 'rien de prévu'}</small></div></div>
      <div class="day-body">${notesIn(d, -1, 0)}${d.places.map((p, i) => (i ? notesIn(d, i - 1, i) + `<div class="leg"><span>${d.legs[i - 1].approx ? 'environ ' : ''}<b>${fmtDur(d.legs[i - 1].dur)}</b> ${esc(d.legs[i - 1].how)}${d.legs[i - 1].dist ? ', ' + fmtDist(d.legs[i - 1].dist) : ''}</span></div>` : '') +
        `<div class="place${p.done ? ' done' : ''}" data-d="${di}" data-i="${i}"><div class="dot" style="background:${esc(d.color)}">${i + 1}</div>
          <div class="info"><div class="name">${esc(p.name)}</div><div class="sub">${esc([p.city, p.dur ? 'visite ' + fmtDur(p.dur * 60) : ''].filter(Boolean).join(', '))}</div>
          ${p.note ? `<div class="voir-note can-copy">${esc(p.note)}</div>` : ''}</div>
          <span class="arr">${frHour(p.at)}</span></div>`).join('')}${d.places.length ? notesIn(d, d.places.length - 1, d.places.length) : ''}
        ${d.places.length ? `<div class="day-total">Fin de journée vers <b>${frHour(d.end)}</b>.</div>` : ''}</div>
    </article>`).join('') +
    (s.other?.length ? `<h3>Encore à placer</h3>` + s.other.map((p) => `<div class="place"><div class="dot none"></div><div class="info"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.city)}</div></div></div>`).join('') : '');
  $('#vPrint').hidden = false;
  $('#vPrint').onclick = () => print();

  const map = L.map('vMap', { zoomControl: true, scrollWheelZoom: false, tapHold: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', className: 'wc-tiles' }).addTo(map);
  map.attributionControl.setPrefix('');
  // même règle que l'app : les punaises rapetissent au dézoom
  const syncPinScale = () => { const k = Math.max(0.4, Math.min(1, 0.4 + (map.getZoom() - 4) * 0.075)); map.getContainer().style.setProperty('--pin-scale', k.toFixed(3)); map.getContainer().classList.toggle('pins-small', k < 0.62); };
  map.on('zoom zoomend', syncPinScale);
  const pts = [], markers = {};
  // même punaise que dans l'app (pinIcon, app.js), sans l'animation
  // lieux à la même adresse : punaises plantées de biais dans le même trou, en éventail (comme pinLean dans app.js)
  const spot = (p) => p.lat.toFixed(4) + ',' + p.lon.toFixed(4), total = {}, seen = {};
  for (const p of [...s.days.flatMap((d) => d.places), ...(s.other || [])]) total[spot(p)] = (total[spot(p)] || 0) + 1;
  const nudge = (p) => { const k = spot(p), n = total[k], i = seen[k] = (seen[k] ?? -1) + 1; return n > 1 ? 9.7 + (i - (n - 1) / 2) * (n > 2 ? 28 : 40) : 0; };
  const pin = (color, label, lean = 0) => L.divIcon({ className: '', iconSize: [40, 60], iconAnchor: [24, 56], popupAnchor: [-7, -48],
    html: `<div class="wc-pin${lean ? ' lean' : ''}"${lean ? ` style="rotate:${lean}deg"` : ''}><svg viewBox="0 0 40 60" width="40" height="60" aria-hidden="true">
      <g class="pin-shadow" filter="url(#pin-soft)"><path d="M24 56 L36 50" stroke="${tok('ink')}" stroke-opacity=".28" stroke-width="1.6" stroke-linecap="round"/>
        <ellipse cx="36" cy="49" rx="8.5" ry="4.6" transform="rotate(-18 36 49)" fill="${tok('ink')}" fill-opacity=".2"/></g>
      <g class="pin-body"><path d="M18.1 26 L24 56 L19.7 26Z" fill="${tok('pin-needle')}" stroke="${tok('pin-needle')}" stroke-width=".9" stroke-linejoin="round"/>
        <ellipse cx="18.6" cy="26.3" rx="4.6" ry="2" fill="${color}" stroke="${tok('ink')}" stroke-opacity=".25" stroke-width=".9"/>
        <circle cx="17" cy="15" r="12.5" fill="${color}" fill-opacity=".92" stroke="${color}" stroke-width="2" filter="url(#wc-edge)"/>
        <circle cx="17" cy="15" r="12.5" fill="url(#pin-shade)"/>
        <ellipse cx="11.6" cy="9.4" rx="4.2" ry="2.6" transform="rotate(-35 11.6 9.4)" fill="${tok('shine')}" fill-opacity=".75" filter="url(#pin-soft-sm)"/>
        <circle cx="17" cy="15" r="13.1" fill="none" stroke="${tok('ink')}" stroke-opacity=".28" stroke-width="1.1" filter="url(#wc-edge)"/></g>
    </svg><span class="num">${label}</span></div>` });
  s.days.forEach((d, di) => {
    const line = d.places.map((p) => [p.lat, p.lon]);
    // ficelle de la couleur du jour tendue de punaise en punaise (comme drawYarn/woolOf dans app.js)
    if (line.length > 1) {
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(String(d.color).slice(k, k + 2), 16)), mx = Math.max(r, g, b), dd = mx - Math.min(r, g, b);
      const hue = dd ? (60 * (mx === r ? (g - b) / dd + 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4)) % 360 : 0;
      const w = parseFloat(tok('yarn-weight')) || 2.6, o = { interactive: false, lineCap: 'round', lineJoin: 'round' };
      if (!map.getPane('yarn')) { map.createPane('yarnShadow').style.zIndex = 450; map.createPane('yarn').style.zIndex = 590; }
      L.polyline(line, { ...o, pane: 'yarnShadow', color: tok('ink'), weight: w + .6, opacity: .17 }).addTo(map);
      L.polyline(line, { ...o, pane: 'yarn', color: /^#[0-9a-f]{6}$/i.test(d.color) ? `hsl(${hue}, ${tok('yarn-day')})` : tok('yarn'), weight: w, opacity: .95 }).addTo(map);
      L.polyline(line, { ...o, pane: 'yarn', color: tok('shine'), weight: w * .45, opacity: .5, dashArray: '1.6 3.2' }).addTo(map);
    }
    d.places.forEach((p, i) => {
      pts.push([p.lat, p.lon]);
      markers[di + ':' + i] = L.marker([p.lat, p.lon], { icon: pin(d.color, i + 1, nudge(p)), title: p.name }).bindPopup(`<b>${esc(p.name)}</b><br><span class="muted">${esc(d.title)}, ${frHour(p.at)}</span>`).addTo(map);
    });
  });
  (s.other || []).forEach((p) => { pts.push([p.lat, p.lon]); L.marker([p.lat, p.lon], { icon: pin(tok('pin-unplaced') || tok('day-none'), '', nudge(p)), title: p.name }).bindPopup(`<b>${esc(p.name)}</b>`).addTo(map); });
  if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); else map.setView([30, 20], 2);
  syncPinScale();
  document.querySelectorAll('.place[data-d]').forEach((el) => el.addEventListener('click', () => {
    const m = markers[el.dataset.d + ':' + el.dataset.i]; if (!m) return;
    $('#vMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 14)); m.openPopup();
  }));
}
load();
window.addEventListener('hashchange', () => location.reload());
