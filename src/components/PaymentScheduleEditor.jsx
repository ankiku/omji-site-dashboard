import React, { useState, useEffect, useMemo } from 'react';
import {
  subscribeToPaymentSchedule,
  addPaymentSchedule,
  updatePaymentSchedule,
  deletePaymentSchedule
} from '../services/localStorageService';
import { exportTableToPDF } from '../utils/pdfExporter';
import { useToast } from '../contexts/ToastContext';

export const STANDARD_SCHEDULE_TEMPLATE = [
  {
    phase: 'RCC Tank',
    contractValue: 0,
    order: 1,
    milestones: [
      { id: 'm_rcc_1', name: 'Footing Cast', percentOfPhase: 25, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_rcc_2', name: 'RCC Wall Cast', percentOfPhase: 30, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_rcc_3', name: 'Slab Cast', percentOfPhase: 35, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_rcc_4', name: 'Plaster Completion', percentOfPhase: 10, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' }
    ]
  },
  {
    phase: 'Ground Floor',
    contractValue: 0,
    order: 2,
    milestones: [
      { id: 'm_gf_1', name: 'Foundation', percentOfPhase: 25, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_gf_2', name: 'Brick Wall & Column Completion', percentOfPhase: 25, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_gf_3', name: 'Slab Cast', percentOfPhase: 40, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_gf_4', name: 'Plaster Completion', percentOfPhase: 10, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' }
    ]
  },
  {
    phase: 'First Floor',
    contractValue: 0,
    order: 3,
    milestones: [
      { id: 'm_ff_1', name: 'Brick Wall & Column Completion', percentOfPhase: 50, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_ff_2', name: 'Slab Cast', percentOfPhase: 40, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_ff_3', name: 'Plaster Completion', percentOfPhase: 10, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' }
    ]
  },
  {
    phase: 'Second Floor',
    contractValue: 0,
    order: 4,
    milestones: [
      { id: 'm_sf_1', name: 'Brick Wall & Column Completion', percentOfPhase: 50, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_sf_2', name: 'Slab Cast', percentOfPhase: 40, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_sf_3', name: 'Plaster Completion', percentOfPhase: 10, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' }
    ]
  },
  {
    phase: 'Third Floor',
    contractValue: 0,
    order: 5,
    milestones: [
      { id: 'm_tf_1', name: 'Brick Wall & Column Completion', percentOfPhase: 50, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_tf_2', name: 'Slab Cast', percentOfPhase: 40, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' },
      { id: 'm_tf_3', name: 'Plaster Completion', percentOfPhase: 10, amountReceived: 0, paymentDate: '', remarks: '', status: 'Pending' }
    ]
  }
];

const fmtAmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const fmtDate = (d) => {
  if (!d) return '—';
  try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return d; }
};

export default function PaymentScheduleEditor({ projectId, project, canEdit = true }) {
  const toast = useToast();
  const [schedule, setSchedule] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);

  // Modals & form state
  const [showPhaseModal, setShowPhaseModal] = useState(false);
  const [editPhase, setEditPhase] = useState(null);
  const [phaseForm, setPhaseForm] = useState({ phase: '', contractValue: '' });

  const [showMilestoneModal, setShowMilestoneModal] = useState(false);
  const [selectedPhaseId, setSelectedPhaseId] = useState(null);
  const [editMilestone, setEditMilestone] = useState(null);
  const [milestoneForm, setMilestoneForm] = useState({
    name: '',
    percentOfPhase: '',
    amountReceived: '',
    paymentDate: '',
    remarks: '',
    status: 'Pending'
  });

  // Inline edit state for quick values: { [phaseId]: contractValue }
  const [inlineValues, setInlineValues] = useState({});

  useEffect(() => {
    const unsub = subscribeToPaymentSchedule(projectId, (data) => {
      setSchedule(data || []);
      setLoading(false);
    });
    return () => unsub();
  }, [projectId]);

  // Totals calculations
  const { totalContractValue, totalReceived, totalBalance, overallPct, phaseStats } = useMemo(() => {
    let tVal = 0;
    let tRec = 0;

    const pStats = schedule.map((p) => {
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
      totalContractValue: tVal,
      totalReceived: tRec,
      totalBalance: tBal,
      overallPct: oPct,
      phaseStats: pStats
    };
  }, [schedule]);

  // 1-Click Template Setup
  const handleLoadStandardTemplate = async () => {
    if (schedule.length > 0) {
      if (!window.confirm('This will append the standard 5-phase schedule (RCC Tank + 4 Floors). Continue?')) {
        return;
      }
    }
    try {
      for (const item of STANDARD_SCHEDULE_TEMPLATE) {
        await addPaymentSchedule(projectId, item);
      }
      toast.success('Standard Client Payment Schedule loaded successfully!');
    } catch (err) {
      toast.error('Failed to load template: ' + err.message);
    }
  };

  // Phase CRUD
  const handleOpenPhaseModal = (p = null) => {
    if (p) {
      setEditPhase(p);
      setPhaseForm({ phase: p.phase, contractValue: String(p.contractValue || '') });
    } else {
      setEditPhase(null);
      setPhaseForm({ phase: '', contractValue: '' });
    }
    setShowPhaseModal(true);
  };

  const handleSavePhase = async (e) => {
    e.preventDefault();
    const name = phaseForm.phase.trim();
    if (!name) { toast.error('Phase name is required'); return; }
    const cVal = parseFloat(phaseForm.contractValue) || 0;

    try {
      if (editPhase) {
        await updatePaymentSchedule(projectId, editPhase.id, {
          ...editPhase,
          phase: name,
          contractValue: cVal
        });
        toast.success(`Phase "${name}" updated`);
      } else {
        await addPaymentSchedule(projectId, {
          phase: name,
          contractValue: cVal,
          order: schedule.length + 1,
          milestones: []
        });
        toast.success(`Phase "${name}" added`);
      }
      setShowPhaseModal(false);
    } catch (err) {
      toast.error('Failed: ' + err.message);
    }
  };

  const handleDeletePhase = async (phaseId, phaseName) => {
    if (!window.confirm(`Delete phase "${phaseName}" and all its milestones?`)) return;
    try {
      await deletePaymentSchedule(projectId, phaseId);
      toast.success(`Phase "${phaseName}" deleted`);
    } catch (err) {
      toast.error('Failed to delete phase: ' + err.message);
    }
  };

  // Quick save inline phase contract value
  const handleInlineContractValueChange = (phaseId, val) => {
    setInlineValues(prev => ({ ...prev, [phaseId]: val }));
  };

  const handleSaveInlineContractValue = async (phase) => {
    const newVal = inlineValues[phase.id];
    if (newVal === undefined) return;
    const num = parseFloat(newVal) || 0;
    try {
      await updatePaymentSchedule(projectId, phase.id, {
        ...phase,
        contractValue: num
      });
      toast.success(`Contract value updated for ${phase.phase}`);
      setInlineValues(prev => {
        const copy = { ...prev };
        delete copy[phase.id];
        return copy;
      });
    } catch (err) {
      toast.error('Failed to update: ' + err.message);
    }
  };

  // Milestone CRUD
  const handleOpenMilestoneModal = (phaseId, m = null) => {
    setSelectedPhaseId(phaseId);
    if (m) {
      setEditMilestone(m);
      setMilestoneForm({
        name: m.name || '',
        percentOfPhase: String(m.percentOfPhase || ''),
        amountReceived: String(m.amountReceived || ''),
        paymentDate: m.paymentDate || '',
        remarks: m.remarks || '',
        status: m.status || 'Pending'
      });
    } else {
      setEditMilestone(null);
      setMilestoneForm({
        name: '',
        percentOfPhase: '',
        amountReceived: '',
        paymentDate: '',
        remarks: '',
        status: 'Pending'
      });
    }
    setShowMilestoneModal(true);
  };

  const handleSaveMilestone = async (e) => {
    e.preventDefault();
    const phase = schedule.find(p => p.id === selectedPhaseId);
    if (!phase) return;

    const mName = milestoneForm.name.trim();
    if (!mName) { toast.error('Milestone name required'); return; }
    const pct = parseFloat(milestoneForm.percentOfPhase) || 0;
    const rec = parseFloat(milestoneForm.amountReceived) || 0;

    const updatedMilestones = [...(phase.milestones || [])];

    if (editMilestone) {
      const idx = updatedMilestones.findIndex(m => m.id === editMilestone.id);
      if (idx !== -1) {
        updatedMilestones[idx] = {
          ...updatedMilestones[idx],
          name: mName,
          percentOfPhase: pct,
          amountReceived: rec,
          paymentDate: milestoneForm.paymentDate,
          remarks: milestoneForm.remarks,
          status: rec > 0 ? (rec >= ((Number(phase.contractValue || 0) * pct) / 100) ? 'Paid' : 'Partially Paid') : milestoneForm.status
        };
      }
    } else {
      const newM = {
        id: `m_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        name: mName,
        percentOfPhase: pct,
        amountReceived: rec,
        paymentDate: milestoneForm.paymentDate,
        remarks: milestoneForm.remarks,
        status: rec > 0 ? 'Partially Paid' : 'Pending'
      };
      updatedMilestones.push(newM);
    }

    try {
      await updatePaymentSchedule(projectId, phase.id, {
        ...phase,
        milestones: updatedMilestones
      });
      toast.success(editMilestone ? 'Milestone updated' : 'Milestone added');
      setShowMilestoneModal(false);
    } catch (err) {
      toast.error('Failed to save milestone: ' + err.message);
    }
  };

  const handleDeleteMilestone = async (phaseId, milestoneId) => {
    const phase = schedule.find(p => p.id === phaseId);
    if (!phase) return;
    if (!window.confirm('Delete this milestone?')) return;

    const updatedMilestones = (phase.milestones || []).filter(m => m.id !== milestoneId);
    try {
      await updatePaymentSchedule(projectId, phase.id, {
        ...phase,
        milestones: updatedMilestones
      });
      toast.success('Milestone removed');
    } catch (err) {
      toast.error('Failed to remove milestone: ' + err.message);
    }
  };

  // Quick mark milestone as Paid or update Amount Received
  const handleQuickPaymentLog = async (phase, milestone, newReceivedAmt, newDate) => {
    const updatedMilestones = (phase.milestones || []).map(m => {
      if (m.id === milestone.id) {
        const rec = parseFloat(newReceivedAmt) || 0;
        const milestoneAmt = (Number(phase.contractValue || 0) * (Number(m.percentOfPhase || 0) / 100));
        return {
          ...m,
          amountReceived: rec,
          paymentDate: newDate || m.paymentDate || new Date().toISOString().split('T')[0],
          status: rec >= milestoneAmt && milestoneAmt > 0 ? 'Paid' : rec > 0 ? 'Partially Paid' : 'Pending'
        };
      }
      return m;
    });

    try {
      await updatePaymentSchedule(projectId, phase.id, {
        ...phase,
        milestones: updatedMilestones
      });
      toast.success('Payment logged');
    } catch (err) {
      toast.error('Failed to log payment: ' + err.message);
    }
  };

  // Export PDF
  const handleExportPDF = () => {
    const projectName = project?.name || 'Project';
    const clientName = project?.clientName || 'Client';

    const headers = [
      'Phase', 'Milestone', '% of Phase', 'Milestone Amount',
      'Amount Received', 'Balance', 'Payment Date', 'Remarks'
    ];

    const rows = [];
    phaseStats.forEach(p => {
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
        // Phase Subtotal row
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

    // Grand Total row
    rows.push([
      'GRAND TOTAL',
      '—',
      '—',
      fmtAmt(totalContractValue),
      fmtAmt(totalReceived),
      fmtAmt(totalBalance),
      '—',
      `${overallPct}% Collected`
    ]);

    const summaryHtml = `
      <div style="display:flex;gap:24px;text-align:right;">
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Client</div>
          <div style="font-size:0.95rem;font-weight:700;color:#1C1A17;">${clientName}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Total Contract</div>
          <div style="font-size:0.95rem;font-weight:800;color:#1C1A17;">${fmtAmt(totalContractValue)}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Received</div>
          <div style="font-size:0.95rem;font-weight:800;color:#22c55e;">${fmtAmt(totalReceived)}</div>
        </div>
        <div>
          <div style="font-size:0.65rem;color:#7C7468;font-weight:700;text-transform:uppercase;">Balance Due</div>
          <div style="font-size:0.95rem;font-weight:800;color:#ef4444;">${fmtAmt(totalBalance)}</div>
        </div>
      </div>
    `;

    exportTableToPDF(`${projectName} — Client Payment Schedule`, headers, rows, summaryHtml);
  };

  return (
    <div style={{
      background: 'var(--paper)',
      border: '1px solid var(--hairline)',
      borderRadius: 'var(--radius)',
      padding: '20px',
      marginBottom: 'var(--sp-xl)',
      boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
    }}>
      {/* Header bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderBottom: '1px solid var(--hairline)',
        paddingBottom: '14px',
        marginBottom: '16px',
        flexWrap: 'wrap',
        gap: '10px'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '1.25rem' }}>🏛️</span>
            <h3 style={{
              margin: 0,
              fontSize: '1rem',
              fontWeight: 800,
              color: 'var(--ink)',
              letterSpacing: '-0.01em',
              fontFamily: 'var(--font-display)'
            }}>
              OMJI CONSTRUCTION — CLIENT PAYMENT SCHEDULE
            </h3>
            <span style={{
              fontSize: '0.65rem',
              background: 'var(--gold-light)',
              color: 'var(--gold-dark)',
              padding: '2px 8px',
              borderRadius: 4,
              fontWeight: 800,
              border: '1px solid var(--gold)'
            }}>
              PHASE-WISE
            </span>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: 'var(--concrete)' }}>
            Yellow cells = enter values. All other cells calculate automatically. Client can view this in real-time.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {canEdit && (
            <>
              {schedule.length === 0 && (
                <button
                  type="button"
                  onClick={handleLoadStandardTemplate}
                  className="btn btn-primary btn-sm"
                  style={{
                    background: 'var(--gold-dark)',
                    borderColor: 'var(--gold-dark)',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.72rem',
                    fontWeight: 700
                  }}
                >
                  ⚡ Load 4-Floor + Tank Template
                </button>
              )}
              <button
                type="button"
                onClick={() => handleOpenPhaseModal()}
                className="btn btn-outline btn-sm"
                style={{ fontSize: '0.72rem', fontWeight: 700 }}
              >
                + Add Phase
              </button>
            </>
          )}

          {schedule.length > 0 && (
            <button
              type="button"
              onClick={handleExportPDF}
              className="btn btn-outline btn-sm"
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                border: '1px solid var(--gold)',
                background: 'var(--gold-light)',
                color: 'var(--gold-dark)'
              }}
            >
              📄 Download PDF
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsCollapsed(c => !c)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--concrete)',
              cursor: 'pointer',
              fontSize: '0.8rem',
              padding: '4px 8px'
            }}
            title={isCollapsed ? 'Expand Schedule' : 'Collapse Schedule'}
          >
            {isCollapsed ? '▼ Expand' : '▲ Minimize'}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <>
          {/* Executive Summary Cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '12px',
            marginBottom: '20px'
          }}>
            <div style={{
              background: 'var(--paper-2, #F9F7F2)',
              border: '1px solid var(--hairline)',
              borderRadius: 8,
              padding: '12px 14px'
            }}>
              <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>
                Total Contract Value
              </span>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--ink)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                {fmtAmt(totalContractValue)}
              </div>
              <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>
                Across {schedule.length} construction phase{schedule.length !== 1 ? 's' : ''}
              </span>
            </div>

            <div style={{
              background: 'var(--paper-2, #F9F7F2)',
              border: '1px solid rgba(34,197,94,0.25)',
              borderRadius: 8,
              padding: '12px 14px'
            }}>
              <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--green)', textTransform: 'uppercase', fontWeight: 700 }}>
                Total Amount Received
              </span>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--green)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                {fmtAmt(totalReceived)}
              </div>
              <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>
                {overallPct}% of contract received
              </span>
            </div>

            <div style={{
              background: 'var(--paper-2, #F9F7F2)',
              border: totalBalance > 0 ? '1px solid rgba(239,68,68,0.25)' : '1px solid var(--hairline)',
              borderRadius: 8,
              padding: '12px 14px'
            }}>
              <span className="mono" style={{ fontSize: '0.62rem', color: totalBalance > 0 ? 'var(--rust)' : 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>
                Balance Outstanding
              </span>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: totalBalance > 0 ? 'var(--rust)' : 'var(--concrete)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                {fmtAmt(totalBalance)}
              </div>
              <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)' }}>
                Remaining to collect from client
              </span>
            </div>

            <div style={{
              background: 'var(--paper-2, #F9F7F2)',
              border: '1px solid var(--hairline)',
              borderRadius: 8,
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="mono" style={{ fontSize: '0.62rem', color: 'var(--concrete)', textTransform: 'uppercase', fontWeight: 700 }}>
                  Collection Progress
                </span>
                <span className="mono" style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--gold-dark)' }}>
                  {overallPct}%
                </span>
              </div>
              <div style={{ height: 8, background: 'var(--hairline)', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{
                  height: '100%',
                  width: `${Math.min(overallPct, 100)}%`,
                  background: overallPct >= 100 ? 'var(--green)' : 'var(--gold)',
                  transition: 'width 0.4s ease'
                }} />
              </div>
            </div>
          </div>

          {/* TABLE 1: Phase-Wise Summary Table */}
          <div style={{ marginBottom: '24px' }}>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '8px'
            }}>
              <h4 style={{
                margin: 0,
                fontSize: '0.75rem',
                fontWeight: 800,
                color: 'var(--concrete)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                fontFamily: 'var(--font-mono)'
              }}>
                📊 Table 1 — Phase Summary & Contract Values
              </h4>
              <span style={{ fontSize: '0.68rem', color: 'var(--concrete)' }}>
                Enter Contract Value in the highlighted yellow cells
              </span>
            </div>

            <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 6 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#F4EFE6', borderBottom: '2px solid #D5CEBE', color: '#595349', textTransform: 'uppercase', fontSize: '0.68rem', fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    <th style={{ textAlign: 'left', padding: '10px 14px' }}>Phase</th>
                    <th style={{ padding: '10px 14px' }}>Contract Value (₹)</th>
                    <th style={{ padding: '10px 14px' }}>Amount Received (₹)</th>
                    <th style={{ padding: '10px 14px' }}>Balance (₹)</th>
                    <th style={{ padding: '10px 14px' }}>% Received</th>
                    {canEdit && <th style={{ textAlign: 'center', padding: '10px 14px' }}>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {phaseStats.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 6 : 5} style={{ textAlign: 'center', padding: '24px', color: 'var(--concrete)' }}>
                        No construction phases added yet.{' '}
                        {canEdit && (
                          <button
                            onClick={handleLoadStandardTemplate}
                            style={{
                              marginLeft: 8,
                              color: 'var(--gold-dark)',
                              fontWeight: 700,
                              textDecoration: 'underline',
                              background: 'transparent',
                              border: 'none',
                              cursor: 'pointer'
                            }}
                          >
                            Click to load 4-Floor + RCC Tank template
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    phaseStats.map((p) => {
                      const isEditingVal = inlineValues[p.id] !== undefined;
                      const displayVal = isEditingVal ? inlineValues[p.id] : p.contractValue;

                      return (
                        <tr key={p.id} style={{ borderBottom: '1px solid var(--hairline)', background: '#fff' }}>
                          <td style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 800, color: 'var(--ink)' }}>
                            {p.phase}
                            <div style={{ fontSize: '0.65rem', color: 'var(--concrete)', fontWeight: 500 }}>
                              {p.milestones.length} milestone{p.milestones.length !== 1 ? 's' : ''} ({p.totalMilestonePct}% allocated)
                            </div>
                          </td>

                          {/* Yellow highlighted cell for entering contract value */}
                          <td style={{ padding: '8px 14px' }}>
                            {canEdit ? (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                                <span style={{ fontSize: '0.75rem', color: '#927238', fontWeight: 700 }}>₹</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={displayVal}
                                  onChange={(e) => handleInlineContractValueChange(p.id, e.target.value)}
                                  onBlur={() => isEditingVal && handleSaveInlineContractValue(p)}
                                  onKeyDown={(e) => e.key === 'Enter' && handleSaveInlineContractValue(p)}
                                  placeholder="0"
                                  title="Yellow cell: enter contract value"
                                  style={{
                                    width: '120px',
                                    padding: '4px 8px',
                                    borderRadius: 4,
                                    border: '1.5px solid #F59E0B',
                                    background: '#FEF3C7', // yellow cell per user request
                                    color: '#78350F',
                                    fontWeight: 800,
                                    textAlign: 'right',
                                    fontFamily: 'var(--font-mono)',
                                    fontSize: '0.82rem'
                                  }}
                                />
                                {isEditingVal && (
                                  <button
                                    onClick={() => handleSaveInlineContractValue(p)}
                                    title="Save Contract Value"
                                    style={{
                                      padding: '3px 6px',
                                      background: '#F59E0B',
                                      color: '#fff',
                                      border: 'none',
                                      borderRadius: 4,
                                      cursor: 'pointer',
                                      fontSize: '0.7rem',
                                      fontWeight: 800
                                    }}
                                  >
                                    ✓
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span style={{ fontWeight: 800, fontFamily: 'var(--font-mono)' }}>{fmtAmt(p.contractValue)}</span>
                            )}
                          </td>

                          <td style={{ padding: '10px 14px', fontWeight: 800, color: p.amountReceived > 0 ? 'var(--green)' : 'var(--concrete)', fontFamily: 'var(--font-mono)' }}>
                            {fmtAmt(p.amountReceived)}
                          </td>
                          <td style={{ padding: '10px 14px', fontWeight: 800, color: p.balance > 0 ? 'var(--rust)' : 'var(--concrete)', fontFamily: 'var(--font-mono)' }}>
                            {fmtAmt(p.balance)}
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <div style={{ width: 44, height: 6, background: '#E5DFD3', borderRadius: 3, overflow: 'hidden' }}>
                                <div style={{ height: '100%', width: `${Math.min(p.percentReceived, 100)}%`, background: p.percentReceived >= 100 ? 'var(--green)' : 'var(--gold)' }} />
                              </div>
                              <span style={{ fontWeight: 800, fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: p.percentReceived > 0 ? 'var(--gold-dark)' : 'var(--concrete)' }}>
                                {p.percentReceived}%
                              </span>
                            </div>
                          </td>

                          {canEdit && (
                            <td style={{ textAlign: 'center', padding: '10px 14px' }}>
                              <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => handleOpenMilestoneModal(p.id)}
                                  className="btn btn-outline btn-sm"
                                  style={{ fontSize: '0.65rem', padding: '2px 6px' }}
                                  title="Add milestone under this phase"
                                >
                                  + Milestone
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenPhaseModal(p)}
                                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--concrete)', fontSize: '0.75rem' }}
                                  title="Rename Phase"
                                >
                                  ✏️
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePhase(p.id, p.phase)}
                                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--rust)', fontSize: '0.75rem' }}
                                  title="Delete Phase"
                                >
                                  🗑️
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#EDE6D8', borderTop: '2px solid #C5B9A2', fontWeight: 800, fontSize: '0.85rem' }}>
                    <td style={{ textAlign: 'left', padding: '12px 14px', color: 'var(--ink)' }}>TOTAL</td>
                    <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>{fmtAmt(totalContractValue)}</td>
                    <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>{fmtAmt(totalReceived)}</td>
                    <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: totalBalance > 0 ? 'var(--rust)' : 'var(--concrete)' }}>{fmtAmt(totalBalance)}</td>
                    <td style={{ padding: '12px 14px', fontFamily: 'var(--font-mono)', color: 'var(--gold-dark)' }}>{overallPct}%</td>
                    {canEdit && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* TABLE 2: Detailed Milestones Schedule Table */}
          <div>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '8px',
              flexWrap: 'wrap',
              gap: 8
            }}>
              <h4 style={{
                margin: 0,
                fontSize: '0.75rem',
                fontWeight: 800,
                color: 'var(--concrete)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                fontFamily: 'var(--font-mono)'
              }}>
                📋 Table 2 — Phase Milestones Breakdown & Payment Logs
              </h4>
              <span style={{ fontSize: '0.68rem', color: 'var(--concrete)' }}>
                Milestone Amount calculates automatically: Phase Contract Value × % of Phase
              </span>
            </div>

            <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 6 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#F4EFE6', borderBottom: '2px solid #D5CEBE', color: '#595349', textTransform: 'uppercase', fontSize: '0.68rem', fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    <th style={{ textAlign: 'left', padding: '10px 12px' }}>Phase</th>
                    <th style={{ textAlign: 'left', padding: '10px 12px' }}>Milestone</th>
                    <th style={{ padding: '10px 12px' }}>% of Phase</th>
                    <th style={{ padding: '10px 12px' }}>Milestone Amount (₹)</th>
                    <th style={{ padding: '10px 12px' }}>Amount Received (₹)</th>
                    <th style={{ padding: '10px 12px' }}>Balance (₹)</th>
                    <th style={{ textAlign: 'center', padding: '10px 12px' }}>Payment Date</th>
                    <th style={{ textAlign: 'left', padding: '10px 12px' }}>Remarks</th>
                    {canEdit && <th style={{ textAlign: 'center', padding: '10px 12px' }}>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {phaseStats.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 9 : 8} style={{ textAlign: 'center', padding: '24px', color: 'var(--concrete)' }}>
                        No schedule items yet. Click "+ Add Phase" or "Load 4-Floor + Tank Template" to begin.
                      </td>
                    </tr>
                  ) : (
                    phaseStats.map((p) => {
                      const milestones = p.milestones || [];
                      return (
                        <React.Fragment key={p.id}>
                          {milestones.length === 0 ? (
                            <tr style={{ borderBottom: '1px solid var(--hairline)', background: '#fff' }}>
                              <td style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 800 }}>{p.phase}</td>
                              <td colSpan={canEdit ? 8 : 7} style={{ textAlign: 'left', padding: '10px 12px', color: 'var(--concrete)', fontStyle: 'italic' }}>
                                No milestones added yet.{' '}
                                {canEdit && (
                                  <button
                                    onClick={() => handleOpenMilestoneModal(p.id)}
                                    style={{ color: 'var(--gold-dark)', textDecoration: 'underline', background: 'transparent', border: 'none', cursor: 'pointer', fontWeight: 700 }}
                                  >
                                    + Add Milestone
                                  </button>
                                )}
                              </td>
                            </tr>
                          ) : (
                            milestones.map((m, mIdx) => {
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
                                        padding: '10px 12px',
                                        fontWeight: 800,
                                        color: 'var(--ink)',
                                        verticalAlign: 'top',
                                        borderRight: '1px solid var(--hairline)',
                                        background: '#FAF8F5'
                                      }}
                                    >
                                      {p.phase}
                                      <div style={{ fontSize: '0.65rem', color: 'var(--concrete)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                                        Val: {fmtAmt(p.contractValue)}
                                      </div>
                                    </td>
                                  ) : null}

                                  <td style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: 'var(--ink)' }}>
                                    {m.name}
                                  </td>

                                  <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)', color: 'var(--concrete)' }}>
                                    {m.percentOfPhase}%
                                  </td>

                                  <td style={{ padding: '10px 12px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                                    {fmtAmt(milestoneAmt)}
                                  </td>

                                  {/* Amount Received */}
                                  <td style={{ padding: '8px 12px' }}>
                                    {canEdit ? (
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                                        <input
                                          type="number"
                                          min="0"
                                          step="any"
                                          defaultValue={m.amountReceived || ''}
                                          placeholder="0"
                                          onBlur={(e) => {
                                            const val = e.target.value;
                                            if (val !== String(m.amountReceived || '')) {
                                              handleQuickPaymentLog(p, m, val, m.paymentDate);
                                            }
                                          }}
                                          title="Enter amount received from client"
                                          style={{
                                            width: '95px',
                                            padding: '4px 6px',
                                            borderRadius: 4,
                                            border: '1.5px solid #F59E0B',
                                            background: '#FEF3C7', // yellow cell per user request
                                            color: '#78350F',
                                            fontWeight: 800,
                                            textAlign: 'right',
                                            fontFamily: 'var(--font-mono)',
                                            fontSize: '0.8rem'
                                          }}
                                        />
                                      </div>
                                    ) : (
                                      <span style={{ fontWeight: 800, color: mRec > 0 ? 'var(--green)' : 'var(--concrete)', fontFamily: 'var(--font-mono)' }}>
                                        {fmtAmt(mRec)}
                                      </span>
                                    )}
                                  </td>

                                  <td style={{ padding: '10px 12px', fontWeight: 800, color: mBal > 0 ? 'var(--rust)' : 'var(--green)', fontFamily: 'var(--font-mono)' }}>
                                    {fmtAmt(mBal)}
                                  </td>

                                  {/* Payment Date */}
                                  <td style={{ textAlign: 'center', padding: '8px 12px' }}>
                                    {canEdit ? (
                                      <input
                                        type="date"
                                        defaultValue={m.paymentDate || ''}
                                        onBlur={(e) => {
                                          if (e.target.value !== (m.paymentDate || '')) {
                                            handleQuickPaymentLog(p, m, m.amountReceived, e.target.value);
                                          }
                                        }}
                                        style={{
                                          padding: '2px 6px',
                                          fontSize: '0.72rem',
                                          border: '1px solid var(--hairline)',
                                          borderRadius: 4,
                                          background: 'var(--paper)',
                                          color: 'var(--ink)'
                                        }}
                                      />
                                    ) : (
                                      <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--concrete)' }}>
                                        {fmtDate(m.paymentDate)}
                                      </span>
                                    )}
                                  </td>

                                  <td style={{ textAlign: 'left', padding: '10px 12px', fontSize: '0.75rem', color: 'var(--concrete)' }}>
                                    {m.remarks || (isPaid ? '✅ Paid' : '—')}
                                  </td>

                                  {canEdit && (
                                    <td style={{ textAlign: 'center', padding: '10px 12px' }}>
                                      <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenMilestoneModal(p.id, m)}
                                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--concrete)', fontSize: '0.75rem' }}
                                          title="Edit milestone"
                                        >
                                          ✏️
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteMilestone(p.id, m.id)}
                                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--rust)', fontSize: '0.75rem' }}
                                          title="Delete milestone"
                                        >
                                          🗑️
                                        </button>
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })
                          )}

                          {/* Phase Subtotal Row */}
                          <tr style={{ background: '#FAF6EE', borderBottom: '2px solid #E2D9C8', fontWeight: 700, fontSize: '0.78rem' }}>
                            <td colSpan={2} style={{ textAlign: 'left', padding: '8px 12px', color: '#665C4F', textTransform: 'uppercase' }}>
                              ↳ {p.phase} Total
                            </td>
                            <td style={{ padding: '8px 12px', fontFamily: 'var(--font-mono)', color: '#665C4F' }}>
                              {p.totalMilestonePct}%
                            </td>
                            <td style={{ padding: '8px 12px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                              {fmtAmt(p.contractValue)}
                            </td>
                            <td style={{ padding: '8px 12px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>
                              {fmtAmt(p.amountReceived)}
                            </td>
                            <td style={{ padding: '8px 12px', fontFamily: 'var(--font-mono)', color: p.balance > 0 ? 'var(--rust)' : 'var(--green)' }}>
                              {fmtAmt(p.balance)}
                            </td>
                            <td colSpan={canEdit ? 3 : 2} style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--concrete)', fontSize: '0.72rem' }}>
                              {p.percentReceived}% Received
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#EDE6D8', borderTop: '2px solid #C5B9A2', fontWeight: 800, fontSize: '0.88rem' }}>
                    <td colSpan={3} style={{ textAlign: 'left', padding: '14px 12px', color: 'var(--ink)', textTransform: 'uppercase' }}>
                      GRAND TOTAL
                    </td>
                    <td style={{ padding: '14px 12px', fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                      {fmtAmt(totalContractValue)}
                    </td>
                    <td style={{ padding: '14px 12px', fontFamily: 'var(--font-mono)', color: 'var(--green)' }}>
                      {fmtAmt(totalReceived)}
                    </td>
                    <td style={{ padding: '14px 12px', fontFamily: 'var(--font-mono)', color: totalBalance > 0 ? 'var(--rust)' : 'var(--green)' }}>
                      {fmtAmt(totalBalance)}
                    </td>
                    <td colSpan={canEdit ? 3 : 2} style={{ textAlign: 'left', padding: '14px 12px', color: 'var(--gold-dark)', fontFamily: 'var(--font-mono)' }}>
                      {overallPct}% Collected Overall
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal: Add/Edit Phase */}
      {showPhaseModal && (
        <div className="modal-overlay" onClick={() => setShowPhaseModal(false)}>
          <div className="modal-content modal-sm" onClick={e => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="modal-header">
              <h3>{editPhase ? 'Edit Phase' : 'Add Construction Phase'}</h3>
              <button className="modal-close" onClick={() => setShowPhaseModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSavePhase}>
              <div className="form-group">
                <label>Phase Name *</label>
                <input
                  className="form-input"
                  value={phaseForm.phase}
                  onChange={e => setPhaseForm(p => ({ ...p, phase: e.target.value }))}
                  required
                  placeholder="e.g. Ground Floor, RCC Tank, First Floor"
                />
              </div>

              <div className="form-group">
                <label>Contract Value for this Phase (₹)</label>
                <input
                  className="form-input"
                  type="number"
                  min="0"
                  step="any"
                  value={phaseForm.contractValue}
                  onChange={e => setPhaseForm(p => ({ ...p, contractValue: e.target.value }))}
                  placeholder="e.g. 500000"
                />
              </div>

              <div className="modal-actions" style={{ marginTop: 16 }}>
                <button type="submit" className="btn btn-primary">
                  {editPhase ? '✓ Save Changes' : '+ Add Phase'}
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setShowPhaseModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add/Edit Milestone */}
      {showMilestoneModal && (
        <div className="modal-overlay" onClick={() => setShowMilestoneModal(false)}>
          <div className="modal-content modal-md" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>{editMilestone ? 'Edit Milestone' : 'Add Milestone'}</h3>
              <button className="modal-close" onClick={() => setShowMilestoneModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSaveMilestone}>
              <div className="form-group">
                <label>Milestone Name / Stage *</label>
                <input
                  className="form-input"
                  value={milestoneForm.name}
                  onChange={e => setMilestoneForm(p => ({ ...p, name: e.target.value }))}
                  required
                  placeholder="e.g. Footing Cast, Slab Cast, Plaster Completion"
                />
              </div>

              <div className="form-grid-2">
                <div className="form-group">
                  <label>% of Phase *</label>
                  <input
                    className="form-input"
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={milestoneForm.percentOfPhase}
                    onChange={e => setMilestoneForm(p => ({ ...p, percentOfPhase: e.target.value }))}
                    required
                    placeholder="e.g. 25, 40"
                  />
                </div>
                <div className="form-group">
                  <label>Amount Received (₹)</label>
                  <input
                    className="form-input"
                    type="number"
                    min="0"
                    step="any"
                    value={milestoneForm.amountReceived}
                    onChange={e => setMilestoneForm(p => ({ ...p, amountReceived: e.target.value }))}
                    placeholder="0"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="form-group">
                  <label>Payment Date</label>
                  <input
                    className="form-input"
                    type="date"
                    value={milestoneForm.paymentDate}
                    onChange={e => setMilestoneForm(p => ({ ...p, paymentDate: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <select
                    className="form-select"
                    value={milestoneForm.status}
                    onChange={e => setMilestoneForm(p => ({ ...p, status: e.target.value }))}
                  >
                    <option value="Pending">Pending</option>
                    <option value="Partially Paid">Partially Paid</option>
                    <option value="Paid">Paid</option>
                    <option value="Overdue">Overdue</option>
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label>Remarks / Notes</label>
                <input
                  className="form-input"
                  value={milestoneForm.remarks}
                  onChange={e => setMilestoneForm(p => ({ ...p, remarks: e.target.value }))}
                  placeholder="e.g. Paid via RTGS #1024"
                />
              </div>

              <div className="modal-actions" style={{ marginTop: 16 }}>
                <button type="submit" className="btn btn-primary">
                  {editMilestone ? '✓ Update Milestone' : '+ Add Milestone'}
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setShowMilestoneModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
