/**
 * Shared server-side analytics & executive metrics calculator for
 * public snapshots, OpenGraph previews, and automated weekly digests.
 */

const CLIENT_PAY_TYPES = [
  'Client Payment', 'Advance', 'Retention', 'Final Bill',
  'Client Direct Payment (to Vendor)', 'Vendor', 'Omji Cash/RTGS',
];

function filterValidTasks(tasks) {
  if (!Array.isArray(tasks)) return [];
  return tasks.filter(t => {
    if (!t || !t.taskNo) return true;
    const no = String(t.taskNo).trim().toLowerCase();
    return !(
      no.endsWith(':') ||
      no.includes('client') ||
      no.includes('location') ||
      no.includes('architect') ||
      no.includes('building type') ||
      no.includes('footprint') ||
      no.includes('project start') ||
      no.includes('target handover') ||
      no === 'task no.' ||
      no === 'task no' ||
      no === 'activity description' ||
      (t.phase && String(t.phase).includes('|'))
    );
  });
}

function parseDateSafe(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function computeProjectInsights(project, rawTasks = [], photos = [], payments = [], paymentSchedule = []) {
  const tasks = filterValidTasks(rawTasks);
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const weekAhead = new Date(now.getTime() + 7 * 86400000);

  const total = tasks.length;
  const completed = tasks.filter(t => t.status === 'Completed').length;
  const inProgress = tasks.filter(t => t.status === 'In Progress').length;
  const delayed = tasks.filter(t => t.status === 'Delayed').length;
  const notStarted = tasks.filter(t => t.status === 'Not Started').length;
  const percentComplete = total > 0 ? Math.round((completed / total) * 100) : 0;

  // Compute active phase
  const activeTask = tasks.find(t => t.status === 'In Progress') || tasks.find(t => t.status === 'Not Started');
  const activePhase = total === 0 ? 'Not Started' : (activeTask ? (activeTask.phase || 'General') : 'All Complete');

  // Schedule health score (0-100)
  const delayRatio = total > 0 ? delayed / total : 0;
  let healthScore = Math.max(0, Math.min(100, Math.round(100 - delayRatio * 120)));

  // Velocity & projected handover
  const startDate = parseDateSafe(project?.startDate);
  const targetHandover = parseDateSafe(project?.targetHandover);
  const daysRemaining = targetHandover ? Math.ceil((targetHandover - now) / 86400000) : null;

  let projectedHandover = null;
  let scheduleVarianceDays = null;
  let healthLabel = 'On Schedule';

  if (total > 0 && startDate && percentComplete > 0 && percentComplete < 100) {
    const elapsedDays = Math.max(1, (now - startDate) / 86400000);
    const ratePerDay = completed / elapsedDays;
    if (ratePerDay > 0.01) {
      const remainingDays = (total - completed) / ratePerDay;
      projectedHandover = new Date(now.getTime() + remainingDays * 86400000).toISOString();
      if (targetHandover) {
        scheduleVarianceDays = Math.round((new Date(projectedHandover) - targetHandover) / 86400000);
      }
    }
  }

  if (percentComplete === 100) {
    healthLabel = 'Completed';
    healthScore = 100;
  } else if (delayed > 0 || (scheduleVarianceDays !== null && scheduleVarianceDays > 14)) {
    healthLabel = 'Needs Attention';
    if (scheduleVarianceDays !== null && scheduleVarianceDays > 14) {
      healthScore = Math.min(healthScore, 72);
    }
  } else if (scheduleVarianceDays !== null && scheduleVarianceDays <= -7) {
    healthLabel = 'Ahead of Schedule';
    healthScore = Math.min(100, Math.max(healthScore, 95));
  } else if (daysRemaining !== null && daysRemaining < 0 && percentComplete < 100) {
    healthLabel = 'Past Target Date';
    healthScore = Math.min(healthScore, 60);
  }

  // Completed in last 7 days
  const completedThisWeek = tasks
    .filter(t => {
      if (t.status !== 'Completed') return false;
      const doneAt = parseDateSafe(t.actualFinish || t.updatedAt);
      return doneAt && doneAt >= weekAgo && doneAt <= now;
    })
    .slice(0, 10)
    .map(t => ({ id: t.id, taskNo: t.taskNo, activity: t.activity, phase: t.phase, actualFinish: t.actualFinish || t.updatedAt }));

  // Coming up next 7 days
  const upcomingNextWeek = tasks
    .filter(t => {
      if (t.status === 'Completed') return false;
      const fin = parseDateSafe(t.plannedFinish);
      const start = parseDateSafe(t.plannedStart);
      return (fin && fin >= now && fin <= weekAhead) || (start && start >= now && start <= weekAhead);
    })
    .slice(0, 10)
    .map(t => ({ id: t.id, taskNo: t.taskNo, activity: t.activity, phase: t.phase, status: t.status, plannedStart: t.plannedStart, plannedFinish: t.plannedFinish }));

  // Payment summary (client-safe)
  let contractValue = 0;
  let totalPaid = 0;
  if (Array.isArray(paymentSchedule) && paymentSchedule.length > 0) {
    for (const p of paymentSchedule) {
      contractValue += Number(p.contractValue || 0);
      for (const m of p.milestones || []) {
        totalPaid += Number(m.amountReceived || 0);
      }
    }
  } else if (Array.isArray(payments) && payments.length > 0) {
    const clientPays = payments.filter(p => CLIENT_PAY_TYPES.includes(p.type));
    for (const p of clientPays) {
      contractValue += Number(p.amount || 0);
      const paidAmt = p.status === 'Paid' && (!p.paidAmount || Number(p.paidAmount) === 0)
        ? Number(p.amount || 0)
        : Number(p.paidAmount || 0);
      totalPaid += paidAmt;
    }
  }
  const balanceDue = Math.max(0, contractValue - totalPaid);
  const paymentPct = contractValue > 0 ? Math.round((totalPaid / contractValue) * 100) : 0;

  // Latest photo
  const sortedPhotos = [...(Array.isArray(photos) ? photos : [])].sort(
    (a, b) => (parseDateSafe(b.createdAt || b.date)?.getTime() || 0) - (parseDateSafe(a.createdAt || a.date)?.getTime() || 0)
  );
  const latestPhoto = sortedPhotos[0] || null;

  // Latest updated timestamp across tasks/photos
  const timestamps = [
    parseDateSafe(project?.updatedAt)?.getTime() || 0,
    ...tasks.map(t => parseDateSafe(t.updatedAt)?.getTime() || 0),
    ...sortedPhotos.slice(0, 5).map(p => parseDateSafe(p.createdAt || p.date)?.getTime() || 0),
  ];
  const lastUpdatedTs = Math.max(0, ...timestamps);
  const lastUpdated = lastUpdatedTs > 0 ? new Date(lastUpdatedTs).toISOString() : new Date().toISOString();

  return {
    total,
    completed,
    inProgress,
    delayed,
    notStarted,
    percentComplete,
    activePhase,
    healthScore,
    healthLabel,
    daysRemaining,
    projectedHandover,
    scheduleVarianceDays,
    completedThisWeek,
    upcomingNextWeek,
    photoCount: sortedPhotos.length,
    latestPhotoUrl: latestPhoto?.url || null,
    paymentSummary: {
      contractValue,
      totalPaid,
      balanceDue,
      paymentPct,
    },
    lastUpdated,
  };
}

function buildWhatsAppDigestText(project, insights, origin = '') {
  const url = origin ? `${origin}/p/${project.slug}` : `/p/${project.slug}`;
  const fmtDate = (val) => {
    const d = parseDateSafe(val);
    if (!d) return 'TBD';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

  const lines = [
    `*Omji Construction — Weekly Project Update*`,
    `Project: *${project.name}*`,
    project.clientName ? `Client: ${project.clientName}` : null,
    ``,
    `Overall Progress: *${insights.percentComplete}%* (${insights.completed}/${insights.total} tasks)`,
    `Active Phase: ${insights.activePhase}`,
    `Status: ${insights.healthLabel}${insights.delayed > 0 ? ` (${insights.delayed} delayed)` : ''}`,
    project.targetHandover ? `Target Handover: ${fmtDate(project.targetHandover)}` : null,
    `Total Site Photos: ${insights.photoCount}`,
  ].filter(v => v !== null);

  if (insights.completedThisWeek.length > 0) {
    lines.push('', '*Completed This Week:*');
    insights.completedThisWeek.slice(0, 5).forEach(t => {
      lines.push(`• ${t.activity}`);
    });
  }

  if (insights.upcomingNextWeek.length > 0) {
    lines.push('', '*Planned Next 7 Days:*');
    insights.upcomingNextWeek.slice(0, 5).forEach(t => {
      lines.push(`• ${t.activity}${t.plannedFinish ? ` (by ${fmtDate(t.plannedFinish)})` : ''}`);
    });
  }

  if (insights.paymentSummary.contractValue > 0) {
    lines.push(
      '',
      `Payment Status: ${fmtInr(insights.paymentSummary.totalPaid)} / ${fmtInr(insights.paymentSummary.contractValue)} (${insights.paymentSummary.paymentPct}%)`
    );
    if (insights.paymentSummary.balanceDue > 0) {
      lines.push(`Balance Due: ${fmtInr(insights.paymentSummary.balanceDue)}`);
    }
  }

  lines.push('', `View Live Dashboard, Photos & Drawings:`, url, '', `— Omji Construction Team`);
  return lines.join('\n');
}

function getEmptyAnalytics() {
  return {
    id: 'analytics',
    totalViews: 0,
    lastViewedAt: null,
    lastTab: 'dashboard',
    tabCounts: {},
    recentViews: [],
    dailyViews: {},
  };
}

module.exports = {
  CLIENT_PAY_TYPES,
  filterValidTasks,
  computeProjectInsights,
  buildWhatsAppDigestText,
  getEmptyAnalytics,
};
