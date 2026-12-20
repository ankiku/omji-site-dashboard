import { useState, useEffect, useCallback } from 'react';
import { getClientInsights, updateClientRequest, generateProjectDigest } from '../services/localStorageService';
import { formatRelativeTime, buildWhatsAppUrl } from '../utils/clientInsights';
import { useToast } from '../contexts/ToastContext';

export default function ClientPortalInsights({ project, projectId, canEdit, onJumpToDrawings }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [savingReqId, setSavingReqId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [showDigestPreview, setShowDigestPreview] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await getClientInsights(projectId);
      setData(res);
    } catch {
      // Silently ignore if unauthorized or offline
    }
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const res = await getClientInsights(projectId);
        if (active) setData(res);
      } catch {
        // Silently ignore if unauthorized or offline
      }
      if (active) setLoading(false);
    };
    run();
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      run();
    }, 15000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [projectId]);

  const handleCopyLink = async () => {
    try {
      const url = `${window.location.origin}/p/${project.slug}`;
      await navigator.clipboard.writeText(url);
      toast.success('Client share URL copied!');
    } catch {
      toast.info(`/p/${project.slug}`);
    }
  };

  const handleCopyDigest = async () => {
    try {
      await navigator.clipboard.writeText(data?.digestPreview || '');
      toast.success('Weekly WhatsApp digest copied!');
    } catch {
      toast.error('Could not copy digest text');
    }
  };

  const handleGenerateDigest = async () => {
    setGenerating(true);
    try {
      const res = await generateProjectDigest(projectId, { sendWebhook: true });
      if (res?.webhookResult?.sent) {
        toast.success('Digest generated & sent to configured webhook!');
      } else {
        toast.success('Weekly digest snapshot saved — ready to copy or share on WhatsApp!');
      }
      await load();
      setShowDigestPreview(true);
    } catch (err) {
      toast.error(err.message || 'Failed to generate digest');
    }
    setGenerating(false);
  };

  const handleUpdateRequest = async (reqItem, nextStatus) => {
    setSavingReqId(reqItem.id);
    try {
      const draft = replyDrafts[reqItem.id];
      await updateClientRequest(projectId, reqItem.id, {
        status: nextStatus,
        ...(draft !== undefined ? { teamReply: draft } : {}),
      });
      toast.success('Client request updated');
      await load();
    } catch (err) {
      toast.error(err.message || 'Update failed');
    }
    setSavingReqId(null);
  };

  if (loading || !data) return null;

  const { analytics, requests = [], reviewedDrawings = [], digestPreview = '', digests = [], webhookConfigured } = data;
  const openRequests = requests.filter(r => r.status !== 'Resolved');
  const topTab = Object.entries(analytics?.tabCounts || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  const whatsappHref = buildWhatsAppUrl(project?.managerPhone || '', digestPreview);

  return (
    <div className="section card-premium cpi-panel" style={{ marginBottom: 'var(--sp-lg)', padding: 'var(--sp-md)' }}>
      <div className="section-header" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="section-title" style={{ fontSize: '0.85rem' }}>🌐 Client Portal Insights &amp; Automation</h2>
          <p className="mono" style={{ fontSize: '0.68rem', color: 'var(--concrete)', marginTop: 4 }}>
            Live engagement, client sign-offs, inquiries &amp; weekly WhatsApp digest
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleCopyLink}>
            Copy Link
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowDigestPreview(v => !v)}>
            {showDigestPreview ? 'Hide Digest' : 'Weekly Digest'}
          </button>
          {canEdit && (
            <button type="button" className="btn btn-primary btn-sm" onClick={handleGenerateDigest} disabled={generating}>
              {generating ? 'Generating...' : '⚡ Generate Digest'}
            </button>
          )}
        </div>
      </div>

      {/* Mini KPI row */}
      <div className="cpi-kpi-row">
        <div className="cpi-kpi">
          <span className="cpi-kpi-lbl">Portal Views</span>
          <strong>{analytics?.totalViews || 0}</strong>
          <span className="cpi-kpi-sub">
            {analytics?.lastViewedAt ? `Last: ${formatRelativeTime(analytics.lastViewedAt)}` : 'Not opened yet'}
          </span>
        </div>
        <div className="cpi-kpi">
          <span className="cpi-kpi-lbl">Top Section</span>
          <strong style={{ textTransform: 'capitalize' }}>{topTab || '—'}</strong>
          <span className="cpi-kpi-sub">
            {analytics?.lastTab ? `Last tab: ${analytics.lastTab}` : 'No tab activity'}
          </span>
        </div>
        <div className="cpi-kpi">
          <span className="cpi-kpi-lbl">Drawing Sign-offs</span>
          <strong>{reviewedDrawings.length}</strong>
          <span className="cpi-kpi-sub">
            {reviewedDrawings.filter(d => d.clientReview?.decision === 'Revision Requested').length} revision requested
          </span>
        </div>
        <div className="cpi-kpi">
          <span className="cpi-kpi-lbl">Client Inquiries</span>
          <strong style={{ color: openRequests.length > 0 ? 'var(--rust)' : 'var(--green)' }}>
            {openRequests.length} Open
          </strong>
          <span className="cpi-kpi-sub">{requests.length} total received</span>
        </div>
      </div>

      {/* Weekly Digest Preview & WhatsApp Dispatch */}
      {showDigestPreview && (
        <div className="cpi-digest-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <strong style={{ fontSize: '0.78rem' }}>
              Formatted Weekly Digest {webhookConfigured ? '· Webhook Active' : '· Manual WhatsApp / Copy'}
            </strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={handleCopyDigest}>Copy Text</button>
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm" style={{ textDecoration: 'none' }}>
                Send via WhatsApp
              </a>
            </div>
          </div>
          <pre className="cpi-digest-pre">{digestPreview}</pre>
          {digests.length > 0 && (
            <div className="mono" style={{ fontSize: '0.65rem', color: 'var(--concrete)', marginTop: 8 }}>
              Last generated: {formatRelativeTime(digests[0].createdAt)} ({digests[0].trigger}) · {digests[0].webhookStatus}
            </div>
          )}
        </div>
      )}

      {/* Client Drawing Reviews */}
      {reviewedDrawings.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span className="mono" style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--concrete)', textTransform: 'uppercase' }}>
              Recent Client Drawing Sign-offs
            </span>
            <button type="button" className="cp-link-btn" onClick={onJumpToDrawings}>Open Drawings →</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {reviewedDrawings.slice(0, 3).map(d => (
              <div key={d.id} className="cpi-row-card">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ fontSize: '0.8rem' }}>{d.title}</strong>
                  <div className="mono" style={{ fontSize: '0.64rem', color: 'var(--concrete)' }}>
                    {d.clientReview?.reviewerName || 'Client'} · {formatRelativeTime(d.clientReview?.reviewedAt)}
                    {d.clientReview?.comment ? ` · "${d.clientReview.comment}"` : ''}
                  </div>
                </div>
                <span className={`cpi-pill ${d.clientReview?.decision === 'Approved' ? 'ok' : 'warn'}`}>
                  {d.clientReview?.decision}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Open Client Inquiries */}
      {requests.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <span className="mono" style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--concrete)', textTransform: 'uppercase', display: 'block', marginBottom: 6 }}>
            Client Questions &amp; Feedback
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {requests.slice(0, 4).map(r => (
              <div key={r.id} className="cpi-req-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <strong style={{ fontSize: '0.82rem' }}>{r.subject}</strong>
                    <div className="mono" style={{ fontSize: '0.63rem', color: 'var(--concrete)' }}>
                      {r.clientName || 'Client'} · {r.category} · {formatRelativeTime(r.createdAt)}
                      {r.phone ? ` · ${r.phone}` : ''}
                    </div>
                  </div>
                  <span className={`cpi-pill ${r.status === 'Resolved' ? 'ok' : r.status === 'In Progress' ? 'mid' : 'warn'}`}>
                    {r.status || 'Open'}
                  </span>
                </div>
                <p style={{ fontSize: '0.78rem', color: 'var(--ink-light)', margin: '6px 0' }}>{r.message}</p>
                {canEdit && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    <input
                      className="form-input"
                      style={{ flex: 1, minWidth: 180, padding: '6px 10px', fontSize: '0.75rem' }}
                      placeholder="Write reply visible to client..."
                      value={replyDrafts[r.id] !== undefined ? replyDrafts[r.id] : (r.teamReply || '')}
                      onChange={e => setReplyDrafts(p => ({ ...p, [r.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={savingReqId === r.id}
                      onClick={() => handleUpdateRequest(r, 'In Progress')}
                    >
                      Save Reply
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingReqId === r.id}
                      onClick={() => handleUpdateRequest(r, 'Resolved')}
                    >
                      Resolve
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
