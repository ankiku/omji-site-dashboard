const { getProjects, getTasks, getPhotos, getModuleData, saveModuleData } = require('./db.js');
const { computeProjectInsights, buildWhatsAppDigestText } = require('./analytics.js');

// In-memory SSE subscriber registry: projectId -> Set<res>
const sseClients = new Map();

function registerSseClient(projectId, res) {
  if (!sseClients.has(projectId)) {
    sseClients.set(projectId, new Set());
  }
  const set = sseClients.get(projectId);
  set.add(res);

  return () => {
    set.delete(res);
    if (set.size === 0) {
      sseClients.delete(projectId);
    }
  };
}

function broadcastProjectUpdate(projectId, eventType = 'update', payload = {}) {
  const set = sseClients.get(projectId);
  if (!set || set.size === 0) return;
  const data = JSON.stringify({
    type: eventType,
    projectId,
    at: new Date().toISOString(),
    ...payload,
  });
  for (const res of set) {
    try {
      res.write(`event: project-update\ndata: ${data}\n\n`);
    } catch {
      set.delete(res);
    }
  }
}

async function postWebhookIfConfigured(payload) {
  const webhookUrl = process.env.DIGEST_WEBHOOK_URL || process.env.WHATSAPP_WEBHOOK_URL || '';
  if (!webhookUrl) {
    return { sent: false, reason: 'No DIGEST_WEBHOOK_URL / WHATSAPP_WEBHOOK_URL configured' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return {
      sent: response.ok,
      status: response.status,
      reason: response.ok ? 'Webhook delivered' : `Webhook returned HTTP ${response.status}`,
    };
  } catch (err) {
    return { sent: false, reason: err.message || 'Webhook delivery failed' };
  }
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

async function generateAndStoreDigest(project, { origin = '', trigger = 'manual', sendWebhook = true } = {}) {
  const [tasks, photos, payments, paymentSchedule] = await Promise.all([
    getTasks(project.id),
    getPhotos(project.id),
    getModuleData('payments', project.id),
    getModuleData('paymentSchedule', project.id),
  ]);

  const insights = computeProjectInsights(project, tasks, photos, payments, paymentSchedule);
  const message = buildWhatsAppDigestText(project, insights, origin);

  let webhookResult = { sent: false, reason: 'Webhook skipped' };
  if (sendWebhook) {
    webhookResult = await postWebhookIfConfigured({
      event: 'weekly_digest',
      trigger,
      projectId: project.id,
      projectName: project.name,
      slug: project.slug,
      clientName: project.clientName || '',
      managerPhone: project.managerPhone || '',
      message,
      insights,
      dashboardUrl: origin ? `${origin}/p/${project.slug}` : `/p/${project.slug}`,
      generatedAt: new Date().toISOString(),
    });
  }

  const digestRecord = {
    id: generateId(),
    trigger,
    createdAt: new Date().toISOString(),
    percentComplete: insights.percentComplete,
    delayed: insights.delayed,
    healthLabel: insights.healthLabel,
    message,
    webhookSent: webhookResult.sent,
    webhookStatus: webhookResult.reason,
  };

  const digests = await getModuleData('digests', project.id);
  const list = Array.isArray(digests) ? digests : [];
  list.unshift(digestRecord);
  // Keep latest 30 digests per project
  await saveModuleData('digests', project.id, list.slice(0, 30));

  return { digest: digestRecord, insights, webhookResult };
}

async function emitAutomationEvent(project, eventType, summary, extra = {}) {
  if (!project) return;
  await postWebhookIfConfigured({
    event: eventType,
    projectId: project.id,
    projectName: project.name,
    slug: project.slug,
    clientName: project.clientName || '',
    summary,
    at: new Date().toISOString(),
    ...extra,
  });
}

let schedulerTimer = null;

/**
 * Checks once per hour whether it is Friday 18:00 local server time (IST if TZ set)
 * and automatically generates/dispatches weekly client digests once per calendar week.
 */
function startWeeklyDigestScheduler() {
  if (schedulerTimer) return;
  const check = async () => {
    try {
      const now = new Date();
      // Default to Friday >= 17:00 server time; can be disabled via DISABLE_DIGEST_CRON=true
      if (process.env.DISABLE_DIGEST_CRON === 'true') return;
      if (now.getDay() !== 5 || now.getHours() < 17) return;

      const todayKey = now.toISOString().slice(0, 10);
      const origin = (process.env.PUBLIC_APP_URL || '').replace(/\/$/, '');
      const projects = await getProjects();
      for (const p of projects) {
        if (!p.slug) continue;
        const digests = await getModuleData('digests', p.id);
        const alreadySentToday = Array.isArray(digests) && digests.some(d =>
          d.trigger === 'scheduled_weekly' && String(d.createdAt || '').slice(0, 10) === todayKey
        );
        if (alreadySentToday) continue;
        await generateAndStoreDigest(p, { origin, trigger: 'scheduled_weekly', sendWebhook: true });
      }
    } catch (err) {
      console.error('Weekly digest scheduler error:', err.message);
    }
  };

  schedulerTimer = setInterval(check, 60 * 60 * 1000);
  if (schedulerTimer.unref) schedulerTimer.unref();
}

module.exports = {
  registerSseClient,
  broadcastProjectUpdate,
  generateAndStoreDigest,
  emitAutomationEvent,
  startWeeklyDigestScheduler,
};
