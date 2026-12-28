export function exportTableToPDF(title, headers, rows, summaryHtml = '') {
  const now = new Date().toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

  const thead = headers.map(h => `<th>${h}</th>`).join('');
  const tbody = rows.map(row => {
    const tds = row.map(cell => `<td style="padding:8px 14px;border-bottom:1px solid #E5DFD3;font-size:0.8rem;">${cell || '—'}</td>`).join('');
    return `<tr>${tds}</tr>`;
  }).join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .no-print { display: none !important; }
      @page { margin: 0.6in; size: A4 landscape; }
    }
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #1C1A17; margin: 0; padding: 40px; background: #fff; }
    .report-header { border-bottom: 3px solid #C5A880; padding-bottom: 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
    .report-header h1 { font-size: 1.6rem; font-weight: 700; margin: 0 0 4px 0; }
    .report-header .subtitle { font-size: 0.8rem; color: #7C7468; font-family: 'Courier New', monospace; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th { padding: 10px 14px; text-align: left; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; color: #7C7468; border-bottom: 2px solid #1C1A17; background: #FFFFFF; }
    .footer { margin-top: 30px; padding-top: 16px; border-top: 1px solid #E5DFD3; font-size: 0.7rem; color: #7C7468; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="report-header">
    <div>
      <h1>◆ ${title}</h1>
      <div class="subtitle">GENERATED ON ${now}</div>
    </div>
    ${summaryHtml ? `<div>${summaryHtml}</div>` : ''}
  </div>

  <table>
    <thead><tr>${thead}</tr></thead>
    <tbody>${tbody}</tbody>
  </table>

  <div class="footer">
    <span>◆ Omji Site Register</span>
  </div>
</body>
</html>`;

  const win = window.open('', '_blank');
  win.document.write(html);
  win.document.close();
  setTimeout(() => win.print(), 600);
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a shareable Material Usage & Stock Summary PDF showing
 * how much of each material was received, used/consumed, remaining, and spent.
 */
export function exportMaterialUsagePDF({ project, materials = [] }) {
  const list = (materials || []).filter(m => m.category !== 'Subcontractor Payment');
  const map = {};
  let receiptCount = 0;
  let consumptionCount = 0;

  list.forEach(m => {
    const rec = Number(m.received || 0);
    const con = Number(m.consumed || 0);
    const rate = Number(m.rate || 0);
    if (rec > 0) receiptCount++;
    if (con > 0) consumptionCount++;

    const key = `${m.category || 'Other'}|${m.name || 'Material'}|${m.unit || ''}`;
    if (!map[key]) {
      map[key] = {
        category: m.category || 'Other',
        name: m.name || 'Material',
        unit: m.unit || '',
        received: 0,
        consumed: 0,
        totalCost: 0,
      };
    }
    map[key].received += rec;
    map[key].consumed += con;
    map[key].totalCost += rec * rate;
  });

  const items = Object.values(map).sort((a, b) =>
    a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
  );
  const grandTotalSpend = items.reduce((s, i) => s + i.totalCost, 0);

  const fmtAmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const fmtQty = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const now = new Date().toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

  const rowsHtml = items.map(item => {
    const balance = item.received - item.consumed;
    const avgRate = item.received > 0 && item.totalCost > 0 ? item.totalCost / item.received : 0;
    return `
      <tr>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;color:#6E665B;font-size:0.75rem;font-weight:600;">${escapeHtml(item.category)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;font-weight:700;color:#1C1A17;">${escapeHtml(item.name)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;color:#6E665B;">${escapeHtml(item.unit || '—')}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;text-align:right;font-weight:600;color:#059669;">${fmtQty(item.received)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;text-align:right;font-weight:600;color:#C4441E;">${fmtQty(item.consumed)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;text-align:right;font-weight:700;color:#1C1A17;">${fmtQty(balance)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;text-align:right;color:#6E665B;">${avgRate > 0 ? fmtAmt(avgRate) : '—'}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #EAE5DA;text-align:right;font-weight:700;color:#1C1A17;">${fmtAmt(item.totalCost)}</td>
      </tr>
    `;
  }).join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(project?.name || 'Project')} — Material Usage Report</title>
  <style>
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      @page { margin: 0.45in; size: A4; }
    }
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #1C1A17; margin: 0; padding: 28px; background: #fff; }
    .hdr { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:3px solid #B8935A; padding-bottom:14px; margin-bottom:18px; }
    .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:20px; }
    .kpi { background:#FAF8F4; border:1px solid #EAE5DA; border-radius:8px; padding:10px 12px; }
    .kpi .l { font-size:0.62rem; text-transform:uppercase; letter-spacing:0.06em; color:#6E665B; font-weight:700; }
    .kpi .v { font-size:1.25rem; font-weight:800; color:#1C1A17; margin-top:3px; }
    table { width:100%; border-collapse:collapse; font-size:0.8rem; }
    th { text-align:left; font-size:0.65rem; text-transform:uppercase; letter-spacing:0.06em; color:#6E665B; padding:9px 12px; border-bottom:2px solid #1C1A17; background:#FAF8F4; }
    .ftr { margin-top:24px; padding-top:12px; border-top:1px solid #EAE5DA; font-size:0.7rem; color:#6E665B; display:flex; justify-content:space-between; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:0.68rem;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#937039;">Omji Construction</div>
      <h1 style="margin:3px 0 0;font-size:1.35rem;">Material Usage &amp; Stock Summary</h1>
      <div style="font-size:0.78rem;color:#6E665B;margin-top:4px;">
        <strong>${escapeHtml(project?.name || 'Construction Project')}</strong>
        ${project?.clientName ? ` · Client: ${escapeHtml(project.clientName)}` : ''}
        ${project?.location ? ` · ${escapeHtml(project.location)}` : ''}
      </div>
    </div>
    <div style="text-align:right;font-size:0.72rem;color:#6E665B;">
      <div>Generated on</div>
      <strong style="color:#1C1A17;">${now}</strong>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="l">Total Material Spend</div><div class="v">${fmtAmt(grandTotalSpend)}</div></div>
    <div class="kpi"><div class="l">Materials Tracked</div><div class="v" style="color:#059669;">${items.length}</div></div>
    <div class="kpi"><div class="l">Purchase Receipts</div><div class="v">${receiptCount}</div></div>
    <div class="kpi"><div class="l">Usage Logs</div><div class="v">${consumptionCount}</div></div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Category</th>
        <th>Material</th>
        <th>Unit</th>
        <th style="text-align:right;">Received</th>
        <th style="text-align:right;">Used</th>
        <th style="text-align:right;">Balance</th>
        <th style="text-align:right;">Avg Rate</th>
        <th style="text-align:right;">Total Spend</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="8" style="padding:16px;text-align:center;color:#6E665B;">No material records found.</td></tr>'}
      ${items.length > 0 ? `
        <tr style="background:#FAF8F4;font-weight:800;">
          <td colspan="7" style="padding:11px 12px;border-top:2px solid #1C1A17;text-align:right;">GRAND TOTAL</td>
          <td style="padding:11px 12px;border-top:2px solid #1C1A17;text-align:right;color:#1C1A17;">${fmtAmt(grandTotalSpend)}</td>
        </tr>
      ` : ''}
    </tbody>
  </table>

  <div class="ftr">
    <span>Omji Construction — Material Usage Report</span>
    <span>${items.length} unique materials · ${list.length} total entries</span>
  </div>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=960,height=720');
  if (!win) {
    alert('Please allow pop-ups to export the Material PDF.');
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 450);
}
