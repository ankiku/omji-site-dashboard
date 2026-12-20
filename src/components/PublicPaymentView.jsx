import { useMemo, useState } from 'react';
import { exportTableToPDF } from '../utils/pdfExporter';

const fmtAmt = (n) => String.fromCharCode(8377) + Number(n || 0).toLocaleString('en-IN');
const fmtDate = (d) => {
  if (!d) return '\u2014';
  try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return d; }
};

const CLIENT_PAY_TYPES = [
  'Client Payment', 'Advance', 'Retention', 'Final Bill',
  'Client Direct Payment (to Vendor)', 'Vendor', 'Omji Cash/RTGS',
];

const STATUS_STYLES = {
  'Paid':           { bg: 'var(--green-light)',  color: 'var(--green)' },
  'Partially Paid': { bg: 'var(--amber-light)', color: 'var(--amber)' },
  'Overdue':        { bg: 'var(--rust-light)',   color: 'var(--rust)' },
  'Pending':        { bg: 'var(--gold-light)',   color: 'var(--gold-dark)' },
};

export default function PublicPaymentView({ payments = [], contacts = [], project, paymentSchedule = [] }) {
  const [filterType, setFilterType] = useState('All');
  const [activeSection, setActiveSection] = useState('schedule'); // 'schedule' | 'history'

  const contactMap = useMemo(() => {
    const m = {};
    contacts.forEach(c => { m[c.id] = c; });
    return m;
  }, [contacts]);

  // Phase Schedule Calculations
  const { schedTotalVal, schedTotalRec, schedTotalBal, schedOverallPct, schedPhaseStats } = useMemo(() => {
    let tVal = 0;
    let tRec = 0;

    const pStats = (paymentSchedule || []).map((p) => {
      const cVal = Number(p.contractValue || 0);
      const mList = p.milestones || [];
      const pRec = mList.reduce((acc, m) => acc + (Number(m.amountReceived) || 0), 0);
      const pBal = cVal - pRec;
      const pPct = cVal > 0 ? Math.round((pRec / cVal) * 100) : 0;
      const totalMilestonePct = mList.reduce((acc, m) => acc + (Number(m.percentOfPhase) || 0), 0);

      tVal += cVal;
      tRec += pRec;

      return {
        id: p.id,
        phase: p.phase,
        contractValue: cVal,
        amountReceived: pRec,
        balance: pBal,
        percentReceived: pPct,
        totalMilestonePct,
        milestones: mList
      };
    });

    const tBal = tVal - tRec;
    const oPct = tVal > 0 ? Math.round((tRec / tVal) * 100) : 0;

    return {
      schedTotalVal: tVal,
      schedTotalRec: tRec,
      schedTotalBal: tBal,
      schedOverallPct: oPct,
      schedPhaseStats: pStats
    };
  }, [paymentSchedule]);

  const clientPayments = useMemo(() => {
    return payments
      .map(p => {
        if (p.status === 'Paid' && (!p.paidAmount || p.paidAmount === 0)) {
          return { ...p, paidAmount: p.amount || 0 };
        }
        return p;
      })
      .filter(p => CLIENT_PAY_TYPES.includes(p.type))
      .sort((a, b) => Number(a.order || 999) - Number(b.order || 999));
  }, [payments]);

  // Phase-wise fallback grouping from payments if paymentSchedule is not set
  const phaseGroups = useMemo(() => {
    const groups = {};
    clientPayments.forEach(p => {
      const phase = p.linkedPhase || 'General';
      if (!groups[phase]) groups[phase] = [];
      groups[phase].push(p);
    });
    return Object.entries(groups).sort(([, a], [, b]) => {
      const aDate = a.map(p => p.dueDate).filter(Boolean).sort()[0] || '9999';
      const bDate = b.map(p => p.dueDate).filter(Boolean).sort()[0] || '9999';
      return aDate.localeCompare(bDate);
    });
  }, [clientPayments]);

  const { totalInvoiced, totalCollected, totalPending, collectionPct,
          pendingOverdue, directToVendor, cashRtgs } = useMemo(() => {
    const totalInvoiced  = clientPayments.reduce((s, p) => s + parseFloat(p.amount || 0), 0);
    const totalCollected = clientPayments.reduce((s, p) => s + parseFloat(p.paidAmount || 0), 0);
    const totalPending   = totalInvoiced - totalCollected;
    const collectionPct  = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 100) : 0;
    const pendingOverdue = clientPayments
      .filter(p => p.status === 'Overdue')
      .reduce((s, p) => s + (parseFloat(p.amount || 0) - parseFloat(p.paidAmount || 0)), 0);
    const directToVendor = clientPayments
      .filter(p => p.type === 'Client Direct Payment (to Vendor)' || p.type === 'Vendor')
      .reduce((s, p) => s + parseFloat(p.paidAmount || 0), 0);
    const cashRtgs = clientPayments
      .filter(p => p.type === 'Omji Cash/RTGS')
      .reduce((s, p) => s + parseFloat(p.paidAmount || 0), 0);
    return { totalInvoiced, totalCollected, totalPending, collectionPct, pendingOverdue, directToVendor, cashRtgs };
  }, [clientPayments]);

  const displayPayments = useMemo(() => {
    if (filterType === 'All') return clientPayments;
    if (filterType === 'Cash / RTGS') return clientPayments.filter(p => p.type === 'Omji Cash/RTGS');
    if (filterType === 'Direct to Vendor') return clientPayments.filter(p =>
      p.type === 'Client Direct Payment (to Vendor)' || p.type === 'Vendor');
    if (filterType === 'Invoices') return clientPayments.filter(p =>
      ['Client Payment', 'Advance', 'Retention', 'Final Bill'].includes(p.type));
    return clientPayments;
  }, [clientPayments, filterType]);

  // Download PDF for Phase Schedule
  const handleDownloadPhasePDF = () => {
    const projectName = project?.name || 'Project';
    const clientName = project?.clientName || 'Client';

    const headers = [
      'Phase', 'Milestone', '% of Phase', 'Milestone Amount',
      'Amount Received', 'Balance', 'Payment Date', 'Remarks'
    ];

    const rows = [];
    schedPhaseStats.forEach(p => {
      if (!p.milestones || p.milestones.length === 0) {
        rows.push([
          p.phase, '—', '0%', fmtAmt(p.contractValue), fmtAmt(0), fmtAmt(p.contractValue), '—', 'No milestones'
        ]);
      } else {
        p.milestones.forEach(m => {
          const mAmt = (p.contractValue * (m.percentOfPhase / 100));
          const mBal = mAmt - (m.amountReceived || 0);
          rows.push([
            p.phase,
            m.name,
            `${m.percentOfPhase}%`,
            fmtAmt(mAmt),
            fmtAmt(m.amountReceived),
            fmtAmt(mBal),
            fmtDate(m.paymentDate),
            m.remarks || m.status || '—'
          ]);
        });
        rows.push([
          `${p.phase} Total`,
          '—',
          `${p.totalMilestonePct}%`,
          fmtAmt(p.contractValue),
          fmtAmt(p.amountReceived),
          fmtAmt(p.balance),
          '—',
          `${p.percentReceived}% Received`
        ]);
      }
    });

    rows.push([
      'GRAND TOTAL',
      '—',
      '—',
      fmtAmt(schedTotalVal),
      fmtAmt(schedTotalRec),
      fmtAmt(schedTotalBal),
      '—',
      `${schedOverallPct}% Collected`
    ]);

    const summaryHtml = `
      <div style="display:flex;gap:20px;text-align:right;">
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Client</div>
          <div style="font-size:0.95rem;font-weight:700;color:#1C1A17;">${clientName}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Contract Value</div>
          <div style="font-size:0.95rem;font-weight:800;color:#1C1A17;">${fmtAmt(schedTotalVal)}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Total Paid</div>
          <div style="font-size:0.95rem;font-weight:800;color:#22c55e;">${fmtAmt(schedTotalRec)}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Balance Due</div>
          <div style="font-size:0.95rem;font-weight:800;color:#ef4444;">${fmtAmt(schedTotalBal)}</div>
        </div>
      </div>
    `;

    exportTableToPDF(`${projectName} — Client Payment Schedule`, headers, rows, summaryHtml);
  };

  // Download PDF for General Payment History
  const handleDownloadPDF = () => {
    const projectName = project?.name || 'Project';
    const headers = ['#', 'Milestone', 'Type', 'Phase', 'Due Date', 'Paid Date', 'Status', 'Invoiced', 'Paid', 'Balance'];
    const rows = clientPayments.map((p, i) => {
      const amt = parseFloat(p.amount || 0);
      const paid = parseFloat(p.paidAmount || 0);
      return [
        String(p.order || i + 1),
        p.milestone || 'Unnamed',
        p.type || '',
        p.linkedPhase || 'General',
        fmtDate(p.dueDate),
        fmtDate(p.paidDate),
        p.status || '',
        fmtAmt(amt),
        fmtAmt(paid),
        fmtAmt(amt - paid),
      ];
    });
    const summary = `
      <div style="text-align:right;">
        <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Project</div>
        <div style="font-size:1.1rem;font-weight:800;color:#1C1A17;">${projectName}</div>
        <div style="margin-top:6px;font-size:0.8rem;color:#7C7468;">
          Total Invoiced: <strong>${fmtAmt(totalInvoiced)}</strong> &nbsp;|&nbsp;
          Paid: <strong style="color:#22c55e;">${fmtAmt(totalCollected)}</strong> &nbsp;|&nbsp;
          Balance: <strong style="color:#ef4444;">${fmtAmt(totalPending)}</strong>
        </div>
      </div>
    `;
    exportTableToPDF(`${projectName} — Client Payment Statement`, headers, rows, summary);
  };

  const hasScheduleData = schedPhaseStats.length > 0;

  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '0 0 var(--sp-2xl)' }}>
      <style>{`
        .ppv-card {
          background: var(--paper);
          border: 1px solid var(--hairline);
          border-radius: var(--radius);
          padding: 16px 20px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          box-shadow: 0 1px 3px rgba(0,0,0,0.04);
        }
        .ppv-badge {
          display: inline-block;
          font-size: 0.65rem;
          font-weight: 700;
          padding: 3px 8px;
          border-radius: 4px;
          text-transform: uppercase;
          letter-spacing: 0.04em;
        }
        .ppv-row {
          background: var(--paper);
          border: 1px solid var(--hairline);
          border-radius: var(--radius);
          padding: 16px 20px;
          margin-bottom: 10px;
          box-shadow: 0 1px 3px rgba(0,0,0,0.04);
          transition: border-color 0.15s;
        }
        .ppv-row:hover { border-color: var(--gold); }
        .ppv-track { height: 6px; background: var(--hairline); border-radius: 3px; overflow: hidden; margin-top: 6px; }
        .ppv-fill { height: 100%; border-radius: 3px; transition: width 0.5s ease; }
        .ppv-phase-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: var(--paper-2);
          border: 1px solid var(--hairline);
          border-radius: var(--radius);
          padding: 14px 20px;
          margin-top: 24px;
          margin-bottom: 10px;
        }
        .ppv-tab-btn {
          padding: 8px 18px;
          border-radius: 6px;
          font-size: 0.78rem;
          font-weight: 700;
          cursor: pointer;
          border: 1px solid var(--hairline);
          background: var(--paper);
          color: var(--concrete);
          transition: all 0.15s ease;
        }
        .ppv-tab-btn.active {
          background: var(--ink);
          color: #fff;
          border-color: var(--ink);
        }
        .ppv-table th {
          background: #F4EFE6;
          border-bottom: 2px solid #D5CEBE;
          color: #595349;
          text-transform: uppercase;
          font-size: 0.68rem;
          font-weight: 800;
          font-family: var(--font-mono);
          padding: 10px 14px;
        }
        .ppv-table td {
          padding: 10px 14px;
          border-bottom: 1px solid var(--hairline);
          font-size: 0.82rem;
        }
      `}</style>

      {/* ── Client Header Banner ── */}
      <div style={{
        background: 'linear-gradient(135deg, #1C1A17 0%, #2D2721 100%)',
        color: '#fff',
        borderRadius: 'var(--radius)',
        padding: '24px 28px',
        marginBottom: '24px',
        boxShadow: '0 4px 16px rgba(0,0,0,0.12)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: '1.4rem' }}>🏛️</span>
              <span style={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.1em', color: 'var(--gold)', textTransform: 'uppercase' }}>
                OMJI CONSTRUCTION / OMJI INFRA LLP
              </span>
            </div>
            <h1 style={{ margin: '4px 0', fontSize: '1.5rem', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
              CLIENT PAYMENT SCHEDULE &amp; BILLING
            </h1>
            <div style={{ display: 'flex', gap: 16, marginTop: 8, flexWrap: 'wrap', fontSize: '0.78rem', color: '#B3A898' }}>
              <span>👤 Client: <strong style={{ color: '#fff' }}>{project?.clientName || 'Valued Client'}</strong></span>
              <span>🏗️ Project: <strong style={{ color: '#fff' }}>{project?.name || 'Construction Project'}</strong></span>
              <span>📅 As on: <strong style={{ color: '#fff' }}>{new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</strong></span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={hasScheduleData ? handleDownloadPhasePDF : handleDownloadPDF}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'var(--gold)',
                color: '#1C1A17',
                border: 'none',
                borderRadius: 6,
                padding: '9px 18px',
                fontSize: '0.78rem',
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                transition: 'all 0.15s ease'
              }}
            >
              📄 Download PDF Statement
            </button>
          </div>
        </div>
      </div>

      {/* ── Section Tabs ── */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        <button
          className={`ppv-tab-btn ${activeSection === 'schedule' ? 'active' : ''}`}
          onClick={() => setActiveSection('schedule')}
        >
          🏛️ Phase-Wise Schedule
        </button>
        <button
          className={`ppv-tab-btn ${activeSection === 'history' ? 'active' : ''}`}
          onClick={() => setActiveSection('history')}
        >
          📋 Payment History &amp; Bills ({clientPayments.length})
        </button>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          SECTION 1: PHASE-WISE SCHEDULE (Excel Template Style)
      ═══════════════════════════════════════════════════════════ */}
      {activeSection === 'schedule' && (
        <>
          {hasScheduleData ? (
            <>
              {/* Executive Summary Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '24px' }}>
                <div className="ppv-card">
                  <div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>Total Contract Value</span>
                    <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--ink)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                      {fmtAmt(schedTotalVal)}
                    </div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>Across {schedPhaseStats.length} phases</span>
                  </div>
                </div>

                <div className="ppv-card" style={{ borderLeft: '4px solid var(--green)' }}>
                  <div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--green)', textTransform: 'uppercase', fontWeight: 700 }}>Amount Paid by You</span>
                    <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--green)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                      {fmtAmt(schedTotalRec)}
                    </div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>{schedOverallPct}% of total contract paid</span>
                  </div>
                </div>

                <div className="ppv-card" style={{ borderLeft: schedTotalBal > 0 ? '4px solid var(--rust)' : '4px solid var(--green)' }}>
                  <div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: schedTotalBal > 0 ? 'var(--rust)' : 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>Balance to Pay</span>
                    <div style={{ fontSize: '1.45rem', fontWeight: 800, color: schedTotalBal > 0 ? 'var(--rust)' : 'var(--concrete)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                      {fmtAmt(schedTotalBal)}
                    </div>
                    <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>Pending phase balance</span>
                  </div>
                </div>

                <div className="ppv-card">
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>Overall Progress</span>
                      <span className="mono" style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--gold-dark)' }}>{schedOverallPct}%</span>
                    </div>
                    <div style={{ height: 8, background: 'var(--hairline)', borderRadius: 4, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${Math.min(schedOverallPct, 100)}%`, background: schedOverallPct >= 100 ? 'var(--green)' : 'var(--gold)', transition: 'width 0.5s ease' }} />
                    </div>
                  </div>
                </div>
              </div>

              {/* TABLE 1: Phase-Wise Summary Table */}
              <div style={{ background: 'var(--paper)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius)', padding: '20px', marginBottom: '24px', boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}>
                <h3 style={{ margin: '0 0 14px', fontSize: '0.82rem', fontWeight: 800, color: 'var(--concrete)', textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: 'var(--font-mono)' }}>
                  📊 Phase Summary (Contract vs Paid vs Balance)
                </h3>

                <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 6 }}>
                  <table className="ppv-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Phase</th>
                        <th>Contract Value (₹)</th>
                        <th>Amount Paid (₹)</th>
                        <th>Balance Due (₹)</th>
                        <th>% Paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedPhaseStats.map((p) => (
                        <tr key={p.id} style={{ background: '#fff' }}>
                          <td style={{ textAlign: 'left', fontWeight: 800, color: 'var(--ink)' }}>
                            {p.phase}
                            <div style={{ fontSize: '0.65rem', color: 'var(--concrete)', fontWeight: 500 }}>
                              {p.milestones.length} milestone{p.milestones.length !== 1 ? 's' : ''}
                            </div>
                          </td>
                          <td style={{ fontWeight: 800, fontFamily: 'var(--font-mono)' }}>{fmtAmt(p.contractValue)}</td>
                          <td style={{ fontWeight: 800, color: p.amountReceived > 0 ? 'var(--green)' : 'var(--concrete)', fontFamily: 'var(--font-mono)' }}>
                            {fmtAmt(p.amountReceived)}
                          </td>
                          <td style={{ fontWeight: 800, color: p.balance > 0 ? 'var(--rust)' : 'var(--green)', fontFamily: 'var(--font-mono)' }}>
                            {fmtAmt(p.balance)}
                          </td>
                          <td>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <div style={{ width: 48, height: 6, background: '#E5DFD3', borderRadius: 3, overflow: 'hidden' }}>
                                <div style={{ height: '100%', width: `${Math.min(p.percentReceived, 100)}%`, background: p.percentReceived >= 100 ? 'var(--green)' : 'var(--gold)' }} />
                              </div>
                              <span style={{ fontWeight: 800, fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: p.percentReceived > 0 ? 'var(--gold-dark)' : 'var(--concrete)' }}>
                                {p.percentReceived}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr style={{ background: '#EDE6D8', borderTop: '2px solid #C5B9A2', fontWeight: 800, fontSize: '0.85rem' }}>
                        <td style={{ textAlign: 'left', padding: '12px 14px', color: 'var(--ink)' }}>TOTAL</td>
                        <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>{fmtAmt(schedTotalVal)}</td>
                        <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>{fmtAmt(schedTotalRec)}</td>
                        <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: schedTotalBal > 0 ? 'var(--rust)' : 'var(--green)' }}>{fmtAmt(schedTotalBal)}</td>
                        <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--gold-dark)' }}>{schedOverallPct}%</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* TABLE 2: Detailed Milestones Schedule Table */}
              <div style={{ background: 'var(--paper)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius)', padding: '20px', boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}>
                <h3 style={{ margin: '0 0 14px', fontSize: '0.82rem', fontWeight: 800, color: 'var(--concrete)', textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: 'var(--font-mono)' }}>
                  📋 Milestone Schedule Breakdown &amp; Payment Status
                </h3>

                <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 6 }}>
                  <table className="ppv-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right' }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Phase</th>
                        <th style={{ textAlign: 'left' }}>Milestone</th>
                        <th>% of Phase</th>
                        <th>Milestone Amount (₹)</th>
                        <th>Amount Paid (₹)</th>
                        <th>Balance Due (₹)</th>
                        <th style={{ textAlign: 'center' }}>Payment Date</th>
                        <th style={{ textAlign: 'left' }}>Status / Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedPhaseStats.map((p) => {
                        const milestones = p.milestones || [];
                        return (
                          <React.Fragment key={p.id}>
                            {milestones.map((m, mIdx) => {
                              const milestoneAmt = (p.contractValue * (m.percentOfPhase / 100));
                              const mRec = Number(m.amountReceived || 0);
                              const mBal = milestoneAmt - mRec;
                              const isPaid = mRec >= milestoneAmt && milestoneAmt > 0;

                              return (
                                <tr
                                  key={m.id || mIdx}
                                  style={{
                                    borderBottom: '1px solid var(--hairline)',
                                    background: isPaid ? 'rgba(34,197,94,0.03)' : '#fff'
                                  }}
                                >
                                  {mIdx === 0 ? (
                                    <td
                                      rowSpan={milestones.length}
                                      style={{
                                        textAlign: 'left',
                                        fontWeight: 800,
                                        color: 'var(--ink)',
                                        verticalAlign: 'top',
                                        borderRight: '1px solid var(--hairline)',
                                        background: '#FAF8F5'
                                      }}
                                    >
                                      {p.phase}
                                      <div style={{ fontSize: '0.65rem', color: 'var(--concrete)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                                        Contract: {fmtAmt(p.contractValue)}
                                      </div>
                                    </td>
                                  ) : null}

                                  <td style={{ textAlign: 'left', fontWeight: 600, color: 'var(--ink)' }}>
                                    {m.name}
                                  </td>

                                  <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--concrete)' }}>
                                    {m.percentOfPhase}%
                                  </td>

                                  <td style={{ fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                                    {fmtAmt(milestoneAmt)}
                                  </td>

                                  <td style={{ fontWeight: 800, color: mRec > 0 ? 'var(--green)' : 'var(--concrete)', fontFamily: 'var(--font-mono)' }}>
                                    {fmtAmt(mRec)}
                                  </td>

                                  <td style={{ fontWeight: 800, color: mBal > 0 ? 'var(--rust)' : 'var(--green)', fontFamily: 'var(--font-mono)' }}>
                                    {fmtAmt(mBal)}
                                  </td>

                                  <td style={{ textAlign: 'center', fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--concrete)' }}>
                                    {fmtDate(m.paymentDate)}
                                  </td>

                                  <td style={{ textAlign: 'left' }}>
                                    {isPaid ? (
                                      <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--green)', background: 'rgba(34,197,94,0.1)', padding: '2px 6px', borderRadius: 4 }}>
                                        ✓ Paid
                                      </span>
                                    ) : mRec > 0 ? (
                                      <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--amber)', background: 'rgba(245,158,11,0.1)', padding: '2px 6px', borderRadius: 4 }}>
                                        Partial ({fmtAmt(mRec)})
                                      </span>
                                    ) : (
                                      <span style={{ fontSize: '0.7rem', color: 'var(--concrete)' }}>
                                        {m.remarks || 'Pending'}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}

                            {/* Phase Subtotal Row */}
                            <tr style={{ background: '#FAF6EE', borderBottom: '2px solid #E2D9C8', fontWeight: 700, fontSize: '0.78rem' }}>
                              <td colSpan={2} style={{ textAlign: 'left', padding: '8px 14px', color: '#665C4F', textTransform: 'uppercase' }}>
                                ↳ {p.phase} Total
                              </td>
                              <td style={{ padding: '8px 14px', fontFamily: 'var(--font-mono)', color: '#665C4F' }}>
                                {p.totalMilestonePct}%
                              </td>
                              <td style={{ padding: '8px 14px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                                {fmtAmt(p.contractValue)}
                              </td>
                              <td style={{ padding: '8px 14px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>
                                {fmtAmt(p.amountReceived)}
                              </td>
                              <td style={{ padding: '8px 14px', fontFamily: 'var(--font-mono)', color: p.balance > 0 ? 'var(--rust)' : 'var(--green)' }}>
                                {fmtAmt(p.balance)}
                              </td>
                              <td colSpan={2} style={{ textAlign: 'left', padding: '8px 14px', color: 'var(--concrete)', fontSize: '0.72rem' }}>
                                {p.percentReceived}% Received
                              </td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr style={{ background: '#EDE6D8', borderTop: '2px solid #C5B9A2', fontWeight: 800, fontSize: '0.88rem' }}>
                        <td colSpan={3} style={{ textAlign: 'left', padding: '14px', color: 'var(--ink)', textTransform: 'uppercase' }}>
                          GRAND TOTAL
                        </td>
                        <td style={{ padding: '14px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                          {fmtAmt(schedTotalVal)}
                        </td>
                        <td style={{ padding: '14px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>
                          {fmtAmt(schedTotalRec)}
                        </td>
                        <td style={{ padding: '14px', fontFamily: 'var(--font-mono)', color: schedTotalBal > 0 ? 'var(--rust)' : 'var(--green)' }}>
                          {fmtAmt(schedTotalBal)}
                        </td>
                        <td colSpan={2} style={{ textAlign: 'left', padding: '14px', color: 'var(--gold-dark)', fontFamily: 'var(--font-mono)' }}>
                          {schedOverallPct}% Collected Overall
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </>
          ) : (
            /* Fallback to Phase Groups from Ledger if no paymentSchedule configured yet */
            <div>
              <div style={{ background: 'var(--paper)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius)', padding: '32px', textAlign: 'center', marginBottom: 20 }}>
                <span style={{ fontSize: '2rem' }}>📋</span>
                <h3 style={{ margin: '8px 0 4px', fontSize: '1rem', color: 'var(--ink)' }}>Phase Schedule Setup in Progress</h3>
                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--concrete)' }}>
                  The contractor is finalizing the phase-wise schedule. In the meantime, you can review all payment milestones and receipts below.
                </p>
              </div>

              {phaseGroups.map(([phaseName, pList]) => {
                const phaseInvoiced = pList.reduce((s, p) => s + parseFloat(p.amount || 0), 0);
                const phasePaid = pList.reduce((s, p) => s + parseFloat(p.paidAmount || 0), 0);
                const phaseBalance = phaseInvoiced - phasePaid;
                const phasePct = phaseInvoiced > 0 ? Math.round((phasePaid / phaseInvoiced) * 100) : 0;

                return (
                  <div key={phaseName} style={{ marginBottom: '20px' }}>
                    <div className="ppv-phase-header">
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--ink)' }}>{phaseName}</div>
                        <div className="mono" style={{ fontSize: '0.65rem', color: 'var(--concrete)', marginTop: 2 }}>
                          {pList.length} billing milestone{pList.length !== 1 ? 's' : ''}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--ink)' }}>{fmtAmt(phaseInvoiced)}</div>
                        <div className="mono" style={{ fontSize: '0.65rem', color: 'var(--green)' }}>Paid: {fmtAmt(phasePaid)}</div>
                        {phaseBalance > 0 && <div className="mono" style={{ fontSize: '0.65rem', color: 'var(--rust)' }}>Due: {fmtAmt(phaseBalance)}</div>}
                      </div>
                    </div>

                    {pList.map((p, idx) => (
                      <div key={p.id || idx} className="ppv-row">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--ink)' }}>{p.milestone}</div>
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4, fontSize: '0.72rem', color: 'var(--concrete)' }}>
                              <span className="ppv-badge" style={STATUS_STYLES[p.status] || STATUS_STYLES.Pending}>{p.status}</span>
                              {p.dueDate && <span>📅 Due: {fmtDate(p.dueDate)}</span>}
                              {p.paidDate && <span>✅ Paid: {fmtDate(p.paidDate)}</span>}
                            </div>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--ink)' }}>{fmtAmt(p.amount)}</div>
                            <div className="mono" style={{ fontSize: '0.68rem', color: 'var(--green)' }}>Paid: {fmtAmt(p.paidAmount)}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════
          SECTION 2: PAYMENT HISTORY / INVOICES / BILLS
      ═══════════════════════════════════════════════════════════ */}
      {activeSection === 'history' && (
        <div>
          {/* Filter Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: 8 }}>
            <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--concrete)', fontWeight: 700, textTransform: 'uppercase' }}>
              Ledger Entries ({displayPayments.length})
            </span>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {['All', 'Invoices', 'Direct to Vendor', 'Cash / RTGS'].map(t => (
                <button
                  key={t}
                  onClick={() => setFilterType(t)}
                  className="ppv-tab-btn"
                  style={{
                    fontSize: '0.7rem',
                    padding: '4px 10px',
                    background: filterType === t ? 'var(--ink)' : 'transparent',
                    color: filterType === t ? '#fff' : 'var(--concrete)'
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {displayPayments.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px', color: 'var(--concrete)', background: 'var(--paper)', borderRadius: 'var(--radius)', border: '1px solid var(--hairline)' }}>
              No payments match the selected filter.
            </div>
          ) : (
            displayPayments.map((p, idx) => {
              const pct = p.amount > 0 ? Math.round((p.paidAmount / p.amount) * 100) : 0;
              const style = STATUS_STYLES[p.status] || STATUS_STYLES.Pending;
              const fillColor = p.status === 'Paid' ? 'var(--green)' : p.status === 'Overdue' ? 'var(--rust)' : 'var(--gold)';
              const contact = contactMap[p.contactId];
              const vendor = contactMap[p.vendorContactId];

              return (
                <div key={p.id || idx} className="ppv-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                    <div style={{ flex: 1, minWidth: '220px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="mono" style={{ fontSize: '0.7rem', color: 'var(--concrete)', fontWeight: 800 }}>#{p.order || idx + 1}</span>
                        <strong style={{ fontSize: '0.9rem', color: 'var(--ink)' }}>{p.milestone}</strong>
                        <span className="ppv-badge" style={{ background: style.bg, color: style.color }}>{p.status}</span>
                      </div>

                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6, fontSize: '0.72rem', color: 'var(--concrete)' }}>
                        <span style={{ background: 'var(--paper-2)', padding: '1px 6px', borderRadius: 4, fontWeight: 600 }}>{p.type}</span>
                        {p.linkedPhase && <span>📋 {p.linkedPhase}</span>}
                        {p.dueDate && <span>📅 Due: {fmtDate(p.dueDate)}</span>}
                        {p.paidDate && <span>✅ Settled: {fmtDate(p.paidDate)}</span>}
                        {contact && <span>👤 {contact.name}</span>}
                        {vendor && <span>🏢 Vendor: {vendor.name}</span>}
                      </div>

                      {p.notes && (
                        <div style={{ marginTop: 6, fontSize: '0.72rem', color: 'var(--concrete)', fontStyle: 'italic' }}>
                          📝 {p.notes}
                        </div>
                      )}

                      {/* Attached Bills / Receipts */}
                      {p.billUrls && p.billUrls.length > 0 && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                          {p.billUrls.map((url, i) => {
                            const isPdf = url.toLowerCase().endsWith('.pdf');
                            return (
                              <a
                                key={i}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  padding: '3px 8px',
                                  borderRadius: 4,
                                  background: 'var(--gold-light)',
                                  color: 'var(--gold-dark)',
                                  border: '1px solid var(--gold)',
                                  fontSize: '0.68rem',
                                  fontWeight: 700,
                                  textDecoration: 'none'
                                }}
                                title="Click to view attached invoice / receipt"
                              >
                                {isPdf ? (
                                  <span>📄 PDF {p.billUrls.length > 1 ? `#${i + 1}` : 'Receipt'}</span>
                                ) : (
                                  <>
                                    <img src={url} alt="Receipt" style={{ width: 16, height: 16, objectFit: 'cover', borderRadius: 2 }} />
                                    <span>🖼️ Bill {p.billUrls.length > 1 ? `#${i + 1}` : ''}</span>
                                  </>
                                )}
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div style={{ textAlign: 'right', minWidth: '120px' }}>
                      <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--ink)' }}>{fmtAmt(p.amount)}</div>
                      <div className="mono" style={{ fontSize: '0.68rem', color: 'var(--green)', fontWeight: 600 }}>Paid: {fmtAmt(p.paidAmount)}</div>
                      {parseFloat(p.amount || 0) - parseFloat(p.paidAmount || 0) > 0 && (
                        <div className="mono" style={{ fontSize: '0.68rem', color: 'var(--rust)', fontWeight: 600 }}>
                          Due: {fmtAmt(parseFloat(p.amount || 0) - parseFloat(p.paidAmount || 0))}
                        </div>
                      )}
                    </div>
                  </div>

                  {parseFloat(p.amount || 0) > 0 && (
                    <div style={{ marginTop: '10px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.62rem', color: 'var(--concrete)', fontFamily: 'var(--font-mono)', marginBottom: 2 }}>
                        <span>Progress</span><span>{pct}% Paid</span>
                      </div>
                      <div className="ppv-track">
                        <div className="ppv-fill" style={{ width: `${Math.min(pct, 100)}%`, background: fillColor }} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Footer reassurance note */}
      <div style={{
        marginTop: 'var(--sp-xl)',
        padding: '14px 18px',
        background: 'var(--paper-2)',
        borderRadius: 'var(--radius)',
        borderLeft: '4px solid var(--gold)',
        fontSize: '0.75rem',
        color: 'var(--concrete)'
      }}>
        This payment statement is managed and certified by <strong style={{ color: 'var(--ink)' }}>Omji Construction / Omji Infra LLP</strong>.
        All calculations, milestone percentages, and payment receipts are recorded in real-time. For questions, please reach out to your project supervisor.
      </div>
    </div>
  );
}
