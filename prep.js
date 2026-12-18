'use strict';
/* Magenta Voyage : onglet « Préparer ».
   Budget (dépenses, devises, partage entre voyageurs), hébergements (hôtel de chaque nuit, trajet depuis l'hôtel)
   et liste « Avant de partir » avec des modèles par pays.
   Ce fichier vient après app.js et s'appuie sur ses fonctions (trip, save, openModal, legsFor…).
   Données ajoutées à chaque voyage, toutes synchronisées avec lui :
     trip.people    [{id, name}]
     trip.expenses  [{id, label, amount, cur, cat, dayId, placeId, paidBy, forIds, paid, note, photo, updatedAt}]
     trip.stays     [{id, name, address, lat, lon, from, to, amount, cur, paidBy, forIds, paid, ref, note, updatedAt}]
     trip.checklist [{id, group, text, done, updatedAt}]
     trip.repays    [{id, from, to, amount, cur, eur, date, updatedAt}]  remboursements entre voyageurs (hors budget)
   Les photos de billets restent sur l'appareil (IndexedDB) : trop lourdes pour la synchro. */

/* ================= devises ================= */
const CURRENCIES = {
  EUR: { unit: '€', one: '€', dec: 2, label: 'euros' },
  GBP: { unit: '£', one: '£', dec: 2, label: 'livres' },
  JPY: { unit: 'yens', one: 'yen', dec: 0, label: 'yens' },
  CNY: { unit: 'yuans', one: 'yuan', dec: 2, label: 'yuans' },
  USD: { unit: '$', one: '$', dec: 2, label: 'dollars' },
};
const CC_CUR = { GB: 'GBP', JP: 'JPY', CN: 'CNY', US: 'USD', HK: 'CNY' };
const RATES_KEY = 'mv.rates.v1';
// taux de secours si l'appli n'a encore jamais eu de réseau (1 euro = …)
const FALLBACK_RATES = { EUR: 1, GBP: 0.87, JPY: 175, CNY: 8.3, USD: 1.16 };
let rates = (() => { try { return JSON.parse(localStorage.getItem(RATES_KEY)); } catch (e) { return null; } })() ||
  { date: '', at: 0, rates: FALLBACK_RATES, approx: true };

function money(v, cur = 'EUR') {
  const c = CURRENCIES[cur] || { unit: cur, one: cur, dec: 2 };
  const round = Math.abs(v) >= 1000 || !c.dec || Math.abs(v - Math.round(v)) < 0.005;
  const s = (+v || 0).toLocaleString('fr-FR', { minimumFractionDigits: round ? 0 : 2, maximumFractionDigits: round ? 0 : 2 });
  return s + ' ' + (Math.abs(v) < 2 ? c.one : c.unit);
}
const toEUR = (v, cur) => (cur === 'EUR' || !rates.rates[cur] ? +v || 0 : (+v || 0) / rates.rates[cur]);
// une dépense en devise garde le taux du jour où elle a été notée (comme sur le relevé de la carte bancaire)
const expEUR = (e) => (e.cur !== 'EUR' && e.rate > 0 ? (+e.amount || 0) / e.rate : toEUR(e.amount, e.cur));
const fromEUR = (v, cur) => (cur === 'EUR' || !rates.rates[cur] ? v : v * rates.rates[cur]);
async function refreshRates(force = false) {
  if (!navigator.onLine) return false;
  if (!force && !rates.approx && Date.now() - rates.at < 12 * 3600000) return false;
  const codes = Object.keys(CURRENCIES).filter((c) => c !== 'EUR');
  const tries = [
    async () => {  // Frankfurter (taux de la Banque centrale européenne), gratuit, sans clé
      const j = await fetchJSON('https://api.frankfurter.dev/v1/latest?base=EUR&symbols=' + codes.join(','), 10000);
      return { date: j.date, rates: j.rates };
    },
    async () => {
      const j = await fetchJSON('https://api.frankfurter.dev/v2/rates?base=EUR&quotes=' + codes.join(','), 10000);
      const rows = Array.isArray(j) ? j : j.rates || [];
      return { date: rows[0]?.date, rates: Object.fromEntries(rows.map((r) => [r.quote, r.rate])) };
    },
    async () => {
      const j = await fetchJSON('https://open.er-api.com/v6/latest/EUR', 10000);
      return { date: (j.time_last_update_utc ? new Date(j.time_last_update_utc) : new Date()).toISOString().slice(0, 10), rates: j.rates };
    },
  ];
  for (const f of tries) {
    try {
      const r = await f();
      if (!codes.every((c) => r.rates?.[c] > 0)) throw new Error('incomplet');
      rates = { date: r.date || new Date().toISOString().slice(0, 10), at: Date.now(), rates: { EUR: 1, ...Object.fromEntries(codes.map((c) => [c, r.rates[c]])) } };
      localStorage.setItem(RATES_KEY, JSON.stringify(rates));
      return true;
    } catch (e) { /* source suivante */ }
  }
  return false;
}
/** Devise du pays du voyage (d'après les lieux), pour pré-remplir les montants. */
function tripCurrency(t = trip()) {
  const count = {};
  t.places.forEach((p) => { const c = CC_CUR[p.cc]; if (c) count[c] = (count[c] || 0) + 1; });
  (t.stays || []).forEach((s) => { if (s.cur && s.cur !== 'EUR') count[s.cur] = (count[s.cur] || 0) + 2; });
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : 'EUR';
}

/* ================= voyageurs ================= */
const people = (t = trip()) => (t.people && t.people.length ? t.people : [{ id: 'me', name: 'Moi' }]);
const personName = (id) => people().find((p) => p.id === id)?.name || 'Quelqu\'un';
// « Je dois 20 € à Magenta », « Magenta m'a remboursé 20 € » plutôt que « Moi doit… »
const tell = (from, to, amt, [I, toMe, other]) => { const f = esc(personName(from)), t = esc(personName(to));
  return f === 'Moi' ? `${I} ${amt} à <b>${t}</b>` : t === 'Moi' ? `<b>${f}</b> ${toMe} ${amt}` : `<b>${f}</b> ${other} ${amt} à <b>${t}</b>`; };
const group = () => people().length > 1;
const forOf = (x) => { const ids = people().map((p) => p.id); const f = (x.forIds || []).filter((id) => ids.includes(id)); return f.length ? f : ids; };
const payerOf = (x) => (people().some((p) => p.id === x.paidBy) ? x.paidBy : people()[0].id);

/* ================= hébergements ================= */
const nightsOf = (s) => (s.from && s.to ? Math.max(0, Math.round((new Date(s.to + 'T12:00:00') - new Date(s.from + 'T12:00:00')) / 86400000)) : 0);
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const stays = () => (trip().stays || []).slice().sort((a, b) => (a.from || '9').localeCompare(b.from || '9'));
/** Hôtel où l'on dort la nuit qui suit ce jour. */
const stayForNight = (date) => stays().find((s) => s.from && s.to && s.from <= date && date < s.to);
/** Hôtel où l'on a dormi la nuit d'avant (point de départ du matin). */
const stayMorning = (date) => stays().find((s) => s.from && s.to && s.from < date && date <= s.to);
// un seul logement (avec adresse) dans le voyage : on y dort chaque soir tant qu'il reste un jour après, même hors de ses dates
// (dates trop courtes, jour sans date) ; et on en repart chaque matin s'il y a eu un jour avant
const loneStay = (d, night) => { const l = (trip().stays || []).filter((s) => s.lat != null);
  return l.length === 1 && (!d.date || trip().days.some((x) => x.date && (night ? x.date > d.date : x.date < d.date))) ? l[0] : null; };
const nightOf = (d) => (d.date && stayForNight(d.date)) || loneStay(d, true);
const morningOf = (d) => (d.date && stayMorning(d.date)) || loneStay(d, false);
function fmtRange(s) {
  if (!s.from) return 'dates à préciser';
  const n = nightsOf(s);
  const a = new Date(s.from + 'T12:00:00'), b = s.to ? new Date(s.to + 'T12:00:00') : null;
  const same = b && a.getMonth() === b.getMonth();
  const f = (d, withMonth) => d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', ...(withMonth ? { month: 'short' } : {}) });
  return (n ? n + (n > 1 ? ' nuits' : ' nuit') + ', du ' : 'arrivée le ') + f(a, !same) + (b && n ? ' au ' + f(b, true) : '');
}

/* ================= coûts ================= */
const CATS = {
  transport: 'Transports',
  hotel: 'Logement',
  entree: 'Entrées et visites',
  repas: 'Repas',
  achats: 'Achats et souvenirs',
  autre: 'Autre',
};
const CAT_SHORT = { transport: 'Transport', hotel: 'Logement', entree: 'Entrée', repas: 'Repas', achats: 'Achats', autre: 'Autre' };
const expDay = (e) => { const p = e.placeId && placeById(e.placeId); return p ? p.dayId : e.dayId || null; };
/** Toutes les dépenses du voyage, hôtels compris, en euros. */
function costs() {
  const t = trip();
  const out = (t.expenses || []).map((e) => ({ src: e, kind: 'exp', cat: e.cat || 'autre', eur: expEUR(e), dayId: expDay(e), paid: !!e.paid }));
  for (const s of t.stays || []) out.push({ src: s, kind: 'stay', cat: 'hotel', eur: toEUR(s.amount, s.cur), dayId: null, paid: !!s.paid });
  return out;
}
/** Part de chaque voyageur dans une dépense (en euros). */
function shares(c) {
  const f = forOf(c.src); const each = c.eur / f.length;
  return Object.fromEntries(f.map((id) => [id, each]));
}
function dayMoney(d) {
  let exp = 0, hotel = 0;
  for (const c of costs()) if (c.kind === 'exp' && c.dayId === d.id) exp += c.eur;
  if (d.date) { const s = stayForNight(d.date); if (s && nightsOf(s)) hotel = toEUR(s.amount, s.cur) / nightsOf(s); }
  return { exp, hotel, total: exp + hotel };
}
/** Qui doit combien à qui, pour les dépenses déjà payées. */
function settle() {
  const bal = Object.fromEntries(people().map((p) => [p.id, 0]));
  for (const c of costs()) {
    if (!c.paid || !c.eur) continue;
    bal[payerOf(c.src)] += c.eur;
    for (const [id, v] of Object.entries(shares(c))) bal[id] -= v;
  }
  // un remboursement déjà fait règle une partie des comptes, sans changer le total du voyage
  for (const r of trip().repays || []) {
    if (!(r.from in bal) || !(r.to in bal) || !(r.eur > 0)) continue;
    bal[r.from] += r.eur; bal[r.to] -= r.eur;
  }
  const debt = Object.entries(bal).filter(([, v]) => v < -0.01).map(([id, v]) => ({ id, v: -v })).sort((a, b) => b.v - a.v);
  const cred = Object.entries(bal).filter(([, v]) => v > 0.01).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  const moves = [];
  for (const d of debt) {
    for (const c of cred) {
      if (d.v < 0.01) break;
      const x = Math.min(d.v, c.v); if (x < 0.01) continue;
      moves.push({ from: d.id, to: c.id, eur: x }); d.v -= x; c.v -= x;
    }
  }
  return { bal, moves };
}

/* ================= photos des billets (sur l'appareil seulement) ================= */
const photoDB = (() => {
  let dbp = null;
  const open = () => (dbp ||= openIdb('mv-receipts', 'img', (db) => db.createObjectStore('img')).catch((e) => { dbp = null; throw e; }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('img', mode); const q = fn(t.objectStore('img')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); };
  return { get: (k) => tx('readonly', (s) => s.get(k)), put: (k, v) => tx('readwrite', (s) => s.put(v, k)), del: (k) => tx('readwrite', (s) => s.delete(k)) };
})();
/* ================= icônes au trait propres à cet onglet ================= */
(() => {
  const defs = document.querySelector('svg defs'); if (!defs) return;
  defs.insertAdjacentHTML('beforeend', `
    <symbol id="i-bed" viewBox="0 0 24 24"><path d="M3 18.5V6 M3 14h18v4.5 M21 14v-2.5a3 3 0 0 0-3-3h-7.5V14 M6.8 11.2a1.6 1.6 0 1 0 0-.1"/></symbol>
    <symbol id="i-camera" viewBox="0 0 24 24"><path d="M3.5 8.5h3.5l1.6-2.5h6.8l1.6 2.5h3.5v10h-17z"/><circle cx="12" cy="13" r="3.4"/></symbol>
    <symbol id="i-people" viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5 M16 6.2a2.7 2.7 0 0 1 0 5.2 M17.5 14.4c1.6.6 2.7 2.1 3 4.6"/></symbol>`);
})();

/* ================= onglet ================= */
/* ================= métro et bus à Londres : prix estimé et plafond TfL ================= */
// Tarifs TfL de décembre 2026, en sans contact ou Oyster (une même carte toute la semaine).
// shortcut: prix en dur, à revoir à chaque hausse TfL (mars, novembre) ; métro = prix zones 1-2 ; jours fériés comptés comme jours de semaine
const TFL = { bus: 1.85, busDay: 5.55, busWeek: 26.10, tubePeak: 3.60, tubeOff: 3.10,
  caps: { '1-2': [8.90, 44.70], '1-3': [10.50, 52.50], '1-4': [12.80, 64.20], '1-6': [16.30, 81.60] } };
const tflZones = () => (TFL.caps[localStorage.getItem('mv.tflZones')] ? localStorage.getItem('mv.tflZones') : '1-2');
const tflPeak = (d = new Date()) => { const m = d.getHours() * 60 + d.getMinutes(), w = d.getDay();
  return w > 0 && w < 6 && ((m >= 390 && m < 570) || (m >= 960 && m < 1140)); };
const tflMonday = (iso) => addDays(iso, -((new Date(iso + 'T12:00:00').getDay() + 6) % 7));
const tflTrips = (from, to) => (trip().expenses || []).filter((e) => e.tfl && e.date >= from && e.date <= to);
/** Ce que TfL prend pour les trajets d'une même semaine : plafond bus seul, plafond du jour, plafond de la semaine. */
function tflCharged(list) {
  const [capDay, capWeek] = TFL.caps[tflZones()]; const days = {};
  list.forEach((e) => { const d = (days[e.date] ||= { bus: 0, tube: 0 }); d[e.tfl] += +e.fare || 0; });
  let bus = 0, rest = 0;
  Object.values(days).forEach((d) => { const b = Math.min(d.bus, TFL.busDay); bus += b; rest += Math.min(b + d.tube, capDay) - b; });
  return Math.min(Math.min(bus, TFL.busWeek) + rest, capWeek);
}
function addTflTrip(kind) {
  const t = trip(); const now = new Date(); const today = localISO(now);
  const lastBus = tflTrips(today, today).filter((e) => e.tfl === 'bus' && e.fare > 0).pop();
  // Hopper : un 2e bus dans l'heure qui suit le bus payé est gratuit
  const fare = kind === 'tube' ? (tflPeak(now) ? TFL.tubePeak : TFL.tubeOff) : lastBus && now - lastBus.at < 3600000 ? 0 : TFL.bus;
  const week = tflTrips(tflMonday(today), today); const before = week.reduce((s, e) => s + (+e.amount || 0), 0);
  const e = { id: uid(), tfl: kind, fare, at: +now, date: today, label: (kind === 'tube' ? 'Métro ' : 'Bus ') + hhmm(now.getHours() * 60 + now.getMinutes()),
    amount: Math.max(0, Math.round((tflCharged(week.concat({ tfl: kind, fare, date: today })) - before) * 100) / 100), cur: 'GBP',
    cat: 'transport', dayId: t.days.find((d) => d.date === today)?.id || null, placeId: null,
    paidBy: people()[0].id, forIds: [people()[0].id], paid: true, note: '', updatedAt: Date.now() };
  if (!rates.approx && rates.rates.GBP) { e.rate = rates.rates.GBP; e.rateDate = rates.date; }
  (t.expenses ||= []).push(e); save(); renderAll();
  toast(e.amount ? money(e.amount, 'GBP') + ' noté' : fare ? 'Plafond atteint : ce trajet est gratuit' : 'Bus gratuit : moins d\'une heure après le premier', 4000, () => {
    trip().expenses = trip().expenses.filter((x) => x.id !== e.id); save(); renderAll(); });
}
function tflCard() {
  const today = localISO(); const [capDay, capWeek] = TFL.caps[tflZones()];
  const day = tflTrips(today, today), week = tflTrips(tflMonday(today), today);
  const sum = (l) => l.reduce((s, e) => s + (+e.amount || 0), 0);
  const paidDay = sum(day), paidWeek = sum(week), left = Math.max(0, Math.min(capDay - paidDay, capWeek - paidWeek));
  return `<div class="tfl-card">
    <div class="tfl-head"><span class="tfl-title">Métro et bus</span>${chipRow('tflZones', Object.keys(TFL.caps).map((z) => [z, 'zones ' + z]), tflZones())}</div>
    <p>${day.length ? `Aujourd'hui : ${day.length} trajet${day.length > 1 ? 's' : ''}, ${money(paidDay, 'GBP')} payé${paidDay >= 2 ? 's' : ''}. ` : 'Aujourd\'hui : aucun trajet noté. '}${
      left < 0.01 ? '<b>Plafond atteint\u00a0: les autres trajets du jour sont gratuits.</b>' : `Encore <b>${money(left, 'GBP')}</b> et le reste de la journée est gratuit.`}</p>
    <div class="cat-bar" role="img" aria-label="Payé ${money(paidDay, 'GBP')} sur ${money(capDay, 'GBP')} maximum"><i class="c-transport" style="width:${Math.min(100, Math.max(2, paidDay / capDay * 100))}%"></i></div>
    <p class="muted">Cette semaine, depuis lundi : ${money(paidWeek, 'GBP')} sur ${money(capWeek, 'GBP')} maximum.</p>
    <div class="tfl-btns"><button class="add-link" data-tfl="tube">+ un métro <small>${money(tflPeak() ? TFL.tubePeak : TFL.tubeOff, 'GBP')}</small></button>
      <button class="add-link" data-tfl="bus">+ un bus <small>${money(TFL.bus, 'GBP')}</small></button></div>
    <details class="tfl-how"><summary>Comment marche le plafond ?</summary>
      <p>À Londres, on paie chaque trajet en posant sa carte bancaire (ou son téléphone) sur le lecteur. Mais il y a un maximum par jour : en zones ${tflZones()}, on ne paie jamais plus de ${money(capDay, 'GBP')} dans la journée, quel que soit le nombre de trajets. Une fois ce montant atteint, le reste de la journée est gratuit.</p>
      <p>Pareil sur la semaine, du lundi au dimanche : jamais plus de ${money(capWeek, 'GBP')}. Avec le bus seul, c'est ${money(TFL.busDay, 'GBP')} maximum par jour, et un 2e bus dans l'heure est gratuit.</p>
      <p>Il faut toujours payer avec la même carte ou le même téléphone : chacun a son propre plafond. Les trains express vers Heathrow ou Gatwick ne comptent pas.</p>
      <p>Le métro coûte un peu plus cher en semaine, de 6\u00a0h\u00a030 à 9\u00a0h\u00a030 et de 16\u00a0h à 19\u00a0h. Les prix notés ici sont estimés : on corrige un trajet en le touchant dans le ticket du jour.</p></details>
  </div>`;
}
function bindTfl(el) {
  const c = $('.tfl-card', el); if (!c) return;
  bindChips(c);
  $('[name=tflZones]', c).addEventListener('change', (ev) => { localStorage.setItem('mv.tflZones', ev.target.value); renderPrep(); });
  $$('[data-tfl]', c).forEach((b) => b.addEventListener('click', () => addTflTrip(b.dataset.tfl)));
}

let prepView = localStorage.getItem('mv.prepView') || 'budget';
if (!['budget', 'stays', 'tickets', 'check'].includes(prepView)) prepView = 'budget';  // valeur abîmée ou d'une ancienne version : on n'affiche pas une page blanche
function renderPrep() {
  const el = $('#tab-prep'); if (!el) return;
  const views = { budget: 'Budget', stays: 'Hôtels', tickets: 'Billets', check: 'Avant de partir' };
  el.innerHTML = `<nav class="prep-nav">${Object.entries(views).map(([k, v]) =>
    `<button class="mode ${prepView === k ? 'active' : ''}" data-pv="${k}" aria-pressed="${prepView === k}">${v}</button>`).join('')}</nav>
    <div id="prepBody"></div>`;
  $$('[data-pv]', el).forEach((b) => b.addEventListener('click', () => { prepView = b.dataset.pv; localStorage.setItem('mv.prepView', prepView); renderPrep(); }));
  ({ budget: renderBudget, stays: renderStays, tickets: (b) => window.mvPochette?.render(b), check: renderChecklist })[prepView]($('#prepBody', el));
}
function showPrep(view) { prepView = view; localStorage.setItem('mv.prepView', view); showTab('prep'); }

/* ---------- budget ---------- */
function renderBudget(el) {
  const t = trip(); const cs = costs(); const local = tripCurrency();
  const total = cs.reduce((s, c) => s + c.eur, 0), paid = cs.filter((c) => c.paid).reduce((s, c) => s + c.eur, 0);
  const both = (eur) => money(eur, 'EUR') + (local !== 'EUR' ? ` <span class="muted">(${money(fromEUR(eur, local), local)})</span>` : '');
  const ppl = people();
  let html = `<div class="prep-people">${icon('people')}<span class="grow">${ppl.length > 1 ? esc(ppl.map((p) => p.name).join(', ')) : 'Budget pour une personne'}</span>
      <button class="text-link" id="peopleBtn">${ppl.length > 1 ? 'Modifier les voyageurs' : 'Voyager à plusieurs'}</button></div>`;
  if (local === 'GBP') html += tflCard();
  if (!cs.length) {
    html += `<div class="empty-state"><span class="hand">Combien ça coûte ?</span>
      Notez chaque billet de train, chaque entrée, chaque repas : le total du voyage et de chaque jour se fait tout seul, en euros et en ${esc(CURRENCIES[local]?.label || 'monnaie locale')}.</div>
      <button class="add-link" id="addExp">+ noter une dépense</button>`;
  } else {
    // les catégories en lavis : une bande par catégorie, proportionnelle à son poids
    const byCat = {}; cs.forEach((c) => (byCat[c.cat] = (byCat[c.cat] || 0) + c.eur));
    const cats = Object.entries(byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    html += `<div class="budget-total"><div class="big">${money(total, 'EUR')}</div>
        <div>${local !== 'EUR' ? 'soit ' + money(fromEUR(total, local), local) + ' pour tout le voyage' : 'pour tout le voyage'}${ppl.length > 1 ? ', ' + money(total / ppl.length, 'EUR') + ' par personne en moyenne' : ''}</div>
        <div class="muted">${paid >= total - 0.01 ? 'Tout est déjà payé.' : `Déjà payé : ${money(paid, 'EUR')}. Reste à payer : <b>${money(total - paid, 'EUR')}</b>.`}</div>
        <div class="cat-bars">${cats.map(([k, v]) => `<div class="cat-row"><span class="cat-name">${esc(CATS[k])}</span><span class="cat-bar"><i class="c-${k}" style="width:${Math.max(4, (v / cats[0][1]) * 100)}%"></i></span><span class="cat-val">${money(v, 'EUR')}</span></div>`).join('')}</div>
      </div>
      <button class="add-link" id="addExp">+ noter une dépense</button>`;
    if (ppl.length > 1) {
      const per = Object.fromEntries(ppl.map((p) => [p.id, 0]));
      cs.forEach((c) => { for (const [id, v] of Object.entries(shares(c))) per[id] += v; });
      const { moves } = settle();
      const repays = (t.repays || []).filter((r) => ppl.some((p) => p.id === r.from) && ppl.some((p) => p.id === r.to))
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      html += `<h3>Par personne</h3>${ppl.map((p) => `<div class="per-row"><span class="grow">${esc(p.name)}</span><b>${both(per[p.id])}</b></div>`).join('')}
        <h3>Qui doit quoi</h3>${moves.length
          ? moves.map((m) => `<div class="per-row"><span class="grow">${tell(m.from, m.to, `<b>${money(m.eur, 'EUR')}</b>`, ['Je dois', 'me doit', 'doit'])}</span>
              <button class="text-link repay-btn" data-repay="${m.from}|${m.to}|${m.eur.toFixed(2)}">C'est remboursé</button></div>`).join('')
          : `<p class="muted">${repays.length ? 'Tout le monde est quitte.' : 'Personne ne doit rien à personne pour l\'instant. Seules les dépenses marquées « déjà payé » comptent ici.'}</p>`}
        ${repays.length ? `<div class="repaid">${repays.map((r) => `<button class="repaid-row" data-repaid="${r.id}">
            <span class="pen-box" aria-hidden="true">${penTick()}</span>
            <span class="grow">${tell(r.from, r.to, money(r.amount, r.cur), ['J\'ai remboursé', 'm\'a remboursé', 'a remboursé'])}</span>
            <small>${r.date ? esc(fmtDate(r.date)) : ''}</small></button>`).join('')}</div>` : ''}`;
    }
    // jour par jour
    html += '<h3>Jour par jour</h3>';
    const rows = t.days.map((d) => ({ d, m: dayMoney(d) }));
    const items = (dayId) => (t.expenses || []).filter((e) => expDay(e) === dayId);
    // chaque jour : un ticket de caisse, les lignes imprimées une à une ; plusieurs dépenses = plusieurs tickets agrafés
    const line = (attrs, label, sub, amt, amtSub = '') => `<button class="exp-row rc-line" ${attrs}>
        <span class="grow"><span class="exp-label">${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
        <span class="exp-amt">${amt}${amtSub ? `<small>${amtSub}</small>` : ''}</span></button>`;
    const expRow = (e) => {
      const p = e.placeId && placeById(e.placeId);
      // « payé par moi, perso » plutôt que « Moi a payé pour Moi »
      const low = (id) => personName(id).replace(/^Moi$/, 'moi'), f = forOf(e), by = payerOf(e);
      const who = group() ? (e.paid ? 'payé par ' : 'à payer par ') + low(by) + (f.length === 1 && f[0] === by ? ', perso' : f.length < people().length ? ' pour ' + f.map(low).join(', ') : '') : '';
      return line(`data-exp="${e.id}"`, e.label || CATS[e.cat] || 'Dépense',
        [CAT_SHORT[e.cat] || '', e.tfl && !+e.amount ? (e.fare ? 'gratuit, plafond atteint' : 'gratuit, bus dans l\'heure') : '', p && p.name !== e.label ? p.name : '', who || (e.paid ? 'payé' : 'prévu'), e.photo ? 'photo' : ''].filter(Boolean).join(' · '),
        money(e.amount, e.cur), e.cur !== 'EUR' ? money(expEUR(e), 'EUR') : '');
    };
    const receipt = (title, date, lines, total, n, color) => `<div class="receipts ${n > 1 ? 'stapled' : ''}" style="--day:${color}">
        ${n > 1 ? '<span class="staple" aria-hidden="true"></span>' : ''}${n > 2 ? '<span class="rc-under rc-under-2" aria-hidden="true"></span>' : ''}${n > 1 ? '<span class="rc-under" aria-hidden="true"></span>' : ''}
        <div class="budget-day receipt-slip">
          <div class="bd-head rc-head"><span class="rc-title">${esc(title)}</span>${date ? `<small>${esc(date)}</small>` : ''}</div>
          <div class="rc-lines">${lines}</div>
          <div class="rc-total"><span>Total</span><b>${money(total, 'EUR')}</b></div>
          <div class="rc-foot" aria-hidden="true"><span>${n} article${n > 1 ? 's' : ''}</span><span class="rc-bars"></span></div>
        </div></div>`;
    // payé d'avance (billet d'avion aller-retour…) : son propre ticket, en tête
    const before = items('avant');
    if (before.length) html += receipt('Avant le voyage', '', before.map(expRow).join(''), before.reduce((a, e) => a + expEUR(e), 0), before.length, 'var(--ink-faint)');
    html += rows.map(({ d, m }) => {
      const list = items(d.id); const s = d.date && stayForNight(d.date);
      if (!list.length && !m.hotel) return '';
      const lines = list.map(expRow).join('') + (m.hotel ? line(`data-stay="${s.id}"`, 'Nuit à ' + s.name, 'une nuit sur ' + nightsOf(s), money(m.hotel, 'EUR')) : '');
      return receipt(dayTitle(d), d.date ? fmtDate(d.date) : '', lines, m.total, list.length + (m.hotel ? 1 : 0), dayColor(d.id));
    }).join('');
    const loose = items(null).concat((t.expenses || []).filter((e) => { const d = expDay(e); return d && d !== 'avant' && !dayById(d); }));
    // nuits d'hôtel qui ne tombent sur aucun jour du planning (veille du premier jour, jour sans date…)
    const restStays = (t.stays || []).map((s) => {
      const n = nightsOf(s); const shown = t.days.filter((d) => d.date && stayForNight(d.date) === s).length;
      const rest = n ? n - shown : 0;
      return { s, rest, eur: n ? toEUR(s.amount, s.cur) * rest / n : toEUR(s.amount, s.cur) };
    }).filter((x) => x.rest > 0 || !nightsOf(x.s));
    if (loose.length || restStays.length) {
      const lines = loose.map(expRow).join('') +
        restStays.map(({ s, rest, eur }) => line(`data-stay="${s.id}"`, (rest ? (rest > 1 ? rest + ' nuits' : 'Nuit') + ' à ' : '') + s.name, fmtRange(s), money(eur, 'EUR'))).join('');
      const receiptsLoose = receipt('Hors planning', '', lines, loose.reduce((a, e) => a + expEUR(e), 0) + restStays.reduce((a, x) => a + x.eur, 0), loose.length + restStays.length, 'var(--ink-faint)');
      html += receiptsLoose;
    }
  }
  // convertisseur
  const conv = JSON.parse(localStorage.getItem('mv.conv') || 'null') || { v: 1000, cur: local !== 'EUR' ? local : 'GBP' };
  html += `<h3>Convertir</h3>
    <div class="conv"><input type="number" inputmode="decimal" id="convV" value="${esc(conv.v)}" min="0" step="any" aria-label="Montant">
      <select id="convC" aria-label="Devise">${Object.entries(CURRENCIES).map(([k, c]) => `<option value="${k}" ${k === conv.cur ? 'selected' : ''}>${c.label}</option>`).join('')}</select></div>
    <div class="conv-out" id="convOut"></div>
    <p class="muted note">${rates.approx ? 'Taux approximatifs : ils seront mis à jour dès que le téléphone aura du réseau.' : 'Taux de change du ' + esc(fmtDate(rates.date)) + ' (Banque centrale européenne). '}<button class="text-link" id="ratesBtn">Mettre à jour</button></p>`;
  el.innerHTML = html;
  bindTfl(el);
  $('#peopleBtn', el).addEventListener('click', editPeople);
  $('#addExp', el)?.addEventListener('click', () => editExpense());
  $$('[data-repay]', el).forEach((b) => b.addEventListener('click', () => { const [from, to, eur] = b.dataset.repay.split('|'); editRepay(null, { from, to, eur: +eur }); }));
  $$('[data-repaid]', el).forEach((b) => b.addEventListener('click', () => editRepay((trip().repays || []).find((r) => r.id === b.dataset.repaid))));
  $$('[data-exp]', el).forEach((b) => b.addEventListener('click', () => editExpense((trip().expenses || []).find((e) => e.id === b.dataset.exp))));
  // glisser une dépense vers la droite = la rayer (dans le sens du trait de stylo) ; un toucher la modifie
  $$('[data-exp]', el).forEach((b) => { const e = (trip().expenses || []).find((x) => x.id === b.dataset.exp); if (e) swipeRow(b, { hint: () => 'Rayer', right: () => delExpense(e) }); });
  $$('[data-stay]', el).forEach((b) => b.addEventListener('click', () => editStay((trip().stays || []).find((s) => s.id === b.dataset.stay))));
  const doConv = () => {
    const v = parseFloat($('#convV', el).value.replace(',', '.')) || 0, cur = $('#convC', el).value;
    localStorage.setItem('mv.conv', JSON.stringify({ v, cur }));
    const eur = toEUR(v, cur);
    $('#convOut', el).innerHTML = Object.keys(CURRENCIES).filter((k) => k !== cur).map((k) => `<span><b>${money(fromEUR(eur, k), k)}</b></span>`).join('');
  };
  $('#convV', el).addEventListener('input', doConv); $('#convC', el).addEventListener('change', doConv); doConv();
  $('#ratesBtn', el).addEventListener('click', async () => {
    toast('Mise à jour des taux…', 1500);
    if (await refreshRates(true)) { toast('Taux de change à jour'); renderPrep(); } else toast('Pas de réseau pour l\'instant');
  });
}

function chipRow(name, options, selected, multi = false) {
  return `<div class="pick" data-pick="${name}" ${multi ? 'data-multi="1"' : ''}>${options.map(([v, l]) => {
    const on = multi ? selected.includes(v) : v === selected;
    return `<button type="button" class="mode ${on ? 'active' : ''}" data-v="${esc(v)}" aria-pressed="${on}">${esc(l)}</button>`;
  }).join('')}<input type="hidden" name="${name}" value="${esc(multi ? selected.join(',') : selected)}"></div>`;
}
function bindChips(form) {
  $$('.pick', form).forEach((row) => row.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const multi = row.dataset.multi; const input = $('input', row);
    if (multi) {
      b.classList.toggle('active');
      if (!$$('.active', row).length) b.classList.add('active');  // au moins une personne
    } else $$('[data-v]', row).forEach((x) => x.classList.toggle('active', x === b));
    $$('[data-v]', row).forEach((x) => x.setAttribute('aria-pressed', x.classList.contains('active')));
    input.value = $$('.active', row).map((x) => x.dataset.v).join(',');
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }));
}
function dayChoices(selected) {
  return `<option value="">Sans jour précis</option><option value="avant" ${selected === 'avant' ? 'selected' : ''}>Avant le voyage (billets, réservations…)</option>` + trip().days.map((d) =>
    `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${esc(dayTitle(d))}${d.date ? ' (' + esc(fmtDate(d.date)) + ')' : ''}</option>`).join('');
}
/** Jeter une dépense tout de suite (« Remettre » la rend) ; sa photo n'est effacée qu'une fois le délai passé. */
function delExpense(e) {
  // sur un ticket de caisse, on raye la ligne au stylo (pas de boule froissée), puis elle s'en va
  $(`[data-exp="${e.id}"]`)?.classList.add('struck');
  setTimeout(() => {
    binIt(null, '', null, 'Dépense rayée');
    trip().expenses = (trip().expenses || []).filter((x) => x.id !== e.id); save(); renderAll();
    setTimeout(() => { if (!trip().expenses?.some((x) => x.id === e.id)) photoDB.del(e.id).catch(() => {}); }, 10000);
  }, 650);
}
function editExpense(e = null, preset = {}) {
  const t = trip(); const isNew = !e;
  const last = (t.expenses || [])[t.expenses?.length - 1];
  e ||= { id: uid(), label: '', amount: '', cur: last?.cur || tripCurrency(), cat: 'transport', dayId: null, placeId: null,
    paidBy: people()[0].id, forIds: people().map((p) => p.id), paid: true, note: '', ...preset };
  const ppl = people().map((p) => [p.id, p.name]);
  const form = openModal(`<h2>${isNew ? 'Nouvelle dépense' : 'Dépense'}</h2>
    <div class="amount-line"><input type="text" inputmode="decimal" name="amount" class="amount" value="${esc(e.amount === '' ? '' : String(e.amount).replace('.', ','))}" placeholder="0" required autocomplete="off" aria-label="Montant">
      ${chipRow('cur', Object.entries(CURRENCIES).map(([k, c]) => [k, c.unit]), e.cur)}</div>
    <div class="amount-eur muted" id="amountEur"></div>
    ${chipRow('cat', Object.entries(CAT_SHORT), e.cat)}
    <p class="muted cat-hint" id="catHint" hidden></p>
    <label>Quoi<input type="text" name="label" value="${esc(e.label)}" placeholder="ex. Eurostar Paris → Londres, entrée de la Tour de Londres…" autocomplete="off"></label>
    <label>Pour quel lieu (facultatif)<select name="placeId"><option value="">Aucun lieu en particulier</option>${t.places.map((p) => `<option value="${p.id}" ${p.id === e.placeId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label id="dayField" ${e.placeId ? 'hidden' : ''}>Jour<select name="dayId">${dayChoices(e.dayId)}</select></label>
    <div class="stay-block" id="stayDates" hidden><div class="row stay-dates"><label class="grow">Arrivée<input type="date" name="from"></label><span aria-hidden="true">→</span><label class="grow">Départ<input type="date" name="to"></label></div>
      <div class="row stay-dates"><label class="grow">Check-in dès<input type="time" name="checkIn"></label><span aria-hidden="true"></span><label class="grow">Check-out avant<input type="time" name="checkOut"></label></div></div>
    ${ppl.length > 1 ? `<div class="field"><span class="field-label">Payé par</span>${chipRow('paidBy', ppl, payerOf(e))}</div>
      <div class="field"><span class="field-label">Pour</span>${chipRow('forIds', ppl, forOf(e), true)}<span class="muted" id="splitInfo"></span></div>` : ''}
    <div class="field"><span class="field-label">Où en est-on</span>${chipRow('paid', [['1', 'Déjà payé'], ['0', 'Prévu, pas encore payé']], e.paid ? '1' : '0')}</div>
    <label>Notes (numéro de réservation, horaires…)<textarea name="note" rows="2">${esc(e.note || '')}</textarea></label>
    <div class="receipt" id="receipt"></div>
    <div class="modal-actions">
      ${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Supprimer</button>'}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    if (v === 'delete') return delExpense(e);
    const amount = parseFloat(String(fd.amount).replace(/\s/g, '').replace(',', '.'));
    if (!(amount >= 0)) { toast('Le montant n\'est pas un nombre'); return false; }
    const cur = fd.cur || 'EUR';
    if (fd.cat === 'hotel' && fd.from && fd.to) {
      // logement daté : il devient un hôtel de l'onglet Hôtels, compté nuit par nuit et noté sur chaque jour du planning
      if (fd.to <= fd.from) { toast('Le départ doit être après l\'arrivée'); return false; }
      (t.stays ||= []).push({ id: uid(), name: fd.label.trim() || 'Hébergement', address: '', lat: null, lon: null, from: fd.from, to: fd.to, checkIn: fd.checkIn || '', checkOut: fd.checkOut || '', amount, cur,
        paidBy: fd.paidBy || payerOf(e), forIds: fd.forIds ? fd.forIds.split(',').filter(Boolean) : forOf(e), paid: fd.paid === '1', ref: '', note: fd.note || '', updatedAt: Date.now() });
      if (!isNew) t.expenses = (t.expenses || []).filter((x) => x.id !== e.id);
      save(); renderAll(); toast('Logement ajouté aux hôtels, nuit par nuit');
      return;
    }
    // taux figé : à la création, ou si le montant ou la devise changent ; jamais avec les taux de secours approximatifs
    if (cur === 'EUR') { delete e.rate; delete e.rateDate; }
    else if (!e.rate || e.cur !== cur || +e.amount !== amount) {
      if (!rates.approx && rates.rates[cur]) { e.rate = rates.rates[cur]; e.rateDate = rates.date; } else { delete e.rate; delete e.rateDate; }
    }
    Object.assign(e, { amount, cur, cat: fd.cat || 'autre', label: fd.label.trim(), placeId: fd.placeId || null,
      dayId: fd.placeId ? null : fd.dayId || null, paid: fd.paid === '1', note: fd.note || '', updatedAt: Date.now() });
    if (!e.label && e.placeId) e.label = (e.cat === 'entree' ? 'Entrée : ' : '') + placeById(e.placeId).name;
    if (fd.paidBy) e.paidBy = fd.paidBy;
    if (fd.forIds) e.forIds = fd.forIds.split(',').filter(Boolean);
    e.photo = !!pendingPhoto.has || (!!e.photo && !pendingPhoto.removed);
    if (pendingPhoto.blob) photoDB.put(e.id, pendingPhoto.blob).catch(() => toast('La photo n\'a pas pu être gardée'));
    if (pendingPhoto.removed) photoDB.del(e.id).catch(() => {});
    if (isNew) (t.expenses ||= []).push(e);
    save(); renderAll();
    if (isNew) toast(money(amount, e.cur) + ' noté');
  });
  bindChips(form);
  const upd = () => {
    const a = parseFloat(String($('[name=amount]', form).value).replace(/\s/g, '').replace(',', '.')) || 0, cur = $('[name=cur]', form).value;
    const kept = e.rate > 0 && cur === e.cur && a === +e.amount;   // dépense déjà notée : son taux reste celui du jour
    const day = kept ? e.rateDate : rates.approx ? '' : rates.date;
    $('#amountEur', form).textContent = a && cur !== 'EUR' ? 'soit ' + money(kept ? a / e.rate : toEUR(a, cur), 'EUR') + (day ? ', au taux du ' + fmtDate(day) : ', taux approximatif') : '';
    const f = $('[name=forIds]', form);
    if (f && $('#splitInfo', form)) { const n = f.value.split(',').filter(Boolean).length; $('#splitInfo', form).textContent = a && n > 1 ? money(a / n, cur) + ' chacun' : ''; }
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
  // Logement : les hôtels de l'onglet Hôtels sont déjà dans le budget, on le rappelle pour éviter de les compter deux fois
  const priced = (t.stays || []).filter((s) => +s.amount > 0);
  const hint = () => {
    const on = $('[name=cat]', form).value === 'hotel'; const h = $('#catHint', form);
    h.hidden = !on;
    if (on) h.textContent = priced.length
      ? 'Déjà comptés dans le budget, depuis l\'onglet Hôtels : ' + priced.map((s) => s.name || 'hébergement').join(', ') + '. Avec l\'arrivée et le départ, ce logement les rejoint ; sans dates, c\'est une dépense simple (taxe de séjour, caution…).'
      : 'Avec l\'arrivée et le départ, ce logement va dans l\'onglet Hôtels, compté nuit par nuit et noté sur chaque jour du planning.';
    $('#stayDates', form).hidden = !on;
    $('#dayField', form).hidden = on || !!$('[name=placeId]', form).value;
  };
  $('[name=cat]', form).addEventListener('change', hint); hint();
  $('[name=placeId]', form).addEventListener('change', hint);
  $('[name=from]', form).addEventListener('change', (ev) => { const to = $('[name=to]', form); if (ev.target.value && to.value <= ev.target.value) to.value = addDays(ev.target.value, 1); });
  // photo du billet ou du ticket
  const pendingPhoto = { has: !!e.photo };
  const box = $('#receipt', form);
  const drawReceipt = (url) => {
    box.innerHTML = url
      ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="Photo du billet"></a><button type="button" class="text-link" id="rmPhoto">Retirer la photo</button>`
      : `<label class="photo-btn">${icon('camera')} Ajouter une photo du billet ou du ticket<input type="file" accept="image/*" hidden></label>`;
    $('#rmPhoto', box)?.addEventListener('click', () => { pendingPhoto.has = false; pendingPhoto.removed = true; pendingPhoto.blob = null; drawReceipt(null); });
    $('input[type=file]', box)?.addEventListener('change', async (ev) => {
      const f = ev.target.files[0]; if (!f) return;
      try { pendingPhoto.blob = await shrinkImage(f, 1400, 0.72); } catch (err) { pendingPhoto.blob = f; }
      pendingPhoto.has = true; pendingPhoto.removed = false; drawReceipt(URL.createObjectURL(pendingPhoto.blob));
    });
  };
  drawReceipt(null);
  if (e.photo) photoDB.get(e.id).then((b) => { if (b && box.isConnected) drawReceipt(URL.createObjectURL(b)); }).catch(() => {});
  if (isNew) setTimeout(() => $('[name=amount]', form).focus(), 60);
}

/** Un remboursement entre voyageurs : « Untel a rendu tant à Untel ». Il règle « Qui doit quoi », pas le budget. */
function editRepay(r = null, preset = {}) {
  const t = trip(); const isNew = !r;
  r ||= { id: uid(), from: preset.from, to: preset.to, amount: preset.eur ? (+preset.eur).toFixed(2) : '', cur: 'EUR', date: localISO() };  // ce qu'on doit est compté en euros
  const ppl = people().map((p) => [p.id, p.name]);
  const form = openModal(`<h2>${isNew ? 'C\'est remboursé' : 'Remboursement'}</h2>
    <div class="amount-line"><input type="text" inputmode="decimal" name="amount" class="amount" value="${esc(r.amount === '' ? '' : String(r.amount).replace('.', ','))}" placeholder="0" required autocomplete="off" aria-label="Montant rendu">
      ${chipRow('cur', Object.entries(CURRENCIES).map(([k, c]) => [k, c.unit]), r.cur)}</div>
    <div class="amount-eur muted" id="amountEur"></div>
    <div class="field"><span class="field-label">Qui a remboursé</span>${chipRow('from', ppl, r.from || ppl[0][0])}</div>
    <div class="field"><span class="field-label">À qui</span>${chipRow('to', ppl, r.to || ppl[1][0])}</div>
    <label>Le<input type="date" name="date" value="${esc(r.date || '')}"></label>
    <p class="muted">Le total du voyage ne change pas : un remboursement règle seulement les comptes entre vous.</p>
    <div class="modal-actions">
      ${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Supprimer</button>'}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    if (v === 'delete') {
      setTimeout(async () => {
        if (await ask('Supprimer ce remboursement ?', personName(r.from) + ' a remboursé ' + money(r.amount, r.cur), 'Supprimer', true)) {
          t.repays = (t.repays || []).filter((x) => x.id !== r.id); save(); renderAll();
        }
      }, 50);
      return;
    }
    const amount = parseFloat(String(fd.amount).replace(/\s/g, '').replace(',', '.'));
    if (!(amount > 0)) { toast('Le montant n\'est pas un nombre'); return false; }
    if (fd.from === fd.to) { toast('Choisissez deux personnes différentes'); return false; }
    const cur = fd.cur || 'EUR';
    Object.assign(r, { amount, cur, eur: toEUR(amount, cur), from: fd.from, to: fd.to, date: fd.date || '', updatedAt: Date.now() });
    if (isNew) (t.repays ||= []).push(r);
    save(); renderAll();
    if (isNew) toast('Remboursement noté');
  });
  bindChips(form);
  const upd = () => {
    const a = parseFloat(String($('[name=amount]', form).value).replace(/\s/g, '').replace(',', '.')) || 0, cur = $('[name=cur]', form).value;
    $('#amountEur', form).textContent = a && cur !== 'EUR' ? 'soit ' + money(toEUR(a, cur), 'EUR') : '';
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
}

function editPeople() {
  const t = trip();
  const list = (t.people && t.people.length ? t.people : [{ id: 'me', name: 'Moi' }]).map((p) => ({ ...p }));
  const draw = () => openModal(`<h2>Les voyageurs</h2>
    <p class="muted" style="margin:0">Chaque dépense peut être payée par l'un et partagée entre plusieurs. Une famille ou un couple qui paie ensemble peut tenir sur une seule ligne (« Famille Martin »).</p>
    ${list.map((p, i) => `<div class="row"><input type="text" name="p${i}" value="${esc(p.name)}" class="grow" aria-label="Nom">${list.length > 1 ? `<button class="icon-btn" value="rm:${i}" formnovalidate aria-label="Retirer">${icon('trash')}</button>` : ''}</div>`).join('')}
    <button class="add-link" value="add" formnovalidate>+ ajouter quelqu'un</button>
    <div class="modal-actions"><button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button></div>`,
  (v, fd) => {
    list.forEach((p, i) => { if (fd['p' + i] != null) p.name = fd['p' + i].trim() || p.name; });
    if (v === 'add') { list.push({ id: uid(), name: '' }); setTimeout(() => { draw(); const ins = $$('#modalForm input[type=text]'); ins[ins.length - 1]?.focus(); }, 30); return; }
    if (v.startsWith('rm:')) {
      const p = list[+v.slice(3)];
      const used = [...(t.expenses || []), ...(t.stays || [])].some((x) => x.paidBy === p.id);
      if (used) { toast(p.name + ' a payé des dépenses : changez d\'abord qui a payé'); setTimeout(draw, 30); return; }
      list.splice(+v.slice(3), 1); setTimeout(draw, 30); return;
    }
    const clean = list.filter((p) => p.name.trim());
    t.people = clean.length > 1 || clean[0]?.name !== 'Moi' ? clean : [];
    // « Moi » garde le même identifiant quand on passe à plusieurs
    save(); renderAll();
  });
  draw();
}

/* ---------- hébergements ---------- */
function renderStays(el) {
  const t = trip(); const list = stays();
  const dated = t.days.filter((d) => d.date).map((d) => d.date).sort();
  // nuits sans hôtel entre le premier et le dernier jour daté
  const missing = [];
  if (dated.length > 1) for (let d = dated[0]; d < dated[dated.length - 1]; d = addDays(d, 1)) if (!stayForNight(d)) missing.push(d);
  el.innerHTML = (list.length ? list.map((s) => {
    const n = nightsOf(s);
    return `<div class="stay" data-sid="${s.id}">
      <span class="stay-ic">${icon('bed')}</span>
      <div class="grow info" data-sfocus="${s.id}"><div class="name">${esc(s.name)}</div>
        <div class="sub">${esc(fmtRange(s))}</div>
        ${s.checkIn || s.checkOut ? `<div class="sub">${[s.checkIn && 'check-in dès ' + frHour(parseHHMM(s.checkIn)), s.checkOut && 'check-out avant ' + frHour(parseHHMM(s.checkOut))].filter(Boolean).join(', ')}</div>` : ''}
        ${s.address ? `<div class="sub">${esc(s.address)}</div>` : ''}
        <button type="button" class="text-link" data-staxi="${s.id}">Montrer au taxi</button>
        ${s.amount ? `<div class="sub"><b>${money(s.amount, s.cur)}</b>${n > 1 ? ', soit ' + money(s.amount / n, s.cur) + ' la nuit' : ''}${s.paid ? ', payé' : ', à payer'}${s.ref ? ' · réservation ' + esc(s.ref) : ''}</div>` : ''}</div>
      <button class="icon-btn" data-sedit="${s.id}" aria-label="Modifier">${icon('pencil')}</button></div>`;
  }).join('') : `<div class="empty-state"><span class="hand">Où dort-on ?</span>
      Ajoutez l'hôtel de chaque nuit : il apparaît sur la carte, son prix compte dans le budget, et le planning dit combien de temps il faut pour rejoindre la première visite du matin.</div>`) +
    (missing.length ? `<p class="stay-missing">${missing.length > 1 ? missing.length + ' nuits n\'ont' : 'Une nuit n\'a'} pas encore d'hôtel : ${missing.slice(0, 6).map((d) => 'nuit du ' + esc(fmtDate(d))).join(', ')}${missing.length > 6 ? '…' : ''}.</p>` : '') +
    `<button class="add-link" id="addStay">+ ajouter un hébergement</button>`;
  $('#addStay', el).addEventListener('click', () => editStay(null, missing[0] ? { from: missing[0], to: addDays(missing[0], 1) } : {}));
  $$('[data-staxi]', el).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); window.MVInfo?.showTaxi((t.stays || []).find((s) => s.id === b.dataset.staxi)); }));
  $$('[data-sedit]', el).forEach((b) => b.addEventListener('click', () => editStay((t.stays || []).find((s) => s.id === b.dataset.sedit))));
  $$('[data-sfocus]', el).forEach((b) => b.addEventListener('click', () => {
    const s = (t.stays || []).find((x) => x.id === b.dataset.sfocus);
    if (s?.lat != null) { focusPlace(s, false); setTimeout(() => stayMarkers[s.id]?.openPopup(), 650); } else editStay(s);
  }));
}
function editStay(s = null, preset = {}) {
  const t = trip(); const isNew = !s;
  const dated = t.days.filter((d) => d.date).map((d) => d.date).sort();
  s ||= { id: uid(), name: '', address: '', lat: null, lon: null, from: dated[0] || '', to: dated.length ? addDays(dated[dated.length - 1], dated.length > 1 ? 0 : 1) : '',
    amount: '', cur: tripCurrency(), paidBy: people()[0].id, forIds: people().map((p) => p.id), paid: true, ref: '', note: '', ...preset };
  let picked = s.lat != null ? { name: s.name, address: s.address, lat: s.lat, lon: s.lon } : null;
  const ppl = people().map((p) => [p.id, p.name]);
  const form = openModal(`<h2>${isNew ? 'Nouvel hébergement' : esc(s.name)}</h2>
    <label>Hôtel ou adresse<span class="row"><input type="search" name="q" class="grow" value="${esc(s.name)}" placeholder="ex. Premier Inn London County Hall" autocomplete="off" enterkeyhint="search"><button type="button" class="btn small light" id="stayFind">Chercher</button></span></label>
    <div class="stay-results" id="stayRes">${picked ? `<p class="muted" style="margin:0">Sur la carte : ${esc(picked.address || picked.name)}</p>` : ''}</div>
    <label>Nom affiché<input type="text" name="name" value="${esc(s.name)}" placeholder="ex. Hôtel près de King's Cross"></label>
    <div class="row stay-dates"><label class="grow">Arrivée<input type="date" name="from" value="${esc(s.from)}"></label><span aria-hidden="true">→</span><label class="grow">Départ<input type="date" name="to" value="${esc(s.to)}"></label></div>
    <div class="row stay-dates"><label class="grow">Check-in dès<input type="time" name="checkIn" value="${esc(s.checkIn || '')}"></label><span aria-hidden="true"></span><label class="grow">Check-out avant<input type="time" name="checkOut" value="${esc(s.checkOut || '')}"></label></div>
    <div class="amount-line"><input type="text" inputmode="decimal" name="amount" class="amount" value="${esc(s.amount === '' ? '' : String(s.amount).replace('.', ','))}" placeholder="0" autocomplete="off" aria-label="Prix total du séjour">
      ${chipRow('cur', Object.entries(CURRENCIES).map(([k, c]) => [k, c.unit]), s.cur)}</div>
    <div class="muted" id="perNight">Prix total du séjour, toutes les nuits comprises.</div>
    ${ppl.length > 1 ? `<div class="field"><span class="field-label">Payé par</span>${chipRow('paidBy', ppl, payerOf(s))}</div>
      <div class="field"><span class="field-label">Pour</span>${chipRow('forIds', ppl, forOf(s), true)}</div>` : ''}
    <div class="field"><span class="field-label">Où en est-on</span>${chipRow('paid', [['1', 'Déjà payé'], ['0', 'À payer sur place']], s.paid ? '1' : '0')}</div>
    <label>Numéro de réservation<input type="text" name="ref" value="${esc(s.ref || '')}" autocomplete="off"></label>
    <label>Notes (heure d'arrivée, code de la porte, petit-déjeuner…)<textarea name="note" rows="2">${esc(s.note || '')}</textarea></label>
    <div class="modal-actions">
      ${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Supprimer</button>'}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button>
    </div>`, (v, fd) => {
    if (v === 'delete') {
      setTimeout(async () => {
        if (await ask('Supprimer cet hébergement ?', s.name, 'Supprimer', true)) { t.stays = (t.stays || []).filter((x) => x.id !== s.id); save(); renderAll(); }
      }, 50);
      return;
    }
    const name = (fd.name || '').trim() || picked?.name || (fd.q || '').trim();
    if (!name) { toast('Donnez un nom à cet hébergement'); return false; }
    if (fd.from && fd.to && fd.to <= fd.from) { toast('Le départ doit être après l\'arrivée'); return false; }
    const amount = parseFloat(String(fd.amount || '').replace(/\s/g, '').replace(',', '.'));
    Object.assign(s, { name, from: fd.from || '', to: fd.to || '', checkIn: fd.checkIn || '', checkOut: fd.checkOut || '', amount: amount >= 0 ? amount : 0, cur: fd.cur || 'EUR', paid: fd.paid === '1',
      ref: fd.ref || '', note: fd.note || '', updatedAt: Date.now() });
    if (picked) Object.assign(s, { address: picked.address || '', lat: picked.lat, lon: picked.lon });
    if (fd.paidBy) s.paidBy = fd.paidBy;
    if (fd.forIds) s.forIds = fd.forIds.split(',').filter(Boolean);
    if (isNew) (t.stays ||= []).push(s);
    save(); renderAll();
    if (s.lat == null) toast('Hébergement enregistré, sans position sur la carte : cherchez son adresse pour l\'y placer', 4500);
  });
  bindChips(form);
  const upd = () => {
    const a = parseFloat(String($('[name=amount]', form).value).replace(/\s/g, '').replace(',', '.')) || 0, cur = $('[name=cur]', form).value;
    const n = nightsOf({ from: $('[name=from]', form).value, to: $('[name=to]', form).value });
    $('#perNight', form).textContent = a && n ? `${n} ${n > 1 ? 'nuits' : 'nuit'}, soit ${money(a / n, cur)} la nuit${cur !== 'EUR' ? ' (' + money(toEUR(a / n, cur), 'EUR') + ')' : ''}.` : 'Prix total du séjour, toutes les nuits comprises.';
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
  // arrivée déplacée après le départ : le départ suit, une nuit plus tard
  $('[name=from]', form).addEventListener('change', (ev) => { const to = $('[name=to]', form); if (ev.target.value && to.value <= ev.target.value) { to.value = addDays(ev.target.value, 1); upd(); } });
  const find = async () => {
    const q = $('[name=q]', form).value.trim(); const box = $('#stayRes', form); if (!q) return;
    box.innerHTML = '<p class="muted" style="margin:0">Recherche…</p>';
    try {
      const res = await geocodeAll(q);
      if (!res.length) { box.innerHTML = '<p class="muted" style="margin:0">Rien trouvé. Essayez « nom de l\'hôtel, ville » ou l\'adresse.</p>'; return; }
      box.innerHTML = res.map((r, i) => `<button type="button" data-ri="${i}">${resultHTML(r)}</button>`).join('');
      $$('[data-ri]', box).forEach((b) => b.addEventListener('click', () => {
        picked = res[+b.dataset.ri];
        const nm = $('[name=name]', form); if (!nm.value.trim()) nm.value = picked.name.replace(/\s*\(.*\)\s*$/, '');
        if (!s.cur || isNew) { const c = CC_CUR[picked.cc]; if (c) $(`[data-pick="cur"] [data-v="${c}"]`, form)?.click(); }
        box.innerHTML = `<p class="muted" style="margin:0">Sur la carte : ${esc(picked.address || picked.name)}</p>`;
      }));
    } catch (err) { box.innerHTML = '<p class="muted" style="margin:0">Recherche impossible (pas de réseau ?).</p>'; }
  };
  $('#stayFind', form).addEventListener('click', find);
  $('[name=q]', form).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); find(); } });
}

/* ---------- avant de partir ---------- */
const CHECK_GROUPS = ['Papiers', 'Argent', 'Téléphone', 'Transports', 'Dans le sac', 'Sur place', 'À moi'];
const CHECK_TEMPLATES = {
  base: { label: 'Liste de base', items: [
    ['Papiers', 'Passeport valable pendant tout le séjour'],
    ['Papiers', 'Assurance voyage : numéro d\'assistance et contrat enregistrés dans le téléphone'],
    ['Papiers', 'Photo du passeport dans le téléphone, et une copie papier dans la valise'],
    ['Papiers', 'Billets de train et d\'avion téléchargés (pas seulement dans les mails)'],
    ['Papiers', 'Réservations d\'hôtel enregistrées hors ligne'],
    ['Argent', 'Carte bancaire sans frais à l\'étranger, et plafond de paiement vérifié'],
    ['Argent', 'Une deuxième carte rangée ailleurs que la première'],
    ['Téléphone', 'Forfait ou eSIM avec internet sur place'],
    ['Téléphone', 'Ouvrir l\'appli et parcourir la carte autour des lieux avant de partir, pour l\'avoir hors ligne'],
    ['Téléphone', 'Batterie externe et câbles'],
    ['Dans le sac', 'Adaptateur de prise'],
    ['Dans le sac', 'Médicaments habituels et ordonnance'],
    ['Dans le sac', 'Chaussures confortables pour marcher toute la journée'],
  ] },
  GB: { label: 'Royaume-Uni', items: [
    ['Papiers', 'Passeport : la carte d\'identité n\'est plus acceptée au Royaume-Uni'],
    ['Papiers', 'ETA (autorisation de voyage électronique) demandée sur l\'appli officielle « UK ETA » ou sur gov.uk, 20 £, à faire au moins 3 jours avant'],
    ['Téléphone', 'Vérifier que le forfait mobile marche au Royaume-Uni (hors Union européenne, souvent payant)'],
    ['Transports', 'Eurostar : être en gare au moins 1 h avant le départ, contrôle des passeports avant le train'],
    ['Transports', 'Métro et bus de Londres : payer en sans contact avec la carte ou le téléphone, pas besoin de carte Oyster'],
    ['Argent', 'Quelques livres sterling suffisent, presque tout se paie par carte'],
    ['Dans le sac', 'Adaptateur type G (trois broches plates)'],
    ['Dans le sac', 'Parapluie pliant ou imperméable'],
    ['Sur place', 'Grands musées gratuits (British Museum, National Gallery…) : réserver un créneau en ligne si possible'],
    ['Sur place', 'Décalage horaire : une heure de moins qu\'en France'],
  ] },
  JP: { label: 'Japon', items: [
    ['Papiers', 'Pas de visa pour un séjour touristique de moins de 90 jours, passeport suffisant'],
    ['Papiers', 'Visit Japan Web rempli avant le vol (codes QR pour l\'immigration et la douane)'],
    ['Transports', 'JR Pass : comparer son prix avec les billets séparés avant de l\'acheter'],
    ['Transports', 'Carte Suica ou Pasmo ajoutée au téléphone, pour le métro, le bus et les konbini'],
    ['Transports', 'Bagages envoyés d\'un hôtel à l\'autre (takkyubin) pour voyager léger en Shinkansen'],
    ['Argent', 'Des yens en liquide : beaucoup de petits temples et restaurants ne prennent pas la carte'],
    ['Argent', 'Retirer aux distributeurs des 7-Eleven ou de la poste japonaise'],
    ['Dans le sac', 'Adaptateur type A (deux broches plates, 100 V)'],
    ['Dans le sac', 'Chaussettes propres : on se déchausse dans les temples et les ryokans'],
    ['Dans le sac', 'Petite pochette pour ses déchets, il y a très peu de poubelles dans la rue'],
    ['Sur place', 'Réserver à l\'avance les visites très demandées (musée Ghibli, teamLab, certains jardins)'],
  ] },
  CN: { label: 'Chine', items: [
    ['Papiers', 'Pas de visa pour les Français jusqu\'à 30 jours (exemption prolongée jusqu\'à fin 2028), à revérifier avant de partir'],
    ['Papiers', 'Passeport toujours sur soi : il est demandé dans les gares, les hôtels et à l\'entrée des grands sites'],
    ['Argent', 'Alipay et WeChat Pay installés et reliés à la carte bancaire avant le départ'],
    ['Argent', 'Un peu de yuans en liquide pour les petits achats'],
    ['Téléphone', 'VPN installé et testé avant d\'arriver (Google, WhatsApp et Instagram sont bloqués ; sans VPN, dans cette app, la synchro, Google Drive et les photos Wikipédia ne marchent pas : « Y aller » ouvre Amap)'],
    ['Téléphone', 'eSIM de voyage, souvent avec accès à internet sans blocage'],
    ['Téléphone', 'Applis utiles : Trip.com pour les trains, Amap ou Baidu Maps, un traducteur qui marche hors ligne'],
    ['Transports', 'Billets de train réservés sur 12306 ou Trip.com avec le numéro de passeport, ouverts environ 15 jours avant'],
    ['Transports', 'Arriver en gare 45 min avant : contrôle des passeports et des sacs'],
    ['Sur place', 'Adresse de chaque hôtel écrite en chinois, à montrer aux taxis'],
    ['Sur place', 'Réserver les grands sites (Cité interdite…) quelques jours avant, avec le passeport'],
    ['Dans le sac', 'Adaptateur universel (prises chinoises types A, C et I)'],
    ['Dans le sac', 'Mouchoirs en papier : souvent pas de papier dans les toilettes publiques'],
  ] },
};
let checkEditing = false;
let justTicked = null;   // la case qu'on vient de cocher : le trait de stylo se trace
/** Une coche au stylo bille bleu, qui déborde un peu de la case. */
function penTick(fresh) {
  return `<svg class="pen-tick ${fresh ? 'fresh' : ''}" viewBox="0 0 28 24"><path pathLength="1" d="M3.5 12.5 C6 14 8 16.5 10 20.5 C13 12 18.5 5.5 25.5 1.5"/></svg>`;
}
function renderChecklist(el) {
  const t = trip(); const list = t.checklist || [];
  const ccs = [...new Set(t.places.map((p) => p.cc).filter((c) => CHECK_TEMPLATES[c]))];
  const tplButtons = (only) => Object.entries(CHECK_TEMPLATES)
    .filter(([k]) => !only || k === 'base' || ccs.includes(k))
    .map(([k, v]) => `<button class="btn ${ccs.includes(k) ? '' : 'light'} small" data-tpl="${k}">${k === 'base' ? esc(v.label) : 'Partir : ' + esc(v.label)}</button>`).join('');
  if (!list.length) {
    el.innerHTML = `<div class="empty-state"><span class="hand">Rien oublié ?</span>
      Une liste toute prête pour chaque pays (visa, argent, téléphone, prises…), à cocher au fur et à mesure. Tout se modifie.</div>
      <div class="row wrap tpl-row">${tplButtons(false)}</div>
      <button class="add-link" id="addCheck">+ écrire ma propre liste</button>`;
  } else {
    const done = list.filter((x) => x.done).length;
    const groups = [...CHECK_GROUPS, ...new Set(list.map((x) => x.group).filter((g) => !CHECK_GROUPS.includes(g)))];
    el.innerHTML = `<div class="check-progress"><span class="hand">${done === list.length ? 'Tout est prêt.' : done + ' sur ' + list.length + ' prêts'}</span>
        <span class="check-bar"><i style="width:${(done / list.length) * 100}%"></i></span>
        <button class="text-link" id="checkEdit">${checkEditing ? 'Terminer' : 'Modifier la liste'}</button></div>` +
      groups.map((g) => {
        const items = list.filter((x) => (x.group || 'À moi') === g); if (!items.length) return '';
        return `<h3>${esc(g)}</h3>` + items.map((x) => `<div class="check ${x.done ? 'done' : ''}">
          <label class="grow"><input type="checkbox" data-ck="${x.id}" ${x.done ? 'checked' : ''}><span class="pen-box" aria-hidden="true">${penTick(x.id === justTicked)}</span><span>${esc(x.text)}</span></label>
          ${checkEditing ? `<button class="icon-btn" data-ckedit="${x.id}" aria-label="Modifier">${icon('pencil')}</button>` : ''}</div>`).join('');
      }).join('') +
      `<button class="add-link" id="addCheck">+ ajouter une chose à faire</button>
      <p class="muted note">Ajouter une liste toute prête (les lignes déjà présentes ne sont pas doublées) :</p>
      <div class="row wrap tpl-row">${tplButtons(false)}</div>`;
  }
  $$('[data-ck]', el).forEach((c) => c.addEventListener('change', () => {
    const x = list.find((i) => i.id === c.dataset.ck); x.done = c.checked; x.updatedAt = Date.now();
    justTicked = x.done ? x.id : null; save(); renderPrep(); justTicked = null;
  }));
  $$('[data-ckedit]', el).forEach((b) => b.addEventListener('click', () => editCheck(list.find((i) => i.id === b.dataset.ckedit))));
  $('#checkEdit', el)?.addEventListener('click', () => { checkEditing = !checkEditing; renderPrep(); });
  $('#addCheck', el).addEventListener('click', () => editCheck());
  $$('[data-tpl]', el).forEach((b) => b.addEventListener('click', () => {
    const tpl = CHECK_TEMPLATES[b.dataset.tpl]; const have = new Set((t.checklist || []).map((x) => x.text));
    const add = tpl.items.filter(([, txt]) => !have.has(txt)).map(([g, txt]) => ({ id: uid(), group: g, text: txt, done: false, updatedAt: Date.now() }));
    (t.checklist ||= []).push(...add); save(); renderPrep();
    toast(add.length ? add.length + ' choses ajoutées pour : ' + tpl.label : 'Cette liste est déjà là');
  }));
}
function editCheck(x = null) {
  const t = trip(); const isNew = !x;
  x ||= { id: uid(), group: 'À moi', text: '', done: false };
  openModal(`<h2>${isNew ? 'Chose à faire' : 'Modifier'}</h2>
    <label>Quoi<textarea name="text" rows="2" required>${esc(x.text)}</textarea></label>
    <label>Rubrique<select name="group">${[...new Set([...CHECK_GROUPS, x.group])].map((g) => `<option ${g === x.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
    <div class="modal-actions">${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Supprimer</button>'}<span class="grow"></span>
      <button class="btn light" value="cancel" formnovalidate>Annuler</button><button class="btn" value="ok">Enregistrer</button></div>`,
  (v, fd) => {
    if (v === 'delete') { crumple($('#modal'), x.text); t.checklist = (t.checklist || []).filter((i) => i.id !== x.id); save(); renderPrep(); return; }
    x.text = fd.text.trim(); x.group = fd.group; x.updatedAt = Date.now();
    if (!x.text) return;
    if (isNew) (t.checklist ||= []).push(x);
    save(); renderPrep();
  });
  setTimeout(() => $('#modalForm textarea')?.focus(), 60);
}

/* ================= carte : les hôtels ================= */
let stayMarkers = {};
const ptok = (name, fallback) => (typeof tok === 'function' && tok(name)) || fallback;
const HOUSE = 'M6 20 L6 11 L3.5 11 L17 2.5 L30.5 11 L28 11 L28 20 Z';
function stayIcon() {
  return L.divIcon({ className: '', iconSize: [34, 30], iconAnchor: [21.5, 30], popupAnchor: [0, -24],
    html: `<div class="wc-stay"><svg viewBox="0 0 34 30" width="34" height="30">
      <path d="${HOUSE}" fill="${ptok('day-5', '#bda6e6')}" fill-opacity=".9" stroke="${ptok('day-5', '#bda6e6')}" stroke-width="2.5" filter="url(#wc-edge)"/>
      <path d="${HOUSE}" fill="none" stroke="${ptok('ink', '#3e2a3f')}" stroke-opacity=".35" stroke-width="1.3" filter="url(#wc-edge)"/>
      <path d="M14 20v-5.5h6V20" fill="none" stroke="${ptok('ink', '#3e2a3f')}" stroke-opacity=".55" stroke-width="1.4"/></svg></div>` });
}
function drawStays() {
  stayMarkers = {};
  for (const s of trip().stays || []) {
    if (s.lat == null) continue;
    const m = L.marker([s.lat, s.lon], { icon: stayIcon(), title: s.name, zIndexOffset: -100 });
    m.bindPopup(() => `<b>${esc(s.name)}</b><br><span class="muted">${esc(fmtRange(s))}</span>${s.address ? `<div class="muted" style="margin-top:4px">${esc(s.address)}</div>` : ''}
      ${s.ref ? `<div style="margin-top:4px">Réservation ${esc(s.ref)}</div>` : ''}
      <div class="popup-actions"><button class="text-link" data-staymove="${s.id}">Déplacer le point</button><button class="btn small light" data-stayedit="${s.id}">Modifier</button></div>`, { maxWidth: 260 });
    m.addTo(markersLayer); stayMarkers[s.id] = m;
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-stayedit]'); if (!b) return;
  map.closePopup(); editStay((trip().stays || []).find((s) => s.id === b.dataset.stayedit));
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-staymove]'); if (!b) return;
  const s = (trip().stays || []).find((x) => x.id === b.dataset.staymove);
  map.closePopup(); focusPlace(s, false); setTimeout(() => startMove(s, stayMarkers[s.id]), 700);  // comme un lieu : recentrée, hors du volet
});

/* ================= planning : l'hôtel du matin et du soir, et les dépenses du jour ================= */
async function decoratePlan() {
  const el = $('#tab-plan'); const token = planToken; const t = trip();
  for (const d of t.days) {
    const box = $(`.day[data-day="${d.id}"] .day-body`, el); if (!box) continue;
    const list = placesOfDay(d.id);
    const m = dayMoney(d);
    if (m.total > 0.005) {
      box.insertAdjacentHTML('beforeend', `<button class="prep-day-money" data-money="${d.id}">Dépenses du jour : <b>${money(m.total, 'EUR')}</b>${m.hotel ? ', hôtel compris' : ''}</button>`);
    }
    $(`[data-money="${d.id}"]`, box)?.addEventListener('click', () => showPrep('budget'));
    const morning = morningOf(d), night = nightOf(d);
    const legLine = (cls, html) => `<div class="leg prep-hotel ${cls}">${icon('bed')}<span>${html}</span></div>`;
    // heures de la réservation : check-out le matin du départ, check-in le soir de l'arrivée
    const co = morning?.to === d.date && morning.checkOut ? `, check-out avant <b>${frHour(parseHHMM(morning.checkOut))}</b>` : '';
    const ci = night?.from === d.date && night.checkIn ? `, check-in dès <b>${frHour(parseHHMM(night.checkIn))}</b>` : '';
    if (co && (!list.length || morning.lat == null)) box.insertAdjacentHTML('afterbegin', legLine('start', `Départ de <b>${esc(morning.name)}</b>${co}`));
    if (!list.length) {
      if (night) box.insertAdjacentHTML('beforeend', legLine('', `Nuit à <b>${esc(night.name)}</b>${ci}`));
      continue;
    }
    if (morning && morning.lat != null) {
      box.insertAdjacentHTML('afterbegin', legLine('start', `Départ de <b>${esc(morning.name)}</b>${co}…`));
      const line = $('.prep-hotel.start span', box);
      legsFor([{ ...morning, id: 'stay-' + morning.id }, list[0]], state.mode).then((r) => {
        const l = r.legs[0]; if (token !== planToken || !line.isConnected || !l) return;
        line.innerHTML = `Quitter <b>${esc(morning.name)}</b> vers <b>${frHour(parseHHMM(d.start) - l.dur / 60)}</b> : ${l.approx ? 'environ ' : ''}${fmtDur(l.dur)} ${l.how || MODES[state.mode].how} jusqu'à la première visite${co}`;
      }).catch(() => {});
    }
    if (night && night.lat != null && haversine(list[list.length - 1], night) > 40) {  // pas de « retour » si la journée finit déjà au logement
      const total = $(`[data-total="${d.id}"]`, box);
      const html = legLine('end', `Retour à <b>${esc(night.name)}</b>${ci}…`);
      if (total) total.insertAdjacentHTML('beforebegin', html); else box.insertAdjacentHTML('beforeend', html);
      const line = $('.prep-hotel.end span', box);
      legsFor([list[list.length - 1], { ...night, id: 'stay-' + night.id }], state.mode).then((r) => {
        const l = r.legs[0]; if (token !== planToken || !line.isConnected || !l) return;
        line.innerHTML = `Retour à <b>${esc(night.name)}</b> : ${l.approx ? 'environ ' : ''}${fmtDur(l.dur)} ${l.how || MODES[state.mode].how}${ci}`;
      }).catch(() => {});
    } else if (night) {
      const total = $(`[data-total="${d.id}"]`, box); const html = legLine('end', `Nuit à <b>${esc(night.name)}</b>${ci}`);
      if (total) total.insertAdjacentHTML('beforebegin', html); else box.insertAdjacentHTML('beforeend', html);
    }
  }
}

/* ================= branchement sur app.js ================= */
(window.mvTabs ||= {}).prep = renderPrep;
{
  const baseRenderTab = renderTab;
  renderTab = function () { if (currentTab === 'prep') return renderPrep(); return baseRenderTab(); };
  const baseRenderPlan = renderPlan;
  renderPlan = function () { baseRenderPlan(); decoratePlan(); };
  const baseRenderMarkers = renderMarkers;
  renderMarkers = function () { baseRenderMarkers(); drawStays(); };
  // la ficelle de chaque jour part de la maison du logement le matin et y revient le soir (nouée sur le toit)
  const baseRenderYarn = renderYarn;
  renderYarn = function (replayDayId) {
    baseRenderYarn(replayDayId);
    for (const d of trip().days) {
      const list = placesOfDay(d.id); if (!list.length) continue;
      const m = morningOf(d), n = nightOf(d);
      const seg = (a, b) => yarnSegs.push({ layer: yarnLayer, a, b, until: d.id === replayDayId ? Date.now() + 1200 : 0, ride: legRide(a, b), day: dayColor(d.id) });
      if (m?.lat != null) seg({ ...m, id: 'stay-' + m.id }, list[0]);
      if (n?.lat != null) seg(list[list.length - 1], { ...n, id: 'stay-' + n.id });
    }
    paintYarn();
  };
}
renderMarkers();
if (currentTab === 'plan') renderPlan();
refreshRates().then((changed) => { if (changed && currentTab === 'prep') renderPrep(); });
