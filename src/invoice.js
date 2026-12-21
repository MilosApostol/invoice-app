function invoiceHTML(inv, my, lang, t) {
  const escape = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const fmt = n => Number(n).toLocaleString(lang === 'sr' ? 'sr-Latn-RS' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const date = value => value ? new Date(value + 'T12:00:00').toLocaleDateString(lang === 'sr' ? 'sr-Latn-RS' : 'en-GB') : '';

  const items    = inv.items || [];
  const subtotal = items.reduce((s, it) => s + it.quantity * it.price, 0);
  const discount = items.reduce((s, it) => s + it.quantity * it.price * (it.discount || 0) / 100, 0);
  const total    = subtotal - discount;
  const num      = `${escape(inv.prefix)}${escape(inv.number)}/${escape(inv.year)}`;
  const idNum = inv.identificationNumber || '';
  const client   = inv.client || {};

  const rows = items.map(it => {
    const ls = it.quantity * it.price;
    const ld = ls * (it.discount || 0) / 100;
    return `
      <tr>
        <td class="td">${escape(it.service || '')}</td>
        <td class="td">${['Piece / Komad','Komad','Piece',''].includes(it.unit || '') ? t('Komad') : escape(it.unit)}</td>
        <td class="td r">${fmt(it.quantity)}</td>
        <td class="td r">${fmt(it.price)}</td>
        <td class="td r">${fmt(it.discount || 0)}</td>
        <td class="td r b">${fmt(ls - ld)}</td>
      </tr>
      ${it.description
        ? `<tr><td colspan="6" class="desc-row">${t('Opis')}: ${escape(it.description)}</td></tr>`
        : `<tr><td colspan="6" style="border-bottom:1px solid #ddd;padding:0;height:1px;"></td></tr>`}`;
  }).join('');

  return `<div class="inv-preview" style="overflow-wrap:anywhere">
<div class="hdr">
  <div class="inv-title">
    <h2>${t('Faktura')}:</h2>
    <h3>${num}</h3>
  </div>
  <div style="display:flex">
    <div class="dates">
      <div class="dc"><div class="lbl">${t('Datum fakture')}</div><div class="val">${date(inv.invoiceDate||'')}</div></div>
      <div class="dc"><div class="lbl">${t('Datum prometa')}</div><div class="val">${date(inv.tradingDate||'')}</div></div>
    </div>
    <div class="tp"><div class="lbl">${t('Mesto prometa')}</div><div>${escape(inv.tradingPlace||my.tradingPlace||'')}</div></div>
  </div>
</div>

<hr class="div">

<div class="parties">
  <div class="party">
    <div class="p-lbl">${t('Od')}:</div>
    <div class="p-name">${escape(my.businessName||'')}</div>
    <div class="p-info">
      ${escape(my.address||'')}<br>
      ${escape(my.city||'')}<br>
      ${t('PIB')}: ${escape(my.pib||'')}<br>
      ${t('MB')}: ${escape(my.mb||'')}<br>
      IBAN: ${escape(my.iban||'')}<br>
      SWIFT: ${escape(my.swift||'')}<br>
      E-mail: ${escape(my.email||'')}
    </div>
  </div>
  <div class="party">
    <div class="p-lbl">${t('Primalac')}:</div>
    <div class="p-name">${escape(client.name||'')}</div>
    <div class="p-info">
      ${t('Adresa')}: ${escape(client.address||'')}<br>
      ${t('Grad')}: ${escape(client.city||'')}<br>
      ${t('Država')}: ${escape(client.country||'')}<br>
      ${t('PIB')}: ${escape(client.vat||'')}<br>
      ${t('MB')}: ${escape(client.mb||'')}
    </div>
  </div>
</div>

<hr class="div">

<table>
  <thead><tr>
    <th style="width:35%">${t('Usluga')}</th>
    <th>${t('Jedinica')}</th>
    <th class="r">${t('Količina')}</th>
    <th class="r">${t('Cena')}</th>
    <th class="r">${t('Rabat %')}</th>
    <th class="r">${t('Ukupno')}</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>

<div class="totals">
  <div class="trow"><span class="tl">${t('Ukupno')} (${escape(inv.currency||'')})</span><span class="tv">${fmt(subtotal)}</span></div>
  <div class="trow"><span class="tl">${t('Rabat')} (${escape(inv.currency||'')})</span><span class="tv">${fmt(discount)}</span></div>
  <div class="trow final"><span class="tl">${t('Ukupno za uplatu')} (${escape(inv.currency||'')})</span><span class="tv">${fmt(total)}</span></div>
</div>

<div class="cmt">
  <div class="cmt-title">${t('Komentar / Opis usluge')}</div>
  ${t('Rok plaćanja je 15 dana')}<br>
  ${t('Pri plaćanju fakture navedite poziv na broj')} ${num}<br>
  ${t('Identifikacioni broj')}:<br>
  ${escape(idNum)}<br>
  ${t('Faktura je važeća bez pečata i potpisa')}<br>
  ${t('Mesto izdavanja')}: ${escape(my.city||'')}
  ${inv.comment ? '<br><br>' + escape(inv.comment) : ''}
</div>

<div class="tax">
  <div class="tax-title">${t('Napomena o poreskom oslobođenju')}:</div>
  ${t('Poreski obveznik nije u sistemu PDV-a. PDV nije obračunat na fakturi u skladu sa članom 33. Zakona o porezu na dodatu vrednost.')}
</div>

</div>`;
}
if (typeof module !== 'undefined') module.exports = invoiceHTML;
