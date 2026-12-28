import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import Topbar from '../components/Topbar';
import Lightbox from '../components/Lightbox';
import { compressImage } from '../utils/imageUtils';
import { useToast } from '../contexts/ToastContext';
import {
  getSupervisorTodayData,
  uploadSupervisorImage,
  addSupervisorPhoto,
  deleteSupervisorPhoto,
  addSupervisorCuring,
  deleteSupervisorCuring,
} from '../services/localStorageService';

export default function SupervisorUploadPage() {
  const { slug } = useParams();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [activeTab, setActiveTab] = useState('photos'); // 'photos' | 'curing'
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [caption, setCaption] = useState('');
  const [remarks, setRemarks] = useState('');
  const [pendingUrls, setPendingUrls] = useState([]);
  const [saving, setSaving] = useState(false);
  const [replacingItem, setReplacingItem] = useState(null);
  const [lightbox, setLightbox] = useState(null);

  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);

  const loadToday = useCallback(async ({ silent = false } = {}) => {
    try {
      const res = await getSupervisorTodayData(slug);
      if (!res) {
        if (!silent) {
          setNotFound(true);
          setLoading(false);
        }
        return;
      }
      setData(res);
      setNotFound(false);
      setLoading(false);
      document.title = `Supervisor Upload — ${res.project.name}`;
    } catch {
      if (!silent) setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const res = await getSupervisorTodayData(slug);
        if (!active) return;
        if (!res) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        setData(res);
        setLoading(false);
        document.title = `Supervisor Upload — ${res.project.name}`;
      } catch {
        if (active) setLoading(false);
      }
    };
    init();
    return () => { active = false; };
  }, [slug]);

  const handleSelectFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    setUploading(true);
    setUploadProgress(0);
    try {
      const urls = [];
      for (let i = 0; i < files.length; i++) {
        const compressed = await compressImage(files[i]);
        const res = await uploadSupervisorImage(slug, compressed);
        urls.push(res.url);
        setUploadProgress(Math.round(((i + 1) / files.length) * 100));
      }
      setPendingUrls(prev => [...prev, ...urls]);
      toast.success(`${urls.length} image(s) ready to save`);
    } catch (err) {
      toast.error(err.message || 'Upload failed');
    }
    setUploading(false);
    setUploadProgress(0);
  };

  const handleSaveUpload = async (e) => {
    e.preventDefault();
    if (pendingUrls.length === 0 || saving) return;
    setSaving(true);
    try {
      for (const url of pendingUrls) {
        if (activeTab === 'photos') {
          await addSupervisorPhoto(slug, { url, caption });
        } else {
          await addSupervisorCuring(slug, {
            photoUrl: url,
            remarks: remarks || 'Daily water curing completed',
          });
        }
      }
      toast.success(
        `${pendingUrls.length} ${activeTab === 'photos' ? 'site photo(s)' : 'curing photo(s)'} uploaded for today!`
      );
      setPendingUrls([]);
      setCaption('');
      setRemarks('');
      await loadToday({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Failed to save');
    }
    setSaving(false);
  };

  const handleDeleteToday = async (item) => {
    if (!window.confirm("Delete this today's photo?")) return;
    try {
      if (activeTab === 'photos') {
        await deleteSupervisorPhoto(slug, item.id);
      } else {
        await deleteSupervisorCuring(slug, item.id);
      }
      toast.success('Photo deleted');
      await loadToday({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Could not delete photo');
    }
  };

  const handleTriggerReplace = (item) => {
    setReplacingItem(item);
    replaceInputRef.current?.click();
  };

  const handleReplaceFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !replacingItem) return;
    const target = replacingItem;
    setReplacingItem(null);

    setUploading(true);
    try {
      const compressed = await compressImage(file);
      const { url } = await uploadSupervisorImage(slug, compressed);
      if (activeTab === 'photos') {
        await addSupervisorPhoto(slug, { url, caption: target.caption || '' });
        await deleteSupervisorPhoto(slug, target.id);
      } else {
        await addSupervisorCuring(slug, {
          photoUrl: url,
          remarks: target.remarks || 'Daily water curing completed',
        });
        await deleteSupervisorCuring(slug, target.id);
      }
      toast.success('Photo re-uploaded!');
      await loadToday({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Re-upload failed');
    }
    setUploading(false);
  };

  if (loading) {
    return (
      <div className="client-portal">
        <Topbar publicMode />
        <div className="loader"><div className="spinner" /></div>
      </div>
    );
  }

  if (notFound || !data?.project) {
    return (
      <div className="client-portal">
        <Topbar publicMode />
        <div className="container page" style={{ textAlign: 'center', paddingTop: 72 }}>
          <h2>Project Not Found</h2>
          <p style={{ color: 'var(--concrete)', marginTop: 8 }}>
            Please check the supervisor link with your project manager.
          </p>
        </div>
      </div>
    );
  }

  const { project, today, photos = [], curing = [] } = data;
  const activeItems = activeTab === 'photos' ? photos : curing;
  const todayDisplay = new Date(today + 'T00:00:00').toLocaleDateString('en-IN', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  });

  return (
    <div className="client-portal">
      <Topbar publicMode projectName={project.name} project={project} />

      <div className="container cp-page" style={{ maxWidth: 820 }}>
        {/* Header Card */}
        <div className="cp-hero" style={{ padding: '20px 22px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="cp-hero-eyebrow" style={{ marginBottom: 6 }}>
                <span className="cp-live-pill is-live">
                  <span className="cp-live-dot" />
                  Supervisor Upload Portal
                </span>
                <span className="cp-updated-text">Today: {todayDisplay}</span>
              </div>
              <h1 className="cp-title" style={{ fontSize: '1.45rem' }}>{project.name}</h1>
              {project.location && (
                <div style={{ fontSize: '0.78rem', color: 'rgba(250,248,244,0.7)', marginTop: 4 }}>
                  📍 {project.location}
                </div>
              )}
            </div>
            <div style={{
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(184,147,90,0.35)',
              borderRadius: 10,
              padding: '8px 14px',
              textAlign: 'right',
              fontSize: '0.72rem',
              color: '#DEC18F',
            }}>
              <div>Today&apos;s Uploads Only</div>
              <strong style={{ color: '#fff', fontSize: '0.95rem' }}>
                {photos.length} Photos · {curing.length} Curing
              </strong>
            </div>
          </div>
        </div>

        {/* Two Tabs: Photo Log & Curing Log */}
        <div className="cp-tabs" style={{ marginBottom: 18 }}>
          <button
            type="button"
            className={`cp-tab ${activeTab === 'photos' ? 'active' : ''}`}
            onClick={() => { setActiveTab('photos'); setPendingUrls([]); }}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            📸 Photo Log <span className="cp-tab-count">{photos.length}</span>
          </button>
          <button
            type="button"
            className={`cp-tab ${activeTab === 'curing' ? 'active' : ''}`}
            onClick={() => { setActiveTab('curing'); setPendingUrls([]); }}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            💧 Curing Log <span className="cp-tab-count">{curing.length}</span>
          </button>
        </div>

        {/* Upload Form Card */}
        <div className="cp-card" style={{ marginBottom: 18 }}>
          <div className="cp-section-head">
            <h3>
              {activeTab === 'photos'
                ? 'Upload Today’s Site Photos'
                : 'Upload Today’s Water Curing Photos'}
            </h3>
            <span className="cp-pill-muted">{today}</span>
          </div>

          <form onSubmit={handleSaveUpload} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              onChange={handleSelectFiles}
              style={{ display: 'none' }}
            />
            <input
              ref={replaceInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleReplaceFile}
              style={{ display: 'none' }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || saving}
              style={{
                padding: '18px 16px',
                borderRadius: 10,
                border: '2px dashed var(--gold)',
                background: 'var(--gold-light)',
                color: 'var(--gold-dark)',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              {uploading
                ? `Compressing & Uploading... ${uploadProgress}%`
                : '📷 Tap to Take / Select Photos'}
            </button>

            {pendingUrls.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {pendingUrls.map((u, idx) => (
                  <div key={idx} style={{ position: 'relative', width: 76, height: 76, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--hairline)' }}>
                    <img src={u} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    <button
                      type="button"
                      onClick={() => setPendingUrls(p => p.filter((_, i) => i !== idx))}
                      style={{
                        position: 'absolute', top: 3, right: 3,
                        background: 'rgba(0,0,0,0.7)', color: '#fff',
                        border: 'none', borderRadius: '50%', width: 20, height: 20,
                        fontSize: 11, cursor: 'pointer'
                      }}
                    >✕</button>
                  </div>
                ))}
              </div>
            )}

            {activeTab === 'photos' ? (
              <div className="form-group" style={{ margin: 0 }}>
                <label>Caption / Work Area (Optional)</label>
                <input
                  className="form-input"
                  value={caption}
                  onChange={e => setCaption(e.target.value)}
                  placeholder="e.g. First floor slab shuttering, Front elevation..."
                />
              </div>
            ) : (
              <div className="form-group" style={{ margin: 0 }}>
                <label>Curing Remarks (Optional)</label>
                <input
                  className="form-input"
                  value={remarks}
                  onChange={e => setRemarks(e.target.value)}
                  placeholder="e.g. Morning water curing on roof slab & columns"
                />
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={uploading || saving || pendingUrls.length === 0}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              {saving
                ? 'Saving...'
                : `✓ Save ${pendingUrls.length || ''} ${activeTab === 'photos' ? 'Site Photo(s)' : 'Curing Photo(s)'}`}
            </button>
          </form>
        </div>

        {/* Today's Uploaded Images (Older images are never shown) */}
        <div className="cp-card">
          <div className="cp-section-head">
            <h3>
              Today&apos;s {activeTab === 'photos' ? 'Site Photos' : 'Curing Photos'} ({activeItems.length})
            </h3>
            <span className="cp-pill-muted">Older days hidden</span>
          </div>

          {activeItems.length === 0 ? (
            <p className="cp-muted">
              No {activeTab === 'photos' ? 'site photos' : 'curing photos'} uploaded yet for today ({today}).
            </p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12 }}>
              {activeItems.map((item, idx) => {
                const imgUrl = activeTab === 'photos' ? item.url : item.photoUrl;
                const text = activeTab === 'photos'
                  ? (item.caption || 'Site photo')
                  : (item.remarks || 'Water curing');
                return (
                  <div
                    key={item.id}
                    style={{
                      border: '1px solid var(--hairline)',
                      borderRadius: 10,
                      overflow: 'hidden',
                      background: 'var(--paper-2)',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <div
                      style={{ height: 130, overflow: 'hidden', cursor: 'pointer', background: '#111' }}
                      onClick={() => setLightbox({
                        photos: activeItems.map(it => ({
                          url: activeTab === 'photos' ? it.url : it.photoUrl,
                          caption: activeTab === 'photos' ? it.caption : it.remarks,
                        })),
                        index: idx,
                      })}
                    >
                      <img src={imgUrl} alt={text} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </div>
                    <div style={{ padding: '8px 10px', flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {text}
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={uploading}
                          onClick={() => handleTriggerReplace(item)}
                          style={{ flex: 1, padding: '4px 6px', fontSize: '0.68rem', justifyContent: 'center' }}
                          title="Re-upload / replace this photo"
                        >
                          ↻ Re-upload
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={uploading}
                          onClick={() => handleDeleteToday(item)}
                          style={{ padding: '4px 8px', fontSize: '0.68rem', color: 'var(--rust)', borderColor: 'var(--rust)' }}
                          title="Delete today's photo"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {lightbox && (
        <Lightbox photos={lightbox.photos} initialIndex={lightbox.index} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}
