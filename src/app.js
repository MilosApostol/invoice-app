let language = localStorage.getItem('invoice-language') === 'sr' ? 'sr' : 'en';
let locale, t;

function bindLanguage() {
  // Capture only the original UI labels, never company names or user-entered text.
  const labels = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const key = node.data.trim();
    if (Object.hasOwn(translations, key)) labels.push([node, key, node.data]);
  }
  const placeholders = Array.from(document.querySelectorAll('[placeholder]'), el => [el, el.placeholder]);
  const select = document.getElementById('language');
  function apply() {
    document.documentElement.lang = language;
    locale = language === 'sr' ? 'sr-Latn-RS' : 'en-GB';
    t = translator(language);
    select.value = language;
    for (const [node, key, original] of labels) node.data = original.replace(key, t(key));
    for (const [el, key] of placeholders) el.placeholder = t(key);
  }
  apply();
  select.addEventListener('change', () => {
    language = select.value;
    localStorage.setItem('invoice-language', language);
    apply();
    document.querySelector('#f-year option').textContent = t('Sve');
    renderBankList();
    renderClientList();
    closeSplit();
  });
}

/* ── State ──────────────────────────────────────────────────────────────── */

let db = { myInfo: {}, clients: [], bankAccounts: [], invoices: [], rates: { USD: 108.5, EUR: 117.0, GBP: 138.5, RSD: 1.0 } };
let editingInvoiceId  = null;
let selectedClientId   = null;
let formItems          = [];
let sortCol            = 'date';
let sortDir            = 'desc';
let ctxInvoiceId       = null;
let confirmCallback    = null;
let previewInvoiceId   = null; // active in split view



/* ── Init ───────────────────────────────────────────────────────────────── */

async function init() {
  db = await window.api.getData();
  if (!db.rates) db.rates = { USD: 108.5, EUR: 117.0, GBP: 138.5, RSD: 1.0 };
  bindLanguage();
  bindNav();
  bindListFilters();
  bindFormEvents();
  bindSettingsEvents();
  bindContextMenu();
  bindModals();
  bindPanelClient();
  bindLimitPopup();
  showView('home');
  fillYearFilter();
}

/* ── Navigation ─────────────────────────────────────────────────────────── */

function bindNav() {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', () => showView(el.dataset.view));
  });
  document.getElementById('btn-new').addEventListener('click', () => openForm(null));
  document.getElementById('btn-home-new').addEventListener('click', () => openForm(null));
  document.getElementById('btn-back').addEventListener('click', () => { showView('list'); renderList(); });
}

function showView(name) {
  hideCtxMenu();
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('view-' + name).classList.add('active');
  const navEl = document.querySelector(`[data-view="${name}"]`);
  if (navEl) navEl.classList.add('active');
  document.getElementById('main').scrollTop = 0;

  if (name === 'home')     renderHome();
  if (name === 'settings') renderSettings();
  if (name === 'list')     renderList();
}

/* ── Home Dashboard ─────────────────────────────────────────────────────── */

function renderHome() {
  renderLimits();
  renderChart();
  renderRecentClients();
}

function toRSD(amount, currency) {
  const rate = db.rates[currency] || 1;
  return amount * rate;
}

function getTotalRSD(invoices) {
  return invoices.reduce((s, inv) => {
    const t = invoiceTotal(inv);
    return s + toRSD(t, inv.currency || 'RSD');
  }, 0);
}

function getPaidRSD(invoices) {
  return getTotalRSD(invoices.filter(i => i.status === 'paid'));
}

function renderLimits() {
  const yr      = new Date().getFullYear();
  const yearInv = db.invoices.filter(i => i.year === yr);
  const eligible = yearInv.filter(i => !i.excludeFromLimit);
  const totalRSD = getTotalRSD(eligible);
  const paidRSD  = getPaidRSD(eligible);
  const grid     = document.getElementById('limits-grid');

  const configs = [
    { lim: 6_000_000, label: t('Paušalni limit'), note: t('Godišnji limit za paušalce (čl. 42)') },
    { lim: 8_000_000, label: t('PDV prag'), note: t('Prag za obaveznu registraciju PDV-a') },
  ];

  grid.innerHTML = configs.map(({ lim, label, note }) => {
    const pct  = Math.min(100, totalRSD / lim * 100);
    const left = Math.max(0, lim - totalRSD);
    const barColor = pct > 90 ? 'var(--red)' : pct > 70 ? 'var(--yellow)' : '';
    return `
      <div class="limit-box">
        <div class="limit-box-header">
          <span>${label}: ${fmtMillions(lim)}</span>
          <span class="limit-note">${note}</span>
        </div>
        <div class="limit-amount">${fmtRSD(totalRSD)}</div>
        <div class="limit-paid">${t('Naplaćeno')}: ${fmtRSD(paidRSD)}</div>
        <div class="limit-progress"><div class="limit-progress-bar" style="width:${pct.toFixed(1)}%${barColor ? ';background:' + barColor : ''}"></div></div>
        <div class="limit-remaining"><span>${t('Preostalo do limita')}:</span><span>${fmtRSD(left)}</span></div>
      </div>`;
  }).join('');
}

function fmtMillions(n) {
  return (n / 1_000_000).toFixed(0) + (language === 'sr' ? ' miliona' : ' million');
}
function fmtRSD(n) {
  return fmtDisplay(n) + ' RSD';
}

function getMonthlyRSD() {
  const yr = new Date().getFullYear();
  const months = new Array(12).fill(0);
  db.invoices.filter(i => i.year === yr).forEach(inv => {
    const d = inv.invoiceDate || '';
    let month = -1;
    if (d.includes('-')) month = parseInt(d.split('-')[1]) - 1;
    else if (d.includes('.')) month = parseInt(d.split('.')[1]) - 1;
    if (month >= 0 && month < 12) {
      months[month] += toRSD(invoiceTotal(inv), inv.currency || 'RSD');
    }
  });
  return months;
}

function renderChart() {
  const canvas = document.getElementById('revenue-chart');
  if (!canvas.offsetWidth) { requestAnimationFrame(renderChart); return; }
  const yr = new Date().getFullYear();
  const totalRSD = getTotalRSD(db.invoices.filter(i => i.year === yr));
  document.getElementById('chart-subtitle').textContent =
    `${t('Prihodi u trenutnoj godini')}: ${fmtRSD(totalRSD)}`;

  const data   = getMonthlyRSD();
  const maxVal = Math.max(...data, 1);
  const dpr    = window.devicePixelRatio || 1;
  const W      = canvas.offsetWidth  || 600;
  const H      = 220;
  canvas.width  = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width  = W + 'px';
  canvas.style.height = H + 'px';
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const pad = { top: 10, right: 20, bottom: 36, left: 64 };
  const gW  = W - pad.left - pad.right;
  const gH  = H - pad.top  - pad.bottom;

  // Y axis labels
  ctx.fillStyle   = '#5a5d70';
  ctx.font        = '10px -apple-system, sans-serif';
  ctx.textAlign   = 'right';
  const steps = 5;
  for (let i = 0; i <= steps; i++) {
    const val = maxVal * i / steps;
    const y   = pad.top + gH - (gH * i / steps);
    ctx.fillText(fmtK(val), pad.left - 8, y + 4);
    ctx.beginPath();
    ctx.strokeStyle = '#2a2b3a';
    ctx.lineWidth   = 1;
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + gW, y);
    ctx.stroke();
  }

  // X axis labels
  ctx.textAlign = 'center';
  const slotW = gW / (data.length - 1);
  Array.from({ length: 12 }, (_, i) => new Date(2020, i, 1).toLocaleString(locale, { month: "short" })).forEach((m, i) => {
    const x = pad.left + i * slotW;
    ctx.fillStyle = '#5a5d70';
    ctx.fillText(m, x, H - 8);
  });

  // Build points
  const pts = data.map((v, i) => ({
    x: pad.left + i * slotW,
    y: pad.top + gH - (gH * v / maxVal),
  }));

  // Gradient fill
  const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + gH);
  grad.addColorStop(0, 'rgba(124,92,252,0.35)');
  grad.addColorStop(1, 'rgba(124,92,252,0.02)');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    const cp1x = (pts[i-1].x + pts[i].x) / 2;
    ctx.bezierCurveTo(cp1x, pts[i-1].y, cp1x, pts[i].y, pts[i].x, pts[i].y);
  }
  ctx.lineTo(pts[pts.length-1].x, pad.top + gH);
  ctx.lineTo(pts[0].x, pad.top + gH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    const cp1x = (pts[i-1].x + pts[i].x) / 2;
    ctx.bezierCurveTo(cp1x, pts[i-1].y, cp1x, pts[i].y, pts[i].x, pts[i].y);
  }
  ctx.strokeStyle = '#7c5cfc';
  ctx.lineWidth   = 2;
  ctx.stroke();

  // Data point circles
  const now = new Date().getMonth();
  pts.forEach((p, i) => {
    if (data[i] > 0 || i === now) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle   = '#7c5cfc';
      ctx.strokeStyle = '#111218';
      ctx.lineWidth   = 2;
      ctx.fill();
      ctx.stroke();
    }
  });

  // Dashed vertical for current month
  const cx = pts[now].x;
  ctx.beginPath();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#3a3b50';
  ctx.lineWidth   = 1;
  ctx.moveTo(cx, pad.top);
  ctx.lineTo(cx, pad.top + gH);
  ctx.stroke();
  ctx.setLineDash([]);
}

function fmtK(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2).replace('.', language === 'sr' ? ',' : '.') + 'M';
  if (n >= 1000)      return (n / 1000).toFixed(2).replace('.', language === 'sr' ? ',' : '.') + 'K';
  return fmtDisplay(n);
}

function renderRecentClients() {
  const sorted = [...db.invoices].sort((a, b) => (b.invoiceDate || '').localeCompare(a.invoiceDate || '')).slice(0, 6);
  const el = document.getElementById('recent-clients');
  if (!sorted.length) { el.innerHTML = `<div class="empty-state" style="padding:20px 0">${t('Nema faktura')}</div>`; return; }

  el.innerHTML = sorted.map(inv => {
    const c = db.clients.find(x => x.id === inv.clientId);
    return `<div class="recent-client-item">
      <div class="recent-client-name">${esc(c?.name || '—')}</div>
      <div class="recent-client-date">${t('Izdata')}: ${formatDateDisplay(inv.invoiceDate)} ${inv.status === 'paid' ? '✓' : ''}</div>
    </div>`;
  }).join('');
}

/* ── Invoice List ───────────────────────────────────────────────────────── */

function bindListFilters() {
  ['search','f-status','f-currency','f-year'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.addEventListener('input', renderList); el.addEventListener('change', renderList); }
  });
  document.querySelectorAll('#invoice-table th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      if (sortCol === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortCol = col; sortDir = 'asc'; }
      renderList();
    });
  });
  const ca = document.getElementById('check-all');
  if (ca) ca.addEventListener('change', e => {
    document.querySelectorAll('#invoice-tbody input[type=checkbox]').forEach(cb => { cb.checked = e.target.checked; });
  });
  document.getElementById('btn-close-preview').addEventListener('click', closeSplit);
}

function fillYearFilter() {
  const sel = document.getElementById('f-year');
  if (!sel) return;
  const yr = new Date().getFullYear();
  sel.innerHTML = `<option value="">${t('Sve')}</option>`;
  for (let y = yr; y >= yr - 5; y--) {
    sel.innerHTML += `<option value="${y}" ${y === yr ? 'selected' : ''}>${y}</option>`;
  }
}

function getFilteredInvoices() {
  const q   = (document.getElementById('search')?.value || '').toLowerCase();
  const st  = document.getElementById('f-status')?.value   || '';
  const cur = document.getElementById('f-currency')?.value || '';
  const yr  = document.getElementById('f-year')?.value     || '';

  let list = db.invoices.map(inv => {
    const client = db.clients.find(c => c.id === inv.clientId) || {};
    return { ...inv, clientName: client.name || '—' };
  });

  if (q)   list = list.filter(i => i.clientName.toLowerCase().includes(q) || String(i.prefix).toLowerCase().includes(q) || String(i.number).includes(q));
  if (st)  list = list.filter(i => i.status === st);
  if (cur) list = list.filter(i => i.currency === cur);
  if (yr)  list = list.filter(i => String(i.year) === yr);

  list.sort((a, b) => {
    let av, bv;
    switch (sortCol) {
      case 'name':   av = a.clientName; bv = b.clientName; break;
      case 'prefix': av = a.prefix;     bv = b.prefix;     break;
      case 'number': av = a.number;     bv = b.number;     break;
      case 'amount': av = invoiceTotal(a); bv = invoiceTotal(b); break;
      default:       av = a.invoiceDate || ''; bv = b.invoiceDate || ''; break;
    }
    if (av < bv) return sortDir === 'asc' ? -1 : 1;
    if (av > bv) return sortDir === 'asc' ?  1 : -1;
    return 0;
  });
  return list;
}

function invoiceTotal(inv) {
  return (inv.items || []).reduce((s, it) => s + it.quantity * it.price * (1 - (it.discount || 0) / 100), 0);
}

function renderList() {
  closeSplit();
  const list = getFilteredInvoices();
  const tbody = document.getElementById('invoice-tbody');
  const countEl = document.getElementById('table-count');
  if (countEl) countEl.textContent = `${t('Fakture')}: ${list.length}`;

  document.querySelectorAll('#invoice-table th.sortable').forEach(th => {
    th.classList.remove('sorted-asc','sorted-desc');
    if (th.dataset.col === sortCol) th.classList.add('sorted-' + sortDir);
  });

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state">${t('Nema faktura')}</div></td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(inv => {
    const total = invoiceTotal(inv);
    const badge = statusBadge(inv.status);
    const num   = `${inv.number}/${inv.year}`;
    return `<tr data-id="${inv.id}">
      <td><input type="checkbox" data-id="${inv.id}" /></td>
      <td style="font-weight:500">${esc(inv.clientName)}</td>
      <td>${esc(inv.prefix || '')}</td>
      <td>${num}</td>
      <td>${formatDateDisplay(inv.invoiceDate)}</td>
      <td>${fmtDisplay(total)} ${inv.currency || ''}</td>
      <td>${badge}</td>
      <td><button class="three-dot-btn" data-id="${inv.id}">⋯</button></td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('tr[data-id]').forEach(tr => {
    tr.addEventListener('click', e => {
      if (e.target.type === 'checkbox' || e.target.classList.contains('three-dot-btn')) return;
      openSplitPreview(tr.dataset.id);
    });
  });

  tbody.querySelectorAll('.three-dot-btn').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showCtxMenu(btn.dataset.id, e); });
  });
}

function formatDateDisplay(dateStr) {
  if (!dateStr) return '—';
  if (dateStr.includes('-')) {
    const [y, m, d] = dateStr.split('-');
    return language === "sr" ? `${d}.${m}.${y}.` : `${d}/${m}/${y}`;
  }
  return dateStr;
}

function statusBadge(status) {
  const map = { draft: ['badge-draft',t('Nacrt')], issued: ['badge-issued',t('Izdata')], paid: ['badge-paid',t('Naplaćeno')] };
  const [cls, label] = map[status] || map['draft'];
  return `<span class="badge ${cls}">${label}</span>`;
}

function fmtDisplay(n) {
  return Number(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ── Split Preview View ─────────────────────────────────────────────────── */

function openSplitPreview(invoiceId) {
  previewInvoiceId = invoiceId;
  const filtered = getFilteredInvoices();

  document.getElementById('mode-full').classList.add('hidden');
  document.getElementById('mode-split').classList.remove('hidden');

  // Render compact list
  const list = document.getElementById('split-invoice-list');
  list.innerHTML = filtered.map(inv => {
    const total = invoiceTotal(inv);
    return `<div class="split-invoice-card ${inv.id === invoiceId ? 'active' : ''}" data-id="${inv.id}">
      <div class="sic-top">
        <span class="sic-name">${esc(inv.clientName)}</span>
        ${statusBadge(inv.status)}
      </div>
      <div class="sic-num">${esc(inv.prefix)}${inv.number}/${inv.year}</div>
      <div class="sic-bottom">
        <span class="sic-amount">${fmtDisplay(total)} ${inv.currency || ''}</span>
        <span style="font-size:11px;color:var(--text3)">${formatDateDisplay(inv.invoiceDate)}</span>
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('.split-invoice-card').forEach(card => {
    card.addEventListener('click', () => {
      previewInvoiceId = card.dataset.id;
      list.querySelectorAll('.split-invoice-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      renderPreviewPane(card.dataset.id);
    });
  });

  renderPreviewPane(invoiceId);
}

function closeSplit() {
  document.getElementById('mode-full').classList.remove('hidden');
  document.getElementById('mode-split').classList.add('hidden');
  previewInvoiceId = null;
}

function renderPreviewPane(invoiceId) {
  const inv    = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return;
  const client = db.clients.find(c => c.id === inv.clientId) || {};
  const my     = db.myInfo;

  // Action buttons
  document.getElementById('preview-actions').innerHTML = `
    <button class="btn-action success-btn" onclick="markPaid('${inv.id}')">${t('✓ Unesi uplatu')}</button>
    <button class="btn-action" onclick="openForm('${inv.id}')">${t('✏️ Izmeni')}</button>
    <button class="btn-action" onclick="duplicateInvoice('${inv.id}')">${t('📋 Kopiraj')}</button>
    <button class="btn-action" onclick="exportPDF('${inv.id}')">📄 PDF</button>
    <button class="btn-action danger" onclick="deleteFromPreview('${inv.id}')">${t('🗑 Obriši')}</button>
  `;

  // Render invoice HTML preview
  document.getElementById('invoice-preview-pane').innerHTML = invoiceHTML({ ...inv, client }, my, language, t);
}

async function markPaid(id) {
  const inv = db.invoices.find(i => i.id === id);
  if (!inv) return;
  inv.status = 'paid';
  await window.api.updateStatus(id, 'paid');
  renderPreviewPane(id);
  // refresh compact list badge
  document.querySelectorAll(`.split-invoice-card[data-id="${id}"] .badge`).forEach(el => {
    el.outerHTML = statusBadge('paid');
  });
  toast(t('Status: Naplaćeno ✓'), 'success');
}

async function duplicateInvoice(id) {
  const src = db.invoices.find(i => i.id === id);
  if (!src) return;
  const prefix = src.prefix;
  const newNum = nextNumber(prefix);
  const newInv = { ...JSON.parse(JSON.stringify(src)), id: uid(), number: newNum,
    invoiceDate: todayStr(), tradingDate: todayStr(), status: 'draft',
    identificationNumber: null };
  newInv.identificationNumber = await makeIdentificationNumber(newInv);
  await window.api.saveInvoice(newInv);
  db.invoices.unshift(newInv);
  openForm(newInv.id);
  toast(t('Faktura kopirana — uredite i sačuvajte.'));
}

async function deleteFromPreview(id) {
  const inv = db.invoices.find(i => i.id === id);
  if (!inv) return;
  showConfirm(`${t('Obrisati fakturu')} ${esc(inv.prefix)}${inv.number}/${inv.year}?`, async () => {
    await window.api.deleteInvoice(id);
    db.invoices = db.invoices.filter(i => i.id !== id);
    closeSplit();
    renderList();
    toast(t('Faktura obrisana.'));
  });
}

/* ── Context Menu ───────────────────────────────────────────────────────── */

function bindContextMenu() {
  document.getElementById('ctx-note').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) openNoteModal(ctxInvoiceId); });
  document.getElementById('ctx-edit').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) openForm(ctxInvoiceId); });
  document.getElementById('ctx-print').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) printInvoice(ctxInvoiceId); });
  document.getElementById('ctx-pdf').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) exportPDF(ctxInvoiceId); });
  document.getElementById('ctx-copy').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) duplicateInvoice(ctxInvoiceId); });
  document.getElementById('ctx-send').addEventListener('click', () => { hideCtxMenu(); toast(t('Email integracija nije dostupna.'), 'error'); });
  document.getElementById('ctx-paid').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) markPaidById(ctxInvoiceId); });
  document.getElementById('ctx-remind').addEventListener('click', () => { hideCtxMenu(); toast(t('Podsetnici nisu dostupni u ovoj verziji.')); });
  document.getElementById('ctx-storno').addEventListener('click', () => { hideCtxMenu(); if (ctxInvoiceId) stornoInvoice(ctxInvoiceId); });
  document.getElementById('ctx-delete').addEventListener('click', () => {
    hideCtxMenu();
    if (!ctxInvoiceId) return;
    const inv = db.invoices.find(i => i.id === ctxInvoiceId);
    if (!inv) return;
    showConfirm(`${t('Obrisati fakturu')} ${esc(inv.prefix)}${inv.number}/${inv.year}?`, async () => {
      await window.api.deleteInvoice(inv.id);
      db.invoices = db.invoices.filter(i => i.id !== inv.id);
      renderList();
      toast(t('Faktura obrisana.'));
    });
  });
  document.addEventListener('click', hideCtxMenu);
}

function showCtxMenu(invoiceId, e) {
  ctxInvoiceId = invoiceId;
  const menu = document.getElementById('ctx-menu');
  menu.classList.remove('hidden');
  const menuH = 420; // approx height with 11 items
  const x = Math.min(e.clientX, window.innerWidth  - 210);
  const y = Math.min(e.clientY, window.innerHeight - menuH);
  menu.style.left = x + 'px'; menu.style.top = Math.max(4, y) + 'px';
  e.stopPropagation();
}
function hideCtxMenu() { document.getElementById('ctx-menu').classList.add('hidden'); }

async function cycleStatus(id) {
  const inv = db.invoices.find(i => i.id === id);
  if (!inv) return;
  const next = { draft: 'issued', issued: 'paid', paid: 'draft' };
  inv.status = next[inv.status] || 'issued';
  await window.api.updateStatus(id, inv.status);
  renderList();
  toast(t('Status ažuriran.'));
}

async function markPaidById(id) {
  const inv = db.invoices.find(i => i.id === id);
  if (!inv || inv.status === 'paid') { toast(t('Faktura je već naplaćena.')); return; }
  inv.status = 'paid';
  await window.api.updateStatus(id, 'paid');
  renderList();
  toast(t('Uplaćeno! ✓'), 'success');
}

async function printInvoice(invoiceId) {
  const inv    = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return;
  const client = db.clients.find(c => c.id === inv.clientId) || {};
  const result = await window.api.printInvoice({ ...inv, client, language });
  if (!result.ok) toast(t('Greška pri štampanju.'), 'error');
}

function openNoteModal(invoiceId) {
  const inv = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return;
  document.getElementById('mn-id').value   = invoiceId;
  document.getElementById('mn-note').value = inv.comment || '';
  openModal('modal-note');
}

async function stornoInvoice(id) {
  const src = db.invoices.find(i => i.id === id);
  if (!src) return;
  showConfirm(`${t('Stornirati fakturu')} ${src.prefix}${src.number}/${src.year}?`, async () => {
    const newNum = nextNumber(src.prefix);
    const storno = {
      ...JSON.parse(JSON.stringify(src)),
      id: uid(),
      number: newNum,
      invoiceDate: todayStr(),
      tradingDate: todayStr(),
      status: 'issued',
      items: src.items.map(it => ({ ...it, price: -Math.abs(it.price) })),
      comment: `${t('Storno fakture')} ${src.prefix}${src.number}/${src.year}. ${src.comment || ''}`.trim(),
      identificationNumber: null,
    };
    storno.identificationNumber = await makeIdentificationNumber(storno);
    await window.api.saveInvoice(storno);
    db.invoices.unshift(storno);
    renderList();
    toast(`${t('Storno')} ${src.prefix}${newNum}/${new Date().getFullYear()} ${t('kreirana.')}`, 'success');
  });
}

/* ── Limit Popup ────────────────────────────────────────────────────────── */

function bindLimitPopup() {
  const btn   = document.getElementById('btn-limit-popup');
  const popup = document.getElementById('limit-popup');
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (popup.classList.contains('hidden')) {
      renderLimitPopup();
      popup.classList.remove('hidden');
    } else {
      popup.classList.add('hidden');
    }
  });
  popup.addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', () => popup.classList.add('hidden'));
}

function renderLimitPopup() {
  const yr  = new Date().getFullYear();
  const inv = db.invoices.filter(i => i.year === yr && !i.excludeFromLimit);
  const totalRSD = getTotalRSD(inv);
  const paidRSD  = getPaidRSD(inv);
  const limit    = 6_000_000;
  const pct      = Math.min(100, totalRSD / limit * 100);
  const left     = Math.max(0, limit - totalRSD);
  const barColor = pct > 90 ? '#ef4444' : pct > 70 ? '#f59e0b' : '#7c5cfc';

  document.getElementById('limit-popup').innerHTML = `
    <div class="lp-title">${t('Paušalni limit')} ${yr}</div>
    <div class="lp-amount">${fmtRSD(totalRSD)}</div>
    <div class="lp-progress"><div class="lp-bar" style="width:${pct.toFixed(1)}%;background:${barColor}"></div></div>
    <div class="lp-footer">
      <span style="color:var(--text3)">${t('Preostalo')}:</span>
      <span>${fmtRSD(left)}</span>
    </div>
    <div class="lp-footer" style="margin-top:2px">
      <span style="color:var(--text3)">${t('Naplaćeno')}:</span>
      <span>${fmtRSD(paidRSD)}</span>
    </div>
    <div class="lp-note">${t('Limit za paušalce: 6.000.000 RSD · PDV prag: 8.000.000 RSD')}</div>
  `;
}

/* ── PDF Export ─────────────────────────────────────────────────────────── */

async function exportPDF(invoiceId) {
  const inv    = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return;
  const client = db.clients.find(c => c.id === inv.clientId) || {};
  const result = await window.api.exportPDF({ ...inv, client, language });
  if (result.ok) toast(t('PDF sačuvan!'), 'success');
  else if (!result.canceled) toast(t('Greška pri izvozu PDF-a.'), 'error');
}

/* ── Invoice Form ───────────────────────────────────────────────────────── */

function openForm(invoiceId) {
  editingInvoiceId  = invoiceId;
  selectedClientId   = null;
  formItems          = [];

  const inv  = invoiceId ? db.invoices.find(i => i.id === invoiceId) : null;
  const isNew = !inv;

  document.getElementById('form-breadcrumb').textContent = isNew ? t('Fakturisanje / Nova Faktura') : t('Fakturisanje / Izmeni Fakturu');
  document.getElementById('form-title').textContent      = isNew ? t('Nova Faktura') : `${t('Faktura')} ${esc(inv.prefix)}${inv.number}/${inv.year}`;

  const today = todayStr();
  document.getElementById('f-invoice-date').value  = inv?.invoiceDate  || today;
  document.getElementById('f-trading-date').value  = inv?.tradingDate  || today;
  document.getElementById('f-trading-place').value = inv?.tradingPlace || db.myInfo.tradingPlace || '';
  document.getElementById('f-comment').value       = inv?.comment      || '';

  const prefix = inv?.prefix || 'INV';
  document.getElementById('f-prefix').value = prefix;
  document.getElementById('f-year-label').textContent = '/' + (inv?.year || new Date().getFullYear());
  document.getElementById('f-number').value = inv?.number ?? nextNumber(prefix);

  const cur = inv?.currency || 'USD';
  document.getElementById('f-currency-form').value = cur;
  updateInlineTotalLabel(cur);

  populateBankSelect(inv?.bankAccountId);
  formItems = inv ? JSON.parse(JSON.stringify(inv.items || [])) : [newItem()];
  renderItems();

  document.getElementById('client-search').value = '';
  if (inv?.clientId) selectClient(inv.clientId);
  renderClientCards();
  renderMyInfoPreview();
  renderClientPreview();

  document.getElementById('f-exclude-limit').checked = inv?.excludeFromLimit || false;
  document.getElementById('f-exclude-kpo').checked   = inv?.excludeFromKPO   || false;

  const status = inv?.status || 'issued';
  document.querySelectorAll('[name=inv-status]').forEach(r => { r.checked = r.value === status; });

  updateMetaLabel();
  hideCtxMenu();
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('view-form').classList.add('active');
  document.getElementById('main').scrollTop = 0;
}

function nextNumber(prefix) {
  const yr   = new Date().getFullYear();
  const same = db.invoices.filter(i => i.prefix === prefix && i.year === yr);
  if (!same.length) return 1;
  return Math.max(...same.map(i => i.number)) + 1;
}

function todayStr() { return new Date().toISOString().split('T')[0]; }
function newItem()  { return { service: '', unit: t('Komad'), quantity: 1, price: 0, discount: 0, description: '' }; }

/* ── Client Selection ───────────────────────────────────────────────────── */

function renderClientCards() {
  const q = (document.getElementById('client-search')?.value || '').trim().toLowerCase();
  const container = document.getElementById('client-cards');
  const filtered  = db.clients.filter(c => [c.name, c.vat].some(value => String(value || '').toLowerCase().includes(q)))
    .sort((a,b) => Number(b.id === selectedClientId) - Number(a.id === selectedClientId));

  if (!filtered.length) {
    container.innerHTML = `<button class="company-create" type="button">
      ${q ? t('Nema rezultata') + ' · ' + t('+ Dodaj klijenta') : '+ ' + t('Dodaj prvu firmu')}
    </button>`;
    container.firstElementChild.onclick = () => openPanelClient(null);
    return;
  }

  container.innerHTML = filtered.map(c => `
    <div class="client-card ${c.id === selectedClientId ? 'selected' : ''}" data-id="${c.id}">
      <div class="client-avatar">${esc(c.name[0].toUpperCase())}</div>
      <div class="client-card-info">
        <div class="client-card-name">${esc(c.name)}</div>
        <div class="client-card-vat">${t('Poreski broj')}: ${esc(c.vat || '—')}</div>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.client-card').forEach(card => {
    card.addEventListener('click', () => {
      const clicked = card.dataset.id;
      if (selectedClientId === clicked) {
        selectedClientId = null;
        renderClientCards();
        renderClientPreview();
      } else {
        selectedClientId = clicked;
        renderClientCards();
        renderClientPreview();
        // Only auto-adapt fields when creating a new invoice
        if (!editingInvoiceId) adaptFieldsForClient(clicked);
      }
    });
  });
}

function selectClient(id) { selectedClientId = id; }

function adaptFieldsForClient(clientId) {
  // Find this client's most recent invoice (highest year, then highest number)
  const history = db.invoices
    .filter(i => i.clientId === clientId)
    .sort((a, b) => b.year !== a.year ? b.year - a.year : b.number - a.number);

  if (!history.length) {
    const company = db.clients.find(c => c.id === clientId);
    if (company?.currency) {
      document.getElementById('f-currency-form').value = company.currency;
      updateInlineTotalLabel(company.currency);
    }
    return;
  }

  const last   = history[0];
  const prefix = last.prefix;
  const yr     = new Date().getFullYear();

  document.getElementById('f-prefix').value        = prefix;
  document.getElementById('f-number').value        = nextNumber(prefix);
  document.getElementById('f-year-label').textContent = '/' + yr;

  if (last.currency) {
    document.getElementById('f-currency-form').value = last.currency;
    updateInlineTotalLabel(last.currency);
  }

  if (last.bankAccountId) {
    const bankSel = document.getElementById('f-bank');
    if (bankSel.querySelector(`option[value="${last.bankAccountId}"]`)) {
      bankSel.value = last.bankAccountId;
    }
  }

  updateMetaLabel();
}

function renderClientPreview() {
  const c  = db.clients.find(x => x.id === selectedClientId);
  const el = document.getElementById('client-info-preview');
  el.classList.toggle('muted', !c);
  if (!c) { el.innerHTML = `<span>${t('Primalac')}: -</span><span>${t('Grad')}: -</span><span>${t('Adresa')}: -</span><span>${t('Država')}: -</span>`; return; }
  el.innerHTML = `
    <span>${t('Primalac')}: <strong>${esc(c.name)}</strong></span>
    <span>${t('Grad')}: ${esc(c.city || '—')}</span>
    <span>${t('Adresa')}: ${esc(c.address || '—')}</span>
    <span>${t('Država')}: ${esc(c.country || '—')}</span>
    ${c.vat ? `<span>${t('PIB')}: ${esc(c.vat)}</span>` : ''}
  `;
}

function renderMyInfoPreview() {
  const m  = db.myInfo;
  const el = document.getElementById('my-info-preview');
  el.innerHTML = `
    <span>${esc(m.businessName || '')}</span>
    <span>${esc(m.address || '')}</span>
    <span>${esc(m.city || '')}</span>
    <span>${esc(m.email || '')}</span>
    <span>${t('PIB')}: ${esc(m.pib || '')}</span>
    <span>${t('MB')}: ${esc(m.mb || '')}</span>
    ${m.iban ? `<span>IBAN: ${esc(m.iban)}</span>` : ''}
    ${m.swift ? `<span>SWIFT: ${esc(m.swift)}</span>` : ''}
  `;
}

/* ── Form Items ─────────────────────────────────────────────────────────── */

function renderItems() {
  const tbody = document.getElementById('items-tbody');
  tbody.innerHTML = formItems.map((it, i) => `
    <tr data-index="${i}">
      <td><input type="text"   class="it-service"  value="${esc(it.service)}"  placeholder="${t('Naziv usluge')}" /></td>
      <td><input type="text"   class="it-unit"     value="${esc(it.unit)}"     placeholder="${t('Komad')}" /></td>
      <td><input type="number" class="it-qty"      value="${it.quantity}"  min="0" step="0.01" style="text-align:right" /></td>
      <td><input type="number" class="it-price"    value="${it.price}"    min="0" step="0.01" style="text-align:right" /></td>
      <td><input type="number" class="it-discount" value="${it.discount}" min="0" max="100" step="0.01" style="text-align:right" /></td>
      <td class="item-total" id="it-total-${i}">${fmtDisplay(calcLineTotal(it))}</td>
      <td><button class="btn-remove-item" data-index="${i}" title="${t('Ukloni')}">×</button></td>
    </tr>
  `).join('');

  renderDescriptions();

  tbody.querySelectorAll('tr').forEach(tr => {
    const i = parseInt(tr.dataset.index);
    tr.querySelector('.it-service').addEventListener('input',  e => { formItems[i].service  = e.target.value; updateDescLabel(i); });
    tr.querySelector('.it-unit').addEventListener('input',     e => { formItems[i].unit     = e.target.value; });
    tr.querySelector('.it-qty').addEventListener('input',      e => { formItems[i].quantity = parseFloat(e.target.value)||0; refreshLineTotal(i); calcTotals(); });
    tr.querySelector('.it-price').addEventListener('input',    e => { formItems[i].price    = parseFloat(e.target.value)||0; refreshLineTotal(i); calcTotals(); });
    tr.querySelector('.it-discount').addEventListener('input', e => { formItems[i].discount = parseFloat(e.target.value)||0; refreshLineTotal(i); calcTotals(); });
    tr.querySelector('.btn-remove-item').addEventListener('click', () => { formItems.splice(i, 1); renderItems(); calcTotals(); });
  });

  calcTotals();
}

function renderDescriptions() {
  const area = document.getElementById('items-desc-area');
  area.innerHTML = formItems.map((it, i) => `
    <div class="item-desc-row" data-index="${i}">
      <label>${t('Opis')} ${formItems.length > 1 ? i + 1 : ''}:</label>
      <input type="text" value="${esc(it.description)}" placeholder="${t('Kratki opis...')}" />
    </div>
  `).join('');

  area.querySelectorAll('.item-desc-row').forEach(row => {
    const i = parseInt(row.dataset.index);
    row.querySelector('input').addEventListener('input', e => { formItems[i].description = e.target.value; });
  });
}

function updateDescLabel(i) {
  const row = document.querySelector(`#items-desc-area [data-index="${i}"] label`);
  if (row) row.textContent = `${t('Opis')} ${formItems[i].service ? '"' + formItems[i].service + '"' : i + 1}:`;
}

function calcLineTotal(it) { return it.quantity * it.price * (1 - (it.discount || 0) / 100); }

function refreshLineTotal(i) {
  const el = document.getElementById(`it-total-${i}`);
  if (el) el.textContent = fmtDisplay(calcLineTotal(formItems[i]));
}

function calcTotals() {
  const subtotal = formItems.reduce((s, it) => s + it.quantity * it.price, 0);
  const discount = formItems.reduce((s, it) => s + it.quantity * it.price * (it.discount || 0) / 100, 0);
  const total    = subtotal - discount;
  document.getElementById('total-subtotal').textContent = fmtDisplay(subtotal);
  document.getElementById('total-discount').textContent = fmtDisplay(discount);
  document.getElementById('total-final').textContent    = fmtDisplay(total);
  document.getElementById('inline-total-val').textContent = fmtDisplay(total);
}

function updateInlineTotalLabel(cur) {
  const el = document.getElementById('inline-total-label');
  if (el) el.textContent = `${t('Ukupno za uplatu')} (${cur}):`;
}

/* ── Form Events ────────────────────────────────────────────────────────── */

function bindFormEvents() {
  document.getElementById('btn-add-item').addEventListener('click', () => { formItems.push(newItem()); renderItems(); });
  document.getElementById('btn-save').addEventListener('click', saveInvoice);
  document.getElementById('btn-export-pdf').addEventListener('click', () => {
    if (editingInvoiceId) exportPDF(editingInvoiceId);
    else toast(t('Sačuvaj fakturu pre izvoza.'), 'error');
  });
  document.getElementById('f-prefix').addEventListener('input', e => {
    if (!editingInvoiceId) document.getElementById('f-number').value = nextNumber(e.target.value.trim());
    updateMetaLabel();
  });
  document.getElementById('f-number').addEventListener('input', updateMetaLabel);
  document.getElementById('f-currency-form').addEventListener('change', e => updateInlineTotalLabel(e.target.value));
  document.getElementById('client-search').addEventListener('input', () => renderClientCards());
  document.getElementById('btn-add-client').addEventListener('click', () => openPanelClient(null));
}

function updateMetaLabel() {
  const prefix = document.getElementById('f-prefix').value.trim() || 'INV';
  const num    = document.getElementById('f-number').value || '1';
  const yr     = new Date().getFullYear();
  document.getElementById('meta-invoice-label').textContent = `${t('Faktura')}: ${prefix} ${num}/${yr}`;
}

function populateBankSelect(selectedId) {
  const sel = document.getElementById('f-bank');
  sel.innerHTML = `<option value="">${t('Izaberi račun')}</option>` +
    db.bankAccounts.map(b => `<option value="${b.id}" ${b.id === selectedId ? 'selected' : ''}>${esc(b.bank)} | ${b.currency}</option>`).join('');
}

async function saveInvoice() {
  const prefix = document.getElementById('f-prefix').value.trim();
  const number = parseInt(document.getElementById('f-number').value) || 1;
  const year   = new Date().getFullYear();
  const status = document.querySelector('[name=inv-status]:checked')?.value || 'issued';

  if (!prefix)          { toast(t('Unesi prefiks.'), 'error'); return; }
  if (!selectedClientId) { toast(t('Izaberi klijenta.'), 'error'); return; }

  const id = editingInvoiceId || uid();
  const existing = editingInvoiceId ? db.invoices.find(i => i.id === editingInvoiceId) : null;
  const invoice = {
    id, prefix, number, year, status,
    invoiceDate:      document.getElementById('f-invoice-date').value,
    tradingDate:      document.getElementById('f-trading-date').value,
    tradingPlace:     document.getElementById('f-trading-place').value,
    clientId:         selectedClientId,
    bankAccountId:    document.getElementById('f-bank').value || null,
    currency:         document.getElementById('f-currency-form').value,
    comment:          document.getElementById('f-comment').value,
    excludeFromLimit: document.getElementById('f-exclude-limit').checked,
    excludeFromKPO:   document.getElementById('f-exclude-kpo').checked,
    items:            formItems,
    identificationNumber: existing?.identificationNumber || null,
  };
  if (!invoice.identificationNumber) {
    invoice.identificationNumber = await makeIdentificationNumber(invoice);
  }

  await window.api.saveInvoice(invoice);
  const idx = db.invoices.findIndex(i => i.id === id);
  if (idx >= 0) db.invoices[idx] = invoice; else db.invoices.unshift(invoice);
  editingInvoiceId = id;

  document.getElementById('form-title').textContent = `${t('Faktura')} ${prefix}${number}/${year}`;
  document.getElementById('form-breadcrumb').textContent = t('Fakturisanje / Izmeni Fakturu');
  toast(t('Faktura sačuvana!'), 'success');
}

/* ── Settings ───────────────────────────────────────────────────────────── */

function bindSettingsEvents() {
  document.getElementById('btn-save-info').addEventListener('click', saveMyInfo);
  document.getElementById('btn-save-rates').addEventListener('click', saveRates);
  document.getElementById('btn-add-bank').addEventListener('click', () => openBankModal(null));
  document.getElementById('btn-add-client-settings').addEventListener('click', () => openPanelClient(null));
}

function renderSettings() {
  const m = db.myInfo;
  ['businessName','address','city','pib','mb','email','iban','swift','tradingPlace'].forEach(k => {
    const el = document.getElementById('s-' + k);
    if (el) el.value = m[k] || '';
  });
  ['USD','EUR','GBP'].forEach(c => {
    const el = document.getElementById('r-' + c);
    if (el) el.value = (db.rates || {})[c] || '';
  });
  renderBankList();
  renderClientList();
}

async function saveMyInfo() {
  const keys = ['businessName','address','city','pib','mb','email','iban','swift','tradingPlace'];
  const info = {};
  keys.forEach(k => { info[k] = document.getElementById('s-' + k).value; });
  await window.api.updateMyInfo(info);
  db.myInfo = info;
  toast(t('Podaci sačuvani!'), 'success');
}

async function saveRates() {
  const rates = { RSD: 1.0 };
  ['USD','EUR','GBP'].forEach(c => {
    rates[c] = parseFloat(document.getElementById('r-' + c).value) || 0;
  });
  await window.api.updateRates(rates);
  db.rates = rates;
  toast(t('Kurs sačuvan!'), 'success');
}

function renderBankList() {
  const el = document.getElementById('bank-list');
  if (!db.bankAccounts.length) { el.innerHTML = `<div class="empty-state" style="padding:20px">${t('Nema računa')}</div>`; return; }
  el.innerHTML = db.bankAccounts.map(b => `
    <div class="item-row">
      <div class="item-row-info">
        <div class="item-row-name">${esc(b.bank)}</div>
        <div class="item-row-sub">${b.currency}${b.iban ? ' · ' + b.iban : ''}${b.swift ? ' · ' + b.swift : ''}</div>
      </div>
      <div class="item-row-actions">
        <button class="btn-icon" onclick="openBankModal('${b.id}')">✏️</button>
        <button class="btn-icon danger" onclick="confirmDeleteBank('${b.id}')">🗑</button>
      </div>
    </div>
  `).join('');
}

function renderClientList() {
  const el = document.getElementById('client-list');
  if (!db.clients.length) { el.innerHTML = `<div class="empty-state" style="padding:20px">${t('Nema klijenata')}</div>`; return; }
  el.innerHTML = db.clients.map(c => `
    <div class="item-row">
      <div class="item-row-info">
        <div class="item-row-name">${esc(c.name)}</div>
        <div class="item-row-sub">${esc([c.city, c.country].filter(Boolean).join(', '))}${c.vat ? ' · ' + t('PIB') + ': ' + esc(c.vat) : ''}</div>
      </div>
      <div class="item-row-actions">
        <button class="btn-icon" onclick="openPanelClient('${c.id}')">✏️</button>
        <button class="btn-icon danger" onclick="confirmDeleteClient('${c.id}')">🗑</button>
      </div>
    </div>
  `).join('');
}

/* ── Slide-in Client Panel ──────────────────────────────────────────────── */

function bindPanelClient() {
  document.getElementById('client-search').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const cards = document.querySelectorAll('#client-cards .client-card');
    if (!cards.length) openPanelClient(null);
    else if (cards.length === 1 && !cards[0].classList.contains('selected')) cards[0].click();
  });
  document.getElementById('panel-client').addEventListener('keydown', e => {
    if (e.key === 'Escape') closePanelClient();
    if (e.key === 'Enter' && e.target.type === 'text' && !e.isComposing) savePanelClient();
  });
  document.getElementById('btn-panel-save-client').addEventListener('click', savePanelClient);
}

function openPanelClient(id) {
  const inForm = document.getElementById('view-form').classList.contains('active');
  const search = inForm ? document.getElementById('client-search').value.trim() : '';
  document.getElementById('company-extra').open = false;
  document.querySelector('#panel-client .panel-body').scrollTop = 0;
  document.getElementById('btn-panel-save-client').textContent = inForm ? t('Sačuvaj i izaberi') : t('Sačuvaj');
  const c = id ? db.clients.find(x => x.id === id) : null;
  document.getElementById('pc-id').value       = c?.id       || '';
  document.getElementById('pc-name').value     = c?.name || search;
  document.getElementById('pc-vat').value      = c?.vat      || '';
  document.getElementById('pc-mb').value       = c?.mb       || '';
  document.getElementById('pc-id-card').value  = c?.idCard   || '';
  document.getElementById('pc-passport').value = c?.passport || '';
  document.getElementById('pc-phone').value    = c?.phone    || '';
  document.getElementById('pc-email').value    = c?.clientEmail || '';
  document.getElementById('pc-trading').value  = c?.tradingPlace || '';
  document.getElementById('pc-address').value  = c?.address  || '';
  document.getElementById('pc-city').value     = c?.city     || '';
  document.getElementById('pc-country').value  = c?.country  || '';
  document.getElementById('pc-currency').value = c?.currency || (inForm ? document.getElementById('f-currency-form').value : 'USD');

  const type = c?.type || 'foreign';
  document.getElementById('ct-domestic').checked = type === 'domestic';
  document.getElementById('ct-foreign').checked  = type === 'foreign';

  document.getElementById('panel-client-title').textContent = c ? t('Izmeni klijenta') : t('Dodaj klijenta');
  document.getElementById('panel-overlay').classList.remove('hidden');
  document.getElementById('panel-client').classList.add('panel-visible');
  document.getElementById('pc-name').focus();
  document.getElementById('pc-name').select();
}

function closePanelClient() {
  document.getElementById('panel-client').classList.remove('panel-visible');
  document.getElementById('panel-overlay').classList.add('hidden');
}

async function savePanelClient() {
  const id   = document.getElementById('pc-id').value || uid();
  const name = document.getElementById('pc-name').value.trim();
  if (!name) { toast(t('Unesi naziv klijenta.'), 'error'); return; }

  const client = {
    id, name,
    type:         document.querySelector('[name=client-type]:checked')?.value || 'foreign',
    vat:          document.getElementById('pc-vat').value,
    mb:           document.getElementById('pc-mb').value,
    idCard:       document.getElementById('pc-id-card').value,
    passport:     document.getElementById('pc-passport').value,
    phone:        document.getElementById('pc-phone').value,
    clientEmail:  document.getElementById('pc-email').value,
    tradingPlace: document.getElementById('pc-trading').value,
    address:      document.getElementById('pc-address').value,
    city:         document.getElementById('pc-city').value,
    country:      document.getElementById('pc-country').value,
    currency:     document.getElementById('pc-currency').value,
  };

  const submit = document.getElementById('btn-panel-save-client');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    await window.api.saveClient(client);
  } catch {
    toast(t('Čuvanje nije uspelo.'), 'error');
    return;
  } finally {
    submit.disabled = false;
  }
  const i = db.clients.findIndex(c => c.id === id);
  if (i >= 0) db.clients[i] = client; else db.clients.push(client);
  closePanelClient();
  toast(t('Klijent sačuvan!'), 'success');
  if (document.getElementById('view-form').classList.contains('active')) {
    document.getElementById('client-search').value = '';
    selectClient(id);
    if (!editingInvoiceId) adaptFieldsForClient(id);
    renderClientCards();
    renderClientPreview();
  }
  if (document.getElementById('view-settings').classList.contains('active')) renderClientList();
}

/* ── Bank Modal ─────────────────────────────────────────────────────────── */

function openBankModal(id) {
  const b = id ? db.bankAccounts.find(x => x.id === id) : null;
  document.getElementById('mb-id').value       = b?.id       || '';
  document.getElementById('mb-bank').value     = b?.bank     || '';
  document.getElementById('mb-currency').value = b?.currency || 'USD';
  document.getElementById('mb-iban').value     = b?.iban     || '';
  document.getElementById('mb-swift').value    = b?.swift    || '';
  document.getElementById('modal-bank-title').textContent = b ? t('Izmeni račun') : t('Dodaj račun');
  openModal('modal-bank');
}

function bindModals() {
  document.getElementById('btn-save-bank').addEventListener('click', async () => {
    const id   = document.getElementById('mb-id').value || uid();
    const bank = document.getElementById('mb-bank').value.trim();
    if (!bank) { toast(t('Unesi naziv banke.'), 'error'); return; }
    const account = { id, bank, currency: document.getElementById('mb-currency').value, iban: document.getElementById('mb-iban').value, swift: document.getElementById('mb-swift').value };
    await window.api.saveBank(account);
    const i = db.bankAccounts.findIndex(a => a.id === id);
    if (i >= 0) db.bankAccounts[i] = account; else db.bankAccounts.push(account);
    closeModal('modal-bank');
    toast(t('Račun sačuvan!'), 'success');
    renderBankList();
    if (document.getElementById('view-form').classList.contains('active')) populateBankSelect(document.getElementById('f-bank').value);
  });

  document.getElementById('btn-confirm-ok').addEventListener('click', () => {
    closeModal('modal-confirm');
    if (confirmCallback) { confirmCallback(); confirmCallback = null; }
  });

  document.getElementById('btn-save-note').addEventListener('click', async () => {
    const id   = document.getElementById('mn-id').value;
    const note = document.getElementById('mn-note').value;
    const inv  = db.invoices.find(i => i.id === id);
    if (!inv) return;
    inv.comment = note;
    await window.api.saveInvoice(inv);
    closeModal('modal-note');
    toast(t('Napomena sačuvana!'), 'success');
  });

  ['modal-bank','modal-confirm','modal-note'].forEach(id => {
    document.getElementById(id).addEventListener('click', e => { if (e.target.id === id) closeModal(id); });
  });
}

function confirmDeleteClient(id) {
  const c = db.clients.find(x => x.id === id);
  showConfirm(`${t('Obrisati klijenta')} "${c?.name}"?`, async () => {
    await window.api.deleteClient(id);
    db.clients = db.clients.filter(x => x.id !== id);
    renderClientList();
    toast(t('Klijent obrisan.'));
  });
}

function confirmDeleteBank(id) {
  const b = db.bankAccounts.find(x => x.id === id);
  showConfirm(`${t('Obrisati račun')} "${b?.bank}"?`, async () => {
    await window.api.deleteBank(id);
    db.bankAccounts = db.bankAccounts.filter(x => x.id !== id);
    renderBankList();
    toast(t('Račun obrisan.'));
  });
}

function openModal(id)  { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function showConfirm(message, cb) {
  document.getElementById('confirm-message').textContent = message;
  confirmCallback = cb;
  openModal('modal-confirm');
}

/* ── Toast ──────────────────────────────────────────────────────────────── */

let toastTimer;
function toast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className   = 'toast' + (type ? ' ' + type : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

/* ── Utilities ──────────────────────────────────────────────────────────── */

function uid() { return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

async function makeIdentificationNumber(inv) {
  const raw = `${esc(inv.prefix)}${inv.number}/${inv.year}|${inv.clientId}|${inv.invoiceDate}`;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ── Boot ───────────────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', init);
window.addEventListener('resize', () => {
  if (document.getElementById('view-home')?.classList.contains('active')) renderChart();
});
