'use strict';
/* La pochette à billets (10/12) : une pochette en papier kraft où l'on glisse les captures des billets
   (QR Eurostar, entrée de musée, ETA, réservation). D'un toucher, le billet sort en plein écran sur fond blanc,
   l'écran reste allumé : on le présente au portique, même sans réseau.
   - trip.tickets = [{ id, label, dayId, at }] : synchronisé (fusion élément par élément de carnet.js).
   - L'image reste sur l'appareil (IndexedDB « mv-receipts », clé « tk:<id> »), en grande taille pour que le QR se lise. */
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
  const dayLabel = (id) => { const d = id && dayById(id); return d ? dayTitle(d) + (d.date ? ', ' + fmtDate(d.date) : '') : ''; };
  const sorted = () => {
    const t = trip(); const di = (x) => { const i = t.days.findIndex((d) => d.id === x.dayId); return i < 0 ? 1e6 : i; };
    return tickets().slice().sort((a, b) => di(a) - di(b) || (a.at || 0) - (b.at || 0));
  };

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
            <span class="poch-label">${esc(x.label || 'Billet')}</span><small>${esc(dayLabel(x.dayId))}</small></button>`).join('')}</div>
        <div class="poch-front"><span class="poch-title">Mes billets</span>
          <span class="poch-sub">${list.length ? list.length + (list.length > 1 ? ' billets glissés dedans' : ' billet glissé dedans') + '. Touchez-en un pour le sortir.' : 'Glissez-y la capture de chaque billet : Eurostar, musées, réservations.'}</span></div>
      </div>
      <label class="btn poch-add"><input type="file" accept="image/*" hidden id="tkFile">Glisser un billet dans la pochette</label>
      <p class="muted note">Une capture d'écran du billet suffit (le QR code doit être bien visible). Les images restent sur ce téléphone et s'ouvrent sans réseau ; seul leur nom passe à vos autres appareils.</p>${sosCard()}`;
    $$('[data-tk]', el).forEach((b) => b.addEventListener('click', () => show(b.dataset.tk)));
    $('#tkFile', el).addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      let blob; try { blob = await keepImage(f); } catch (err) { return toast('Cette image n\'a pas pu être lue'); }
      edit(null, blob);
    });
  }

  /* ---------- nommer un billet ---------- */
  function edit(x, blob = null) {
    const isNew = !x; const t = trip();
    x ||= { id: uid(), label: '', dayId: dayCardDay(t)?.d.id || null, at: Date.now() };
    openModal(`<h2>${isNew ? 'Un billet dans la pochette' : 'Ce billet'}</h2>
      <label>Ce que c'est<input name="label" value="${esc(x.label)}" placeholder="Eurostar aller, British Museum 10 h…" maxlength="60" required></label>
      <label>Pour quel jour<select name="dayId"><option value="">Pas de jour précis</option>${t.days.map((d) => `<option value="${esc(d.id)}" ${d.id === x.dayId ? 'selected' : ''}>${esc(dayLabel(d.id))}</option>`).join('')}</select></label>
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
      if (blob) {
        try { await photoDB.put(KEY(x.id), blob); } catch (err) { return toast('Le téléphone n\'a plus de place pour cette image'); }
      }
      if (isNew) tickets(t).push(x);
      save(); renderTab(); if (isNew) toast('Billet glissé dans la pochette');
    });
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
      $('.tk-show-day', dlg).textContent = dayLabel(x.dayId);
      $('.tk-show-n', dlg).textContent = list.length > 1 ? (i + 1) + ' sur ' + list.length : '';
      $('[data-prev]', dlg).hidden = $('[data-next]', dlg).hidden = list.length < 2;
      const box = $('.tk-show-img', dlg); const u = await imageURL(x.id);
      box.innerHTML = u ? `<img src="${u}" alt="${esc(x.label || 'Billet')}">`
        : '<p class="muted">L\'image de ce billet est restée sur l\'autre appareil. Glissez-la aussi ici pour l\'avoir sans réseau.</p>';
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

  window.mvPochette = { render, show, count: () => tickets().length };
})();
