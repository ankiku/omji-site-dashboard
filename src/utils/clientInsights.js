import { formatDate, getPhases, computeProjectStats } from './helpers';

export function formatRelativeTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}

export function buildWhatsAppUrl(phone, text) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(text || '');
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function getCameraStreamKind(url) {
  const lower = String(url || '').toLowerCase();
  if (/\.(mjpg|mjpeg|jpg|jpeg|png)(\?|$)/.test(lower) || lower.includes('videostream') || lower.includes('mjpg')) {
    return 'image';
  }
  return 'iframe';
}

export function escapePdfHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportClientProgressPDF({ project, tasks = [], photos = [], insights = {} }) {
  const phases = getPhases(tasks);
  const nowStr = new Date().toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

  const phaseRows = phases.map(phase => {
    const pt = tasks.filter(t => t.phase === phase);
    const ps = computeProjectStats(pt);
    const barColor = ps.percentComplete === 100 ? '#059669' : ps.delayed > 0 ? '#E11D48' : '#C5A880';
    return `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #EAE5DA;font-weight:600;color:#1C1A17;">${escapePdfHtml(phase)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #EAE5DA;width:160px;">
          <div style="height:7px;background:#EAE5DA;border-radius:99px;overflow:hidden;">
            <div style="height:100%;width:${ps.percentComplete}%;background:${barColor};"></div>
          </div>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #EAE5DA;text-align:right;font-weight:700;color:${barColor};">${ps.percentComplete}%</td>
        <td style="padding:10px 12px;border-bottom:1px solid #EAE5DA;text-align:right;color:#6E665B;">${ps.completed}/${ps.total}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #EAE5DA;text-align:right;color:${ps.delayed > 0 ? '#C4441E' : '#6E665B'};">${ps.delayed}</td>
      </tr>
    `;
  }).join('');

  const upcomingRows = (insights.upcomingNextWeek || []).slice(0, 8).map(t => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #EAE5DA;color:#1C1A17;">${escapePdfHtml(t.activity)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #EAE5DA;color:#6E665B;">${escapePdfHtml(t.phase || '—')}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #EAE5DA;text-align:right;color:#6E665B;">${formatDate(t.plannedFinish)}</td>
    </tr>
  `).join('');

  const photoTiles = photos.slice(0, 4).map(p => {
    const absUrl = p.url?.startsWith('http') ? p.url : `${window.location.origin}${p.url}`;
    return `
      <div style="border:1px solid #EAE5DA;border-radius:8px;overflow:hidden;background:#FAF8F4;">
        <img src="${escapePdfHtml(absUrl)}" style="width:100%;height:110px;object-fit:cover;display:block;" />
        <div style="padding:6px 8px;font-size:0.7rem;color:#6E665B;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escapePdfHtml(p.caption || formatDate(p.date || p.createdAt))}
        </div>
      </div>
    `;
  }).join('');

  const pay = insights.paymentSummary || { contractValue: 0, totalPaid: 0, balanceDue: 0, paymentPct: 0 };
  const fmtAmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapePdfHtml(project?.name || 'Project')} — Progress Report</title>
  <style>
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      @page { margin: 0.45in; size: A4; }
    }
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #1C1A17; margin: 0; padding: 28px; background: #fff; }
    .hdr { display:flex; justify-content:space-between; align-items:center; border-bottom:3px solid #C5A880; padding-bottom:16px; margin-bottom:20px; }
    .brand { display:flex; align-items:center; gap:12px; }
    .brand img { width:44px; height:44px; border-radius:50%; object-fit:cover; border:2px solid #C5A880; }
    .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:22px; }
    .kpi { background:#FAF8F4; border:1px solid #EAE5DA; border-radius:8px; padding:12px; text-align:center; }
    .kpi .v { font-size:1.35rem; font-weight:800; color:#1C1A17; }
    .kpi .l { font-size:0.65rem; text-transform:uppercase; letter-spacing:0.06em; color:#6E665B; margin-top:2px; }
    h2 { font-size:0.8rem; text-transform:uppercase; letter-spacing:0.08em; color:#6E665B; margin:20px 0 8px; }
    table { width:100%; border-collapse:collapse; font-size:0.8rem; }
    th { text-align:left; font-size:0.65rem; text-transform:uppercase; letter-spacing:0.06em; color:#6E665B; padding:8px 12px; border-bottom:2px solid #1C1A17; }
    .ftr { margin-top:28px; padding-top:12px; border-top:1px solid #EAE5DA; font-size:0.7rem; color:#6E665B; display:flex; justify-content:space-between; }
  </style>
</head>
<body>
  <div class="hdr">
    <div class="brand">
      <img src="${window.location.origin}/logo.jpg" />
      <div>
        <div style="font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#9A7B4F;">Omji Construction</div>
        <h1 style="margin:2px 0 0;font-size:1.35rem;">${escapePdfHtml(project?.name || 'Project')}</h1>
      </div>
    </div>
    <div style="text-align:right;font-size:0.72rem;color:#6E665B;">
      <div><strong style="color:#1C1A17;">Client Progress Report</strong></div>
      <div>Generated ${nowStr}</div>
      <div>${escapePdfHtml(project?.clientName || '')}</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="v" style="color:#059669;">${insights.percentComplete || 0}%</div><div class="l">Complete</div></div>
    <div class="kpi"><div class="v">${insights.completed || 0}/${insights.total || 0}</div><div class="l">Tasks Done</div></div>
    <div class="kpi"><div class="v" style="color:${(insights.delayed || 0) > 0 ? '#C4441E' : '#1C1A17'};">${insights.delayed || 0}</div><div class="l">Delayed</div></div>
    <div class="kpi"><div class="v">${insights.daysRemaining !== null && insights.daysRemaining !== undefined ? `${insights.daysRemaining}d` : '—'}</div><div class="l">To Handover</div></div>
  </div>

  <div style="display:flex;gap:20px;flex-wrap:wrap;font-size:0.78rem;color:#6E665B;margin-bottom:16px;padding:10px 14px;background:#FAF8F4;border-radius:8px;border:1px solid #EAE5DA;">
    <span><strong>Status:</strong> ${escapePdfHtml(insights.healthLabel || 'On Schedule')}</span>
    <span><strong>Active Phase:</strong> ${escapePdfHtml(insights.activePhase || '—')}</span>
    ${project?.architectName ? `<span><strong>Architect:</strong> ${escapePdfHtml(project.architectName)}</span>` : ''}
    <span><strong>Location:</strong> ${escapePdfHtml(project?.location || '—')}</span>
    <span><strong>Handover:</strong> ${formatDate(project?.targetHandover)}</span>
    ${pay.contractValue > 0 ? `<span><strong>Paid:</strong> ${fmtAmt(pay.totalPaid)} / ${fmtAmt(pay.contractValue)} (${pay.paymentPct}%)</span>` : ''}
  </div>

  <h2>Phase-Wise Progress</h2>
  <table>
    <thead><tr><th>Phase</th><th>Progress</th><th style="text-align:right;">%</th><th style="text-align:right;">Done</th><th style="text-align:right;">Delayed</th></tr></thead>
    <tbody>${phaseRows || '<tr><td colspan="5" style="padding:12px;color:#6E665B;">No tasks added yet.</td></tr>'}</tbody>
  </table>

  ${upcomingRows ? `
    <h2>Upcoming Next 7 Days</h2>
    <table>
      <thead><tr><th>Activity</th><th>Phase</th><th style="text-align:right;">Target Finish</th></tr></thead>
      <tbody>${upcomingRows}</tbody>
    </table>
  ` : ''}

  ${photoTiles ? `
    <h2>Latest Site Photos</h2>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;">${photoTiles}</div>
  ` : ''}

  <div class="ftr">
    <span>Omji Construction — Transparent Real-Time Client Portal</span>
    <span>${escapePdfHtml(window.location.href)}</span>
  </div>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) {
    alert('Please allow pop-ups to download the PDF progress report.');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 450);
}
