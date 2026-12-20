import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import Topbar from '../components/Topbar';
import StatusBadge from '../components/StatusBadge';
import ProgressBar from '../components/ProgressBar';
import Lightbox from '../components/Lightbox';
import ScheduleTab from '../components/ScheduleTab';
import GanttTimeline from '../components/GanttTimeline';
import PhotoLogTab from '../components/PhotoLogTab';
import DailySiteLog from '../components/DailySiteLog';
import CuringLog from '../components/CuringLog';
import QualityChecklist from '../components/QualityChecklist';
import VisualBuildingHub from '../components/VisualBuildingHub';
import DrawingRegister from '../components/DrawingRegister';
import PublicPaymentView from '../components/PublicPaymentView';
import {
  IconDashboard, IconBuilding, IconSchedule, IconTimeline,
  IconDrawings, IconPhotos, IconDailyLog, IconCuring,
  IconQuality, IconPayments, IconCamera, IconDownload,
  IconShare, IconMessage, IconStar, IconExternal, IconPhone
} from '../components/ClientIcons';
import {
  getPublicSnapshot, subscribeToPublicStream,
  trackPublicView, submitDrawingReview, submitClientRequest
} from '../services/localStorageService';
import {
  formatDate, computeProjectStats, getPhases, getFocusTask
} from '../utils/helpers';
import {
  formatRelativeTime, buildWhatsAppUrl,
  getCameraStreamKind, exportClientProgressPDF
} from '../utils/clientInsights';
import { getBrandLinks } from '../config/brandLinks';
import { useToast } from '../contexts/ToastContext';

const VALID_TABS = [
  'dashboard', 'visual', 'schedule', 'timeline', 'drawings',
  'photos', 'sitelog', 'curing', 'quality', 'payments', 'cameras'
];

function ProgressRing({ percent = 0, size = 104, stroke = 8 }) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor = clamped === 100 ? '#059669' : '#B8935A';

  return (
    <div className="cp-progress-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(184,147,90,0.18)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 0.7s cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="cp-progress-ring-text">
        <span className="cp-progress-ring-val">{clamped}%</span>
        <span className="cp-progress-ring-lbl">Done</span>
      </div>
    </div>
  );
}

export default function PublicViewPage() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [streamStatus, setStreamStatus] = useState('connecting');
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    return t && VALID_TABS.includes(t) ? t : 'dashboard';
  });
  const [phaseFilter, setPhaseFilter] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqForm, setReqForm] = useState({ category: 'General Query', subject: '', message: '', clientName: '', phone: '' });
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reviewBannerDismissed, setReviewBannerDismissed] = useState(false);
  const [scopeExpanded, setScopeExpanded] = useState(false);

  const initialTrackDone = useRef(false);
  const streamStatusRef = useRef('connecting');

  useEffect(() => {
    streamStatusRef.current = streamStatus;
  }, [streamStatus]);

  const loadSnapshot = useCallback(async ({ silent = false } = {}) => {
    try {
      const data = await getPublicSnapshot(slug);
      if (!data) {
        if (!silent) {
          setNotFound(true);
          setLoading(false);
        }
        return;
      }
      setSnapshot(data);
      setNotFound(false);
      setLoading(false);
      document.title = `${data.project.name} — Omji Construction`;
      setReqForm(prev => ({
        ...prev,
        clientName: prev.clientName || data.project.clientName || ''
      }));
    } catch {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    initialTrackDone.current = false;

    const fetchInitial = async () => {
      try {
        const data = await getPublicSnapshot(slug);
        if (!active) return;
        if (!data) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        setSnapshot(data);
        setNotFound(false);
        setLoading(false);
        document.title = `${data.project.name} — Omji Construction`;
        setReqForm(prev => ({
          ...prev,
          clientName: prev.clientName || data.project.clientName || ''
        }));
      } catch {
        if (active) setLoading(false);
      }
    };

    fetchInitial();

    // Real-time Server-Sent Events subscription
    const unsubscribe = subscribeToPublicStream(
      slug,
      () => { if (active) loadSnapshot({ silent: true }); },
      (status) => { if (active) setStreamStatus(status); }
    );

    // Visibility-aware fallback polling ONLY when SSE is not actively live
    const fallbackTimer = setInterval(() => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (streamStatusRef.current === 'live') return;
      loadSnapshot({ silent: true });
    }, 30000);

    return () => {
      active = false;
      unsubscribe();
      clearInterval(fallbackTimer);
    };
  }, [slug, loadSnapshot]);

  // Anonymous open & tab tracking
  useEffect(() => {
    if (!snapshot?.project) return;
    if (!initialTrackDone.current) {
      initialTrackDone.current = true;
      trackPublicView(slug, { event: 'open', tab: activeTab });
    }
  }, [snapshot?.project, slug, activeTab]);

  const handleSelectTab = (tabId) => {
    setActiveTab(tabId);
    const next = new URLSearchParams(searchParams);
    if (tabId === 'dashboard') next.delete('tab');
    else next.set('tab', tabId);
    setSearchParams(next, { replace: true });
    trackPublicView(slug, { event: 'tab', tab: tabId });
  };

  const project = snapshot?.project;
  const tasks = useMemo(() => snapshot?.tasks || [], [snapshot]);
  const photos = useMemo(() => snapshot?.photos || [], [snapshot]);
  const drawings = useMemo(() => snapshot?.drawings || [], [snapshot]);
  const curing = useMemo(() => snapshot?.curing || [], [snapshot]);
  const sitelog = useMemo(() => snapshot?.sitelog || [], [snapshot]);
  const checklists = useMemo(() => snapshot?.checklists || [], [snapshot]);
  const payments = useMemo(() => snapshot?.payments || [], [snapshot]);
  const paymentSchedule = useMemo(() => snapshot?.paymentSchedule || [], [snapshot]);
  const contacts = useMemo(() => snapshot?.contacts || [], [snapshot]);
  const clientRequests = useMemo(() => snapshot?.clientRequests || [], [snapshot]);
  const insights = snapshot?.insights || {};

  const phases = useMemo(() => getPhases(tasks), [tasks]);
  const focusTask = useMemo(() => getFocusTask(tasks), [tasks]);
  const links = useMemo(() => getBrandLinks(project), [project]);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success('Client dashboard link copied!');
    } catch {
      toast.info('Copy this link from your browser address bar.');
    }
  };

  const handleDrawingReview = async (drawingId, review) => {
    await submitDrawingReview(slug, drawingId, review);
    await loadSnapshot({ silent: true });
  };

  const handleSubmitRequest = async (e) => {
    e.preventDefault();
    setReqSubmitting(true);
    try {
      await submitClientRequest(slug, reqForm);
      toast.success('Message sent to Omji Construction team!');
      setReqForm(prev => ({ ...prev, subject: '', message: '' }));
      setShowRequestModal(false);
      await loadSnapshot({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Could not send message');
    }
    setReqSubmitting(false);
  };

  if (loading) {
    return (
      <div className="client-portal">
        <Topbar publicMode />
        <div className="container page">
          <div className="cp-skeleton cp-skeleton-hero" />
          <div className="cp-skeleton-row">
            <div className="cp-skeleton cp-skeleton-kpi" />
            <div className="cp-skeleton cp-skeleton-kpi" />
            <div className="cp-skeleton cp-skeleton-kpi" />
            <div className="cp-skeleton cp-skeleton-kpi" />
          </div>
          <div className="cp-skeleton cp-skeleton-block" />
        </div>
      </div>
    );
  }

  if (notFound || !project) {
    return (
      <div className="client-portal">
        <Topbar publicMode />
        <div className="container page" style={{ textAlign: 'center', paddingTop: '80px' }}>
          <h2 style={{ marginBottom: '12px' }}>Project Not Found</h2>
          <p style={{ color: 'var(--concrete)', maxWidth: 380, margin: '0 auto' }}>
            This client share link may have been updated or removed. Please contact Omji Construction for the latest link.
          </p>
        </div>
      </div>
    );
  }

  const hasCameras = Array.isArray(project.cameraUrls) && project.cameraUrls.length > 0;
  const pct = insights.percentComplete ?? computeProjectStats(tasks).percentComplete;
  const delayedCount = insights.delayed ?? 0;
  const paySummary = insights.paymentSummary || { contractValue: 0, totalPaid: 0, balanceDue: 0, paymentPct: 0 };
  const isHealthy = delayedCount === 0 && insights.healthLabel !== 'Needs Attention' && insights.healthLabel !== 'Past Target Date';

  const whatsappText = `Hi Omji Construction team, I'm checking my live dashboard for "${project.name}" (${activeTab} view) and had a quick question.`;
  const whatsappUrl = links.whatsappNumber ? buildWhatsAppUrl(links.whatsappNumber, whatsappText) : null;

  const tabs = [
    { id: 'dashboard', label: 'Overview', icon: IconDashboard },
    { id: 'visual', label: 'Building Hub', icon: IconBuilding },
    { id: 'schedule', label: 'Schedule', icon: IconSchedule },
    { id: 'timeline', label: 'Timeline', icon: IconTimeline },
    { id: 'drawings', label: 'Drawings', icon: IconDrawings, badge: drawings.length || null },
    { id: 'photos', label: 'Photos', icon: IconPhotos, badge: photos.length || null },
    { id: 'sitelog', label: 'Daily Log', icon: IconDailyLog },
    { id: 'curing', label: 'Curing', icon: IconCuring },
    { id: 'quality', label: 'Quality', icon: IconQuality },
    { id: 'payments', label: 'Payments', icon: IconPayments },
    { id: 'cameras', label: 'CCTV', icon: IconCamera, liveDot: hasCameras },
  ];

  const portfolioUrl = links.website.replace(/\/$/, '') + '/projects';

  return (
    <div className="client-portal">
      <Topbar publicMode projectName={project.name} project={project} />

      <div className="container cp-page">
        {/* ── Executive Hero Header ── */}
        <section className="cp-hero">
          <div className="cp-hero-top">
            <div className="cp-hero-main">
              <div className="cp-hero-eyebrow">
                <span className={`cp-live-pill ${streamStatus === 'live' ? 'is-live' : ''}`}>
                  <span className="cp-live-dot" />
                  {streamStatus === 'live' ? 'Live Portal' : 'Synced'}
                </span>
                <span className="cp-updated-text">
                  Updated {formatRelativeTime(insights.lastUpdated)}
                </span>
              </div>

              {project.clientName && (
                <div className="cp-greeting">Welcome, {project.clientName}</div>
              )}

              <h1 className="cp-title">{project.name}</h1>

              <div className="cp-meta-grid">
                <div className="cp-meta-item">
                  <span className="cp-meta-label">Architect</span>
                  <span className="cp-meta-val">{project.architectName || '—'}</span>
                </div>
                <div className="cp-meta-item">
                  <span className="cp-meta-label">Location</span>
                  <span className="cp-meta-val">{project.location || '—'}</span>
                </div>
                <div className="cp-meta-item">
                  <span className="cp-meta-label">Start Date</span>
                  <span className="cp-meta-val">{formatDate(project.startDate)}</span>
                </div>
                <div className="cp-meta-item">
                  <span className="cp-meta-label">Target Handover</span>
                  <span className="cp-meta-val">{formatDate(project.targetHandover)}</span>
                </div>
              </div>
            </div>

            <div className="cp-hero-side">
              <ProgressRing percent={pct} />
              <div className={`cp-health-stamp ${isHealthy ? 'ok' : 'warn'}`}>
                {insights.healthLabel || (delayedCount > 0 ? `${delayedCount} Delayed` : 'On Schedule')}
              </div>
              {insights.projectedHandover && pct > 0 && pct < 100 && (
                <div className="cp-projected-note">
                  Est. completion: {formatDate(insights.projectedHandover)}
                </div>
              )}
            </div>
          </div>

          {project.scopeOfWork && (
            <div className="cp-scope">
              <p className={scopeExpanded ? '' : 'cp-scope-clamped'}>
                {project.scopeOfWork}
              </p>
              {project.scopeOfWork.length > 180 && (
                <button
                  type="button"
                  className="cp-scope-toggle"
                  onClick={() => setScopeExpanded(v => !v)}
                >
                  {scopeExpanded ? 'Show less' : 'Read full scope'}
                </button>
              )}
            </div>
          )}

          {/* Action Bar */}
          <div className="cp-actions">
            <button
              type="button"
              className="cp-action-btn cp-action-primary"
              onClick={() => exportClientProgressPDF({ project, tasks, photos, insights })}
            >
              <IconDownload /> Progress PDF
            </button>

            <button
              type="button"
              className="cp-action-btn"
              onClick={() => setShowRequestModal(true)}
            >
              <IconMessage /> Ask Team
            </button>

            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="cp-action-btn cp-action-wa"
              >
                <IconPhone /> WhatsApp PM
              </a>
            )}

            <button
              type="button"
              className="cp-action-btn"
              onClick={handleCopyShareLink}
            >
              <IconShare /> Share
            </button>

            <a
              href={portfolioUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cp-action-btn cp-action-ghost"
            >
              Portfolio <IconExternal />
            </a>
          </div>
        </section>

        {/* ── Navigation Tab Strip (All Visible, Smooth Mobile Scroll) ── */}
        <nav className="cp-tabs" role="tablist" aria-label="Client portal sections">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                className={`cp-tab ${active ? 'active' : ''}`}
                onClick={() => handleSelectTab(t.id)}
              >
                <Icon size={14} />
                <span>{t.label}</span>
                {t.badge ? <span className="cp-tab-count">{t.badge}</span> : null}
                {t.liveDot ? <span className="cp-tab-live-dot" aria-label="Live" /> : null}
              </button>
            );
          })}
        </nav>

        {/* ── Tab Content ── */}
        <div className="cp-tab-panel">

          {/* 1. OVERVIEW */}
          {activeTab === 'dashboard' && (
            <>
              {/* Post-handover Google Review Prompt */}
              {pct >= 95 && !reviewBannerDismissed && (
                <div className="cp-review-banner">
                  <div className="cp-review-banner-left">
                    <span className="cp-review-stars" aria-hidden="true">
                      <IconStar /><IconStar /><IconStar /><IconStar /><IconStar />
                    </span>
                    <div>
                      <strong>Nearing Completion — How did we do?</strong>
                      <p>Your feedback helps other families trust Omji Construction with their dream project.</p>
                    </div>
                  </div>
                  <div className="cp-review-banner-actions">
                    <a
                      href={links.googleBusiness}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cp-action-btn cp-action-primary"
                    >
                      Rate on Google <IconExternal />
                    </a>
                    <button
                      type="button"
                      className="cp-dismiss-btn"
                      onClick={() => setReviewBannerDismissed(true)}
                      aria-label="Dismiss"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}

              {/* KPI Strip */}
              <div className="cp-kpi-grid">
                <div className="cp-kpi-card">
                  <div className="cp-kpi-label">Overall Progress</div>
                  <div className="cp-kpi-value cp-green">{pct}%</div>
                  <div className="cp-kpi-sub">{insights.completed || 0} of {insights.total || 0} tasks done</div>
                </div>
                <div className="cp-kpi-card">
                  <div className="cp-kpi-label">Active / Flagged</div>
                  <div className={`cp-kpi-value ${delayedCount > 0 ? 'cp-rust' : ''}`}>
                    {insights.inProgress || 0}
                    {delayedCount > 0 && <span className="cp-kpi-inline-warn"> · {delayedCount} delayed</span>}
                  </div>
                  <div className="cp-kpi-sub">Phase: {insights.activePhase || '—'}</div>
                </div>
                <div className="cp-kpi-card">
                  <div className="cp-kpi-label">To Handover</div>
                  <div className="cp-kpi-value">
                    {insights.daysRemaining !== null && insights.daysRemaining !== undefined
                      ? (insights.daysRemaining >= 0 ? `${insights.daysRemaining}d` : `${Math.abs(insights.daysRemaining)}d over`)
                      : '—'}
                  </div>
                  <div className="cp-kpi-sub">Target: {formatDate(project.targetHandover)}</div>
                </div>
                <div className="cp-kpi-card" onClick={() => handleSelectTab('photos')} style={{ cursor: 'pointer' }}>
                  <div className="cp-kpi-label">Site Photos</div>
                  <div className="cp-kpi-value">{photos.length}</div>
                  <div className="cp-kpi-sub">{drawings.length} drawings · {curing.length} curing logs</div>
                </div>
              </div>

              {/* Payment Snapshot Micro-Bar (when contract value exists) */}
              {paySummary.contractValue > 0 && (
                <div className="cp-card cp-pay-strip" onClick={() => handleSelectTab('payments')} style={{ cursor: 'pointer' }}>
                  <div className="cp-pay-strip-top">
                    <div>
                      <div className="cp-card-eyebrow">Payment Milestone Summary</div>
                      <div className="cp-pay-strip-nums">
                        <strong>₹{Number(paySummary.totalPaid).toLocaleString('en-IN')}</strong>
                        <span>paid of ₹{Number(paySummary.contractValue).toLocaleString('en-IN')}</span>
                      </div>
                    </div>
                    <div className="cp-pay-strip-right">
                      <span className="cp-pay-pct">{paySummary.paymentPct}%</span>
                      <span className="cp-pay-bal">
                        Balance: ₹{Number(paySummary.balanceDue).toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>
                  <div className="cp-progress-track">
                    <div className="cp-progress-fill" style={{ width: `${Math.min(100, paySummary.paymentPct)}%` }} />
                  </div>
                </div>
              )}

              {/* Focus Task + Latest Photo Preview */}
              <div className="cp-two-col">
                <div className="cp-card cp-focus">
                  <div className="cp-card-eyebrow">Current Active Focus</div>
                  {focusTask ? (
                    <>
                      <h3 className="cp-focus-title">{focusTask.activity}</h3>
                      <div className="cp-focus-meta">
                        <span>Task {focusTask.taskNo}</span>
                        <span>·</span>
                        <span>{focusTask.phase || 'General'}</span>
                        {focusTask.plannedFinish && (
                          <>
                            <span>·</span>
                            <span>Due {formatDate(focusTask.plannedFinish)}</span>
                          </>
                        )}
                      </div>
                      <div style={{ marginTop: 10 }}>
                        <StatusBadge status={focusTask.status} />
                      </div>
                    </>
                  ) : (
                    <p className="cp-muted">All scheduled tasks are complete or not yet added.</p>
                  )}
                </div>

                {photos.length > 0 && (
                  <div className="cp-card cp-latest-photo-card" onClick={() => handleSelectTab('photos')}>
                    <img src={photos[0].url} alt={photos[0].caption || 'Latest site photo'} />
                    <div className="cp-latest-photo-overlay">
                      <div className="cp-card-eyebrow" style={{ color: 'rgba(255,255,255,0.85)' }}>Latest Site Photo</div>
                      <div className="cp-latest-photo-cap">
                        {photos[0].caption || formatDate(photos[0].date || photos[0].createdAt)}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Weekly Digest: Completed This Week & Coming Up Next 7 Days */}
              <div className="cp-two-col">
                <div className="cp-card">
                  <div className="cp-section-head">
                    <h3>Completed This Week</h3>
                    <span className="cp-pill-muted">{(insights.completedThisWeek || []).length}</span>
                  </div>
                  {(insights.completedThisWeek || []).length === 0 ? (
                    <p className="cp-muted">No tasks marked completed in the last 7 days.</p>
                  ) : (
                    <ul className="cp-mini-list">
                      {insights.completedThisWeek.slice(0, 5).map(item => (
                        <li key={item.id}>
                          <span className="cp-dot cp-dot-green" />
                          <div className="cp-mini-list-text">
                            <strong>{item.activity}</strong>
                            <span>{item.phase || 'General'} · {formatDate(item.actualFinish)}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="cp-card">
                  <div className="cp-section-head">
                    <h3>Coming Up (Next 7 Days)</h3>
                    <span className="cp-pill-muted">{(insights.upcomingNextWeek || []).length}</span>
                  </div>
                  {(insights.upcomingNextWeek || []).length === 0 ? (
                    <p className="cp-muted">No tasks scheduled to start or finish in the next 7 days.</p>
                  ) : (
                    <ul className="cp-mini-list">
                      {insights.upcomingNextWeek.slice(0, 5).map(item => (
                        <li key={item.id} onClick={() => { setPhaseFilter(item.phase || null); handleSelectTab('schedule'); }} style={{ cursor: 'pointer' }}>
                          <span className={`cp-dot ${item.status === 'Delayed' ? 'cp-dot-rust' : item.status === 'In Progress' ? 'cp-dot-gold' : 'cp-dot-gray'}`} />
                          <div className="cp-mini-list-text">
                            <strong>{item.activity}</strong>
                            <span>{item.phase || 'General'}{item.plannedFinish ? ` · Target ${formatDate(item.plannedFinish)}` : ''}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Phase Progress List */}
              <div className="cp-card">
                <div className="cp-section-head">
                  <h3>Phase-Wise Progress</h3>
                  <button type="button" className="cp-link-btn" onClick={() => { setPhaseFilter(null); handleSelectTab('schedule'); }}>
                    View Full Schedule →
                  </button>
                </div>
                <div className="phase-progress-list">
                  {phases.map(phase => {
                    const ps = computeProjectStats(tasks.filter(t => t.phase === phase));
                    return (
                      <div
                        key={phase}
                        className="phase-progress-item cp-phase-item"
                        onClick={() => { setPhaseFilter(phase); handleSelectTab('schedule'); }}
                      >
                        <div className="phase-progress-header">
                          <span className="phase-progress-name">{phase}</span>
                          <span className="phase-progress-pct">{ps.percentComplete}%</span>
                        </div>
                        <ProgressBar percent={ps.percentComplete} />
                        <div className="mono" style={{ marginTop: 6, fontSize: '0.7rem', color: 'var(--concrete)' }}>
                          {ps.completed}/{ps.total} tasks{ps.delayed > 0 ? ` · ${ps.delayed} delayed` : ''}
                        </div>
                      </div>
                    );
                  })}
                  {phases.length === 0 && <div className="empty-state"><p>No tasks added yet.</p></div>}
                </div>
              </div>

              {/* Client Queries & Team Replies */}
              <div className="cp-card">
                <div className="cp-section-head">
                  <h3>Questions &amp; Updates</h3>
                  <button type="button" className="cp-link-btn" onClick={() => setShowRequestModal(true)}>
                    + Ask Team
                  </button>
                </div>
                {clientRequests.length === 0 ? (
                  <p className="cp-muted">
                    Have a question about progress, finishes, or drawings? Send us a note anytime and our team will reply right here.
                  </p>
                ) : (
                  <div className="cp-req-list">
                    {clientRequests.slice(0, 5).map(r => (
                      <div key={r.id} className="cp-req-item">
                        <div className="cp-req-head">
                          <strong>{r.subject}</strong>
                          <span className={`cp-req-status cp-req-${String(r.status || 'Open').toLowerCase().replace(/\s+/g, '-')}`}>
                            {r.status || 'Open'}
                          </span>
                        </div>
                        <div className="cp-req-meta">{r.category} · {formatRelativeTime(r.createdAt)}</div>
                        <p className="cp-req-msg">{r.message}</p>
                        {r.teamReply && (
                          <div className="cp-req-reply">
                            <span className="cp-req-reply-label">Omji Team Reply</span>
                            <p>{r.teamReply}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Project Team Contacts */}
              {contacts.length > 0 && (
                <div className="cp-card">
                  <div className="cp-section-head">
                    <h3>Project Team</h3>
                  </div>
                  <div className="cp-team-grid">
                    {contacts.slice(0, 6).map(c => (
                      <div key={c.id} className="cp-team-card">
                        <div className="cp-team-avatar">{(c.name || '?').slice(0, 1).toUpperCase()}</div>
                        <div className="cp-team-info">
                          <strong>{c.name}</strong>
                          <span>{c.role || c.company || 'Team Member'}</span>
                        </div>
                        {c.phone && (
                          <a href={`tel:${c.phone}`} className="cp-team-call" title={`Call ${c.name}`}>
                            <IconPhone size={14} />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* 2. VISUAL BUILDING HUB */}
          {activeTab === 'visual' && (
            <VisualBuildingHub
              tasks={tasks}
              drawings={drawings}
              projectId={project.id}
              project={project}
              externalPhotos={photos}
              onPhotoClick={(p, i) => setLightbox({ photos: p, index: i })}
            />
          )}

          {/* 3. SCHEDULE */}
          {activeTab === 'schedule' && (
            <ScheduleTab
              tasks={tasks}
              phases={phases}
              phaseFilter={phaseFilter}
              setPhaseFilter={setPhaseFilter}
              projectId={project.id}
              canEdit={false}
              externalPhotos={photos}
              onPhotoClick={(p, i) => setLightbox({ photos: p, index: i })}
            />
          )}

          {/* 4. TIMELINE (GANTT) */}
          {activeTab === 'timeline' && (
            <div className="cp-card" style={{ overflowX: 'auto' }}>
              <div className="cp-section-head">
                <h3>Master Schedule Timeline</h3>
                <span className="cp-pill-muted">Read-only</span>
              </div>
              <GanttTimeline tasks={tasks} phases={phases} />
            </div>
          )}

          {/* 5. DRAWINGS (WITH CLIENT APPROVAL / REVISION REQUEST) */}
          {activeTab === 'drawings' && (
            <DrawingRegister
              projectId={project.id}
              canEdit={false}
              project={project}
              externalDrawings={drawings}
              onClientReview={handleDrawingReview}
            />
          )}

          {/* 6. PHOTO LOG (WITH PHASE FILTER + BEFORE/AFTER COMPARE) */}
          {activeTab === 'photos' && (
            <PhotoLogTab
              photos={photos}
              tasks={tasks}
              phases={phases}
              projectId={project.id}
              canEdit={false}
              onPhotoClick={(p, i) => setLightbox({ photos: p, index: i })}
            />
          )}

          {/* 7. DAILY SITE LOG */}
          {activeTab === 'sitelog' && (
            <DailySiteLog
              projectId={project.id}
              canEdit={false}
              externalLogs={sitelog}
            />
          )}

          {/* 8. CURING LOG */}
          {activeTab === 'curing' && (
            <CuringLog
              projectId={project.id}
              canEdit={false}
              project={project}
              externalRecords={curing}
              onPhotoClick={(p, i) => setLightbox({ photos: p, index: i })}
            />
          )}

          {/* 9. QUALITY CHECKLISTS */}
          {activeTab === 'quality' && (
            <QualityChecklist
              projectId={project.id}
              canEdit={false}
              externalChecklists={checklists}
            />
          )}

          {/* 10. PAYMENTS */}
          {activeTab === 'payments' && (
            <PublicPaymentView
              payments={payments}
              contacts={contacts}
              project={project}
              paymentSchedule={paymentSchedule}
            />
          )}

          {/* 11. CCTV (FIXED DOUBLE-LOADING) */}
          {activeTab === 'cameras' && (
            <>
              {!hasCameras ? (
                <div className="cp-card" style={{ textAlign: 'center', padding: '56px 24px' }}>
                  <div style={{ marginBottom: 10, opacity: 0.45, display: 'flex', justifyContent: 'center' }}>
                    <IconCamera size={40} />
                  </div>
                  <h3 style={{ marginBottom: 6 }}>No Live Cameras Configured</h3>
                  <p className="cp-muted" style={{ maxWidth: 320, margin: '0 auto' }}>
                    Live CCTV camera feeds have not been connected to this project yet.
                  </p>
                </div>
              ) : (
                <div className="cp-camera-grid">
                  {project.cameraUrls.map((url, idx) => {
                    const kind = getCameraStreamKind(url);
                    return (
                      <div key={idx} className="cp-camera-card">
                        <div className="cp-camera-header">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="cp-live-dot" />
                            <strong>Camera {idx + 1}</strong>
                            <span className="cp-camera-badge">LIVE</span>
                          </div>
                          <a href={url} target="_blank" rel="noopener noreferrer" className="cp-link-btn">
                            Fullscreen <IconExternal />
                          </a>
                        </div>
                        <div className="cp-camera-frame">
                          {kind === 'image' ? (
                            <img src={url} alt={`Camera ${idx + 1} live stream`} />
                          ) : (
                            <iframe
                              src={url}
                              title={`Camera ${idx + 1}`}
                              allow="camera; autoplay; fullscreen"
                              allowFullScreen
                              loading="lazy"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* ── Branded Footer ── */}
        <footer className="cp-footer">
          <div className="cp-footer-brand">
            <img src="/logo.jpg" alt="Omji Construction" />
            <div>
              <strong>Omji Construction</strong>
              <span>Live Client Portal · {project.name}</span>
            </div>
          </div>
          <div className="cp-footer-links">
            <a href={links.instagram} target="_blank" rel="noopener noreferrer">Instagram</a>
            <a href={links.website} target="_blank" rel="noopener noreferrer">Website</a>
            <a href={links.googleBusiness} target="_blank" rel="noopener noreferrer">Google Business</a>
          </div>
        </footer>
      </div>

      {/* Ask Team / Feedback Modal */}
      {showRequestModal && (
        <div className="modal-overlay" onClick={() => setShowRequestModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>Ask the Project Team</h3>
              <button className="modal-close" onClick={() => setShowRequestModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSubmitRequest}>
              <div className="form-group">
                <label>Topic</label>
                <select
                  className="form-select"
                  value={reqForm.category}
                  onChange={e => setReqForm(p => ({ ...p, category: e.target.value }))}
                >
                  <option>General Query</option>
                  <option>Schedule Update</option>
                  <option>Drawing Question</option>
                  <option>Quality / Snag Note</option>
                  <option>Payment Clarification</option>
                  <option>Site Visit Request</option>
                </select>
              </div>
              <div className="form-group">
                <label>Subject *</label>
                <input
                  className="form-input"
                  required
                  value={reqForm.subject}
                  onChange={e => setReqForm(p => ({ ...p, subject: e.target.value }))}
                  placeholder="e.g. Confirming kitchen electrical point layout"
                />
              </div>
              <div className="form-group">
                <label>Message *</label>
                <textarea
                  className="form-textarea"
                  rows={4}
                  required
                  value={reqForm.message}
                  onChange={e => setReqForm(p => ({ ...p, message: e.target.value }))}
                  placeholder="Write your question or feedback..."
                />
              </div>
              <div className="form-grid-2">
                <div className="form-group">
                  <label>Your Name</label>
                  <input
                    className="form-input"
                    value={reqForm.clientName}
                    onChange={e => setReqForm(p => ({ ...p, clientName: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label>Phone (optional)</label>
                  <input
                    className="form-input"
                    value={reqForm.phone}
                    onChange={e => setReqForm(p => ({ ...p, phone: e.target.value }))}
                    placeholder="+91..."
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="submit" className="btn btn-primary" disabled={reqSubmitting}>
                  {reqSubmitting ? 'Sending...' : 'Send Message'}
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setShowRequestModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {lightbox && (
        <Lightbox photos={lightbox.photos} initialIndex={lightbox.index} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}
