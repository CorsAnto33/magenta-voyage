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

  $('#vDays').innerHTML = s.days.map((d, di) => `<article class="day" style="--day:${esc(d.color)}">
      <div class="day-head"><div class="title">${esc(d.title)}<small>${d.date ? esc(fmtDate(d.date)) + ', ' : ''}${d.places.length ? 'départ à ' + frHour(d.places[0].at) : 'rien de prévu'}</small></div></div>
      <div class="day-body">${d.places.map((p, i) => (i ? `<div class="leg"><span>${d.legs[i - 1].approx ? 'environ ' : ''}<b>${fmtDur(d.legs[i - 1].dur)}</b> ${esc(d.legs[i - 1].how)}${d.legs[i - 1].dist ? ', ' + fmtDist(d.legs[i - 1].dist) : ''}</span></div>` : '') +
        `<div class="place${p.done ? ' done' : ''}" data-d="${di}" data-i="${i}"><div class="dot" style="background:${esc(d.color)}">${i + 1}</div>
          <div class="info"><div class="name">${esc(p.name)}</div><div class="sub">${esc([p.city, p.dur ? 'visite ' + fmtDur(p.dur * 60) : ''].filter(Boolean).join(', '))}</div>
          ${p.note ? `<div class="voir-note">${esc(p.note)}</div>` : ''}</div>
          <span class="arr">${frHour(p.at)}</span></div>`).join('')}
        ${d.places.length ? `<div class="day-total">Fin de journée vers <b>${frHour(d.end)}</b>.</div>` : ''}</div>
    </article>`).join('') +
    (s.other?.length ? `<h3>Encore à placer</h3>` + s.other.map((p) => `<div class="place"><div class="dot none"></div><div class="info"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.city)}</div></div></div>`).join('') : '');
  $('#vPrint').hidden = false;
  $('#vPrint').onclick = () => print();

  const map = L.map('vMap', { zoomControl: true, scrollWheelZoom: false, tapHold: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', className: 'wc-tiles' }).addTo(map);
  map.attributionControl.setPrefix('');
  const pts = [], markers = {};
  const pin = (color, label) => L.divIcon({ className: '', iconSize: [30, 36], iconAnchor: [15, 34],
    html: `<div class="wc-pin" style="width:30px;height:36px"><svg viewBox="0 0 38 44" width="30" height="36"><path d="M19 42 C13 33 3 26 3 16.5 A16 16 0 1 1 35 16.5 C35 26 25 33 19 42Z" fill="${color}" fill-opacity=".9" stroke="${color}" stroke-width="2.5" filter="url(#wc-edge)"/></svg><span class="num" style="font-size:17px;top:4px">${label}</span></div>` });
  s.days.forEach((d, di) => {
    const line = d.places.map((p) => [p.lat, p.lon]);
    if (line.length > 1) L.polyline(line, { color: d.color, weight: 4, opacity: .8, dashArray: '2 9', lineCap: 'round' }).addTo(map);
    d.places.forEach((p, i) => {
      pts.push([p.lat, p.lon]);
      markers[di + ':' + i] = L.marker([p.lat, p.lon], { icon: pin(d.color, i + 1), title: p.name }).bindPopup(`<b>${esc(p.name)}</b><br><span class="muted">${esc(d.title)}, ${frHour(p.at)}</span>`).addTo(map);
    });
  });
  (s.other || []).forEach((p) => { pts.push([p.lat, p.lon]); L.marker([p.lat, p.lon], { icon: pin(tok('day-none'), ''), title: p.name }).bindPopup(`<b>${esc(p.name)}</b>`).addTo(map); });
  if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); else map.setView([30, 20], 2);
  document.querySelectorAll('.place[data-d]').forEach((el) => el.addEventListener('click', () => {
    const m = markers[el.dataset.d + ':' + el.dataset.i]; if (!m) return;
    $('#vMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 14)); m.openPopup();
  }));
}
load();
window.addEventListener('hashchange', () => location.reload());
