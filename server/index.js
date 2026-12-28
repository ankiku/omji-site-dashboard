const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');

const multer = require('multer');
const sharp = require('sharp');
const {
  initDb, getProjects, saveProjects, getUsers, saveUsers,
  getTasks, saveTasks, getPhotos, savePhotos,
  getModuleData, saveModuleData, deleteProjectData
} = require('./db.js');
const {
  isBcryptHash, hashPassword, verifyPassword, stripPassword,
  resolveJwtSecret, isValidProjectId, isAllowedModuleName,
  sanitizeUploadExt, sanitizeText, escapeHtml,
  sanitizePublicProject, sanitizePublicContacts, createRateLimiter
} = require('./security.js');
const {
  CLIENT_PAY_TYPES, filterValidTasks, computeProjectInsights,
  buildWhatsAppDigestText, getEmptyAnalytics
} = require('./analytics.js');
const {
  registerSseClient, broadcastProjectUpdate,
  generateAndStoreDigest, emitAutomationEvent,
  startWeeklyDigestScheduler
} = require('./automation.js');

dotenv.config();

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'public', 'uploads');

// Ensure public/uploads directory exists on startup
if (!fs.existsSync(UPLOADS_DIR)) {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  } catch (err) {
    console.error('Warning: Could not create uploads directory (might be a read-only file system):', err.message);
  }
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Serve uploaded files statically
app.use('/uploads', express.static(UPLOADS_DIR));

const PORT = process.env.PORT || 5000;
const JWT_SECRET = resolveJwtSecret(DATA_DIR);

// Rate limiters for public write endpoints
const publicWriteLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
const publicTrackLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });

// ─── Multer Storage Configuration ───
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }
});

// ─── Image Processing Helper ───
async function processAndSaveImage(buffer, destDir, baseName) {
  const outputFilename = `${baseName}.webp`;
  const outputPath = path.join(destDir, outputFilename);

  await sharp(buffer)
    .rotate()
    .resize({
      width: 1920,
      height: 1920,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: 82 })
    .toFile(outputPath);

  return outputFilename;
}

// ─── Helper to generate IDs ───
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

// ─── Helper to compute public origin ───
function getRequestOrigin(req) {
  if (process.env.PUBLIC_APP_URL) return process.env.PUBLIC_APP_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return host ? `${proto}://${host}` : '';
}

// ─── Default Admin Seeding & Password Hash Migration ───
async function seedAndMigrateUsers() {
  const users = await getUsers();
  let modified = false;

  if (users.length === 0) {
    const initialPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'admin123';
    users.push({
      id: 'admin-001',
      email: 'admin@omji.in',
      password: await hashPassword(initialPassword),
      name: 'Admin',
      role: 'admin',
      assignedProjectIds: []
    });
    modified = true;
    console.log('Seeded default admin user: admin@omji.in (hashed)');
  } else {
    // Transparently upgrade any legacy plaintext passwords to bcrypt hashes
    for (const u of users) {
      if (u.password && !isBcryptHash(u.password)) {
        u.password = await hashPassword(u.password);
        modified = true;
      }
    }
    if (modified) {
      console.log('Migrated legacy user passwords to bcrypt hashes.');
    }
  }

  if (modified) {
    await saveUsers(users);
  }
}

// Initialize Database on Startup & Launch Weekly Digest Scheduler
initDb()
  .then(seedAndMigrateUsers)
  .then(() => startWeeklyDigestScheduler())
  .catch(err => {
    console.error('Database initialization failed:', err);
  });

// ─── Middleware ───
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Authorization token required' });

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: 'Invalid or expired token' });
    req.user = decoded;
    next();
  });
};

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Admin role required' });
  }
  next();
};

const validateProjectIdParam = (req, res, next) => {
  const { projectId } = req.params;
  if (!isValidProjectId(projectId)) {
    return res.status(400).json({ message: 'Invalid project ID' });
  }
  next();
};

const requireProjectAccess = async (req, res, next) => {
  const { projectId } = req.params;
  if (!isValidProjectId(projectId)) {
    return res.status(400).json({ message: 'Invalid project ID' });
  }
  if (req.user?.role === 'admin') return next();
  try {
    const users = await getUsers();
    const userObj = users.find(u => u.id === req.user?.id);
    if (!userObj?.assignedProjectIds?.includes(projectId)) {
      return res.status(403).json({ message: 'Access denied to this project' });
    }
    next();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Helper to find project by slug
async function findProjectBySlug(slug) {
  if (!slug || typeof slug !== 'string') return null;
  const projects = await getProjects();
  return projects.find(p => p.slug === slug) || null;
}

// Helper to build client-safe snapshot payload
async function buildPublicSnapshot(project) {
  const [
    rawTasks, photos, drawings, curing,
    payments, paymentSchedule, contacts, clientRequests, materials
  ] = await Promise.all([
    getTasks(project.id),
    getPhotos(project.id),
    getModuleData('drawings', project.id),
    getModuleData('curing', project.id),
    getModuleData('payments', project.id),
    getModuleData('paymentSchedule', project.id),
    getModuleData('contacts', project.id),
    getModuleData('clientRequests', project.id),
    getModuleData('materials', project.id),
  ]);

  const linkedMatBills = {};
  (materials || []).forEach(m => {
    if (!m?.linkedPaymentId) return;
    const list = [
      ...(Array.isArray(m.billUrls) ? m.billUrls : (m.billUrls ? [m.billUrls] : [])),
      ...(m.billUrl ? [m.billUrl] : []),
    ].filter(Boolean);
    if (list.length > 0) {
      linkedMatBills[m.linkedPaymentId] = [...new Set([...(linkedMatBills[m.linkedPaymentId] || []), ...list])];
    }
  });

  const tasks = filterValidTasks(rawTasks).sort((a, b) => (a.order || 0) - (b.order || 0));
  const sortedPhotos = [...photos].sort((a, b) => new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0));
  const sortedDrawings = [...drawings].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const sortedCuring = [...curing].sort((a, b) => new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0));
  const sortedRequests = [...clientRequests].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const sortedSchedule = [...paymentSchedule].sort((a, b) => (a.order || 0) - (b.order || 0));
  const clientPayments = payments
    .filter(p => CLIENT_PAY_TYPES.includes(p.type))
    .map(p => {
      const ownBills = [
        ...(Array.isArray(p.billUrls) ? p.billUrls : (p.billUrls ? [p.billUrls] : [])),
        ...(p.billUrl ? [p.billUrl] : []),
      ].filter(Boolean);
      const matBills = linkedMatBills[p.id] || [];
      const merged = [...new Set([...ownBills, ...matBills])];
      return merged.length > 0 ? { ...p, billUrls: merged } : p;
    })
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  const insights = computeProjectInsights(project, tasks, sortedPhotos, clientPayments, sortedSchedule);

  return {
    project: sanitizePublicProject(project),
    tasks,
    photos: sortedPhotos,
    drawings: sortedDrawings,
    curing: sortedCuring,
    payments: clientPayments,
    paymentSchedule: sortedSchedule,
    contacts: sanitizePublicContacts(contacts),
    clientRequests: sortedRequests.map(r => ({
      id: r.id,
      category: r.category,
      subject: r.subject,
      message: r.message,
      clientName: r.clientName,
      status: r.status || 'Open',
      teamReply: r.teamReply || '',
      repliedAt: r.repliedAt || null,
      createdAt: r.createdAt,
    })),
    insights,
    lastUpdated: insights.lastUpdated,
  };
}

// ─── AUTHENTICATION ROUTES ───

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  try {
    const users = await getUsers();
    const idx = users.findIndex(u => u.email.toLowerCase() === String(email).toLowerCase());
    if (idx === -1) {
      return res.status(400).json({ message: 'Invalid email or password' });
    }

    const user = users[idx];
    const { ok, needsRehash } = await verifyPassword(password, user.password);
    if (!ok) {
      return res.status(400).json({ message: 'Invalid email or password' });
    }

    if (needsRehash) {
      users[idx].password = await hashPassword(password);
      await saveUsers(users);
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      token,
      profile: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        assignedProjectIds: user.assignedProjectIds || []
      }
    });
  } catch (err) {
    res.status(500).json({ message: 'Login failed: ' + err.message });
  }
});

// ─── USER MANAGEMENT ROUTES (ADMIN ONLY) ───

app.get('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const users = await getUsers();
    res.json(users.map(stripPassword));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  const { email, password, name, role, assignedProjectIds } = req.body;
  try {
    const users = await getUsers();
    if (users.some(u => u.email.toLowerCase() === String(email).toLowerCase())) {
      return res.status(400).json({ message: 'A user with this email already exists.' });
    }

    const newUser = {
      id: generateId(),
      email,
      password: await hashPassword(password || '123456'),
      name: name || 'User',
      role: role || 'editor',
      assignedProjectIds: assignedProjectIds || []
    };

    users.push(newUser);
    await saveUsers(users);
    res.status(201).json(stripPassword(newUser));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/users/:userId', authenticateToken, async (req, res) => {
  const { userId } = req.params;
  const { email, name, role, assignedProjectIds } = req.body;

  if (req.user.role !== 'admin' && req.user.id !== userId) {
    return res.status(403).json({ message: 'Access denied' });
  }

  try {
    const users = await getUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return res.status(404).json({ message: 'User not found' });

    if (email && email.toLowerCase() !== users[idx].email.toLowerCase()) {
      if (users.some(u => u.email.toLowerCase() === email.toLowerCase())) {
        return res.status(400).json({ message: 'A user with this email already exists.' });
      }
    }

    if (req.user.role === 'admin') {
      if (role) users[idx].role = role;
      if (assignedProjectIds) users[idx].assignedProjectIds = assignedProjectIds;
    }

    if (email) users[idx].email = email;
    if (name) users[idx].name = name;

    await saveUsers(users);
    res.json(stripPassword(users[idx]));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/users/:userId', authenticateToken, requireAdmin, async (req, res) => {
  const { userId } = req.params;
  if (userId === 'admin-001') {
    return res.status(400).json({ message: 'The primary admin account cannot be deleted.' });
  }

  try {
    const users = await getUsers();
    const filtered = users.filter(u => u.id !== userId);
    await saveUsers(filtered);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/users/:userId/change-password', authenticateToken, async (req, res) => {
  const { userId } = req.params;
  const { currentPassword, newPassword } = req.body;

  if (req.user.role !== 'admin' && req.user.id !== userId) {
    return res.status(403).json({ message: 'Access denied' });
  }
  if (!newPassword || String(newPassword).length < 4) {
    return res.status(400).json({ message: 'New password must be at least 4 characters.' });
  }

  try {
    const users = await getUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return res.status(404).json({ message: 'User not found' });

    if (req.user.role !== 'admin') {
      const { ok } = await verifyPassword(currentPassword, users[idx].password);
      if (!ok) {
        return res.status(400).json({ message: 'Current password is incorrect' });
      }
    }

    users[idx].password = await hashPassword(newPassword);
    await saveUsers(users);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── DEBUG (ADMIN ONLY) ───

app.get('/api/debug/path', authenticateToken, requireAdmin, (req, res) => {
  res.json({
    cwd: process.cwd(),
    dirname: __dirname,
    home: process.env.HOME || 'Not set',
    recommendedDataDir: path.resolve(__dirname, '../../../omji_data/data')
  });
});


// ─── PROJECTS ROUTES ───

app.get('/api/projects', authenticateToken, async (req, res) => {
  try {
    const projects = await getProjects();
    if (req.user.role === 'admin') {
      res.json(projects);
    } else {
      const users = await getUsers();
      const userObj = users.find(u => u.id === req.user.id);
      const assignedIds = userObj?.assignedProjectIds || [];
      res.json(projects.filter(p => assignedIds.includes(p.id)));
    }
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects', authenticateToken, requireAdmin, async (req, res) => {
  const data = req.body;
  try {
    const projects = await getProjects();
    const id = generateId();
    const now = new Date().toISOString();
    const project = { id, ...data, createdAt: now, updatedAt: now };
    projects.unshift(project);
    await saveProjects(projects);
    res.status(201).json(project);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/projects/:projectId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  try {
    const projects = await getProjects();
    const project = projects.find(p => p.id === projectId);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(project);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/projects/:projectId', authenticateToken, requireAdmin, validateProjectIdParam, async (req, res) => {
  const { projectId } = req.params;
  const data = req.body;
  try {
    const projects = await getProjects();
    const idx = projects.findIndex(p => p.id === projectId);
    if (idx === -1) return res.status(404).json({ message: 'Project not found' });

    projects[idx] = { ...projects[idx], ...data, id: projectId, updatedAt: new Date().toISOString() };
    await saveProjects(projects);
    broadcastProjectUpdate(projectId, 'project');
    res.json(projects[idx]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/projects/:projectId', authenticateToken, requireAdmin, validateProjectIdParam, async (req, res) => {
  const { projectId } = req.params;
  try {
    const projects = await getProjects();
    const filtered = projects.filter(p => p.id !== projectId);
    await saveProjects(filtered);
    await deleteProjectData(projectId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── PUBLIC CLIENT PORTAL ROUTES (SLUG-SCOPED & SANITIZED) ───

app.get('/api/public/projects/slug/:slug', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(sanitizePublicProject(project));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Single fast bootstrap snapshot for PublicViewPage (replaces 6x polling loops)
app.get('/api/public/projects/slug/:slug/snapshot', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    const snapshot = await buildPublicSnapshot(project);
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Server-Sent Events (SSE) stream for live zero-polling updates
app.get('/api/public/projects/slug/:slug/stream', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).end();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ projectId: project.id, at: new Date().toISOString() })}\n\n`);

    const unregister = registerSseClient(project.id, res);
    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        unregister();
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  } catch {
    res.status(500).end();
  }
});

// Anonymous client engagement tracking
app.post('/api/public/projects/slug/:slug/track-view', publicTrackLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const event = sanitizeText(req.body?.event || 'tab', 20);
    const tab = sanitizeText(req.body?.tab || 'dashboard', 30);

    const existing = await getModuleData('clientAnalytics', project.id);
    const record = (Array.isArray(existing) && existing[0]) ? existing[0] : getEmptyAnalytics();
    const nowIso = new Date().toISOString();
    const dayKey = nowIso.slice(0, 10);

    if (event === 'open') {
      record.totalViews = (record.totalViews || 0) + 1;
      record.dailyViews = record.dailyViews || {};
      record.dailyViews[dayKey] = (record.dailyViews[dayKey] || 0) + 1;
      // Trim dailyViews to last 60 days
      const keys = Object.keys(record.dailyViews).sort();
      if (keys.length > 60) {
        keys.slice(0, keys.length - 60).forEach(k => delete record.dailyViews[k]);
      }
      record.recentViews = Array.isArray(record.recentViews) ? record.recentViews : [];
      record.recentViews.unshift({ at: nowIso, tab });
      record.recentViews = record.recentViews.slice(0, 25);
    }

    record.lastViewedAt = nowIso;
    record.lastTab = tab;
    record.tabCounts = record.tabCounts || {};
    record.tabCounts[tab] = (record.tabCounts[tab] || 0) + 1;

    await saveModuleData('clientAnalytics', project.id, [record]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Client Drawing Approval / Revision Request
app.post('/api/public/projects/slug/:slug/drawings/:drawingId/review', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const { drawingId } = req.params;
    const decision = req.body?.decision === 'Approved' ? 'Approved' : (req.body?.decision === 'Revision Requested' ? 'Revision Requested' : null);
    if (!decision) {
      return res.status(400).json({ message: 'decision must be "Approved" or "Revision Requested"' });
    }

    const comment = sanitizeText(req.body?.comment, 600);
    const reviewerName = sanitizeText(req.body?.reviewerName || project.clientName || 'Client', 120);

    const drawings = await getModuleData('drawings', project.id);
    const idx = drawings.findIndex(d => d.id === drawingId);
    if (idx === -1) return res.status(404).json({ message: 'Drawing not found' });

    const nowIso = new Date().toISOString();
    drawings[idx] = {
      ...drawings[idx],
      clientReview: {
        decision,
        comment,
        reviewerName,
        reviewedAt: nowIso,
      },
      status: decision === 'Approved' ? 'Client Approved' : 'Revision Requested',
      updatedAt: nowIso,
    };

    await saveModuleData('drawings', project.id, drawings);
    broadcastProjectUpdate(project.id, 'drawings', { drawingId, decision });
    emitAutomationEvent(
      project,
      'drawing_review',
      `Client marked drawing "${drawings[idx].title}" as ${decision}${comment ? `: ${comment}` : ''}`,
      { drawingId, title: drawings[idx].title, decision, reviewerName, comment }
    );

    res.json(drawings[idx]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Client Question / Feedback / Snag Request
app.post('/api/public/projects/slug/:slug/requests', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const subject = sanitizeText(req.body?.subject, 120);
    const message = sanitizeText(req.body?.message, 1200);
    const category = sanitizeText(req.body?.category || 'General Query', 40);
    const clientName = sanitizeText(req.body?.clientName || project.clientName || 'Client', 120);
    const phone = sanitizeText(req.body?.phone || '', 30);

    if (!subject || !message) {
      return res.status(400).json({ message: 'Subject and message are required.' });
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: generateId(),
      category,
      subject,
      message,
      clientName,
      phone,
      status: 'Open',
      teamReply: '',
      repliedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const existing = await getModuleData('clientRequests', project.id);
    const list = Array.isArray(existing) ? existing : [];
    list.unshift(record);
    await saveModuleData('clientRequests', project.id, list);

    broadcastProjectUpdate(project.id, 'clientRequests', { requestId: record.id });
    emitAutomationEvent(
      project,
      'client_request',
      `New ${category} from ${clientName}: ${subject}`,
      { requestId: record.id, category, subject, message, clientName }
    );

    res.status(201).json({
      id: record.id,
      category: record.category,
      subject: record.subject,
      message: record.message,
      clientName: record.clientName,
      status: record.status,
      teamReply: '',
      repliedAt: null,
      createdAt: record.createdAt,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─── SUPERVISOR TODAY-ONLY PHOTO & CURING UPLOAD ROUTES (/s/:slug) ───

function getTodayISTDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getRecordISTDate(record) {
  if (!record) return '';
  if (typeof record.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.date.trim())) {
    return record.date.trim();
  }
  const ts = record.createdAt || record.timestamp || record.date;
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

app.get('/api/public/projects/slug/:slug/supervisor', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const today = getTodayISTDate();
    const [allPhotos, allCuring] = await Promise.all([
      getPhotos(project.id),
      getModuleData('curing', project.id),
    ]);

    const todayPhotos = (allPhotos || [])
      .filter(p => getRecordISTDate(p) === today)
      .sort((a, b) => new Date(b.createdAt || b.timestamp || 0) - new Date(a.createdAt || a.timestamp || 0));

    const todayCuring = (allCuring || [])
      .filter(c => getRecordISTDate(c) === today)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    res.json({
      project: sanitizePublicProject(project),
      today,
      photos: todayPhotos,
      curing: todayCuring,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/public/projects/slug/:slug/supervisor/upload', publicWriteLimiter, upload.single('file'), async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (!req.file) return res.status(400).json({ message: 'No image uploaded.' });

    const mimeType = req.file.mimetype || '';
    if (!mimeType.startsWith('image/') || mimeType.includes('svg')) {
      return res.status(400).json({ message: 'Only image files are allowed.' });
    }

    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const outputFilename = await processAndSaveImage(req.file.buffer, UPLOADS_DIR, `sup-${uniqueSuffix}`);
    res.json({ url: `/uploads/${outputFilename}`, filename: outputFilename });
  } catch (err) {
    res.status(500).json({ message: 'Image processing failed: ' + err.message });
  }
});

app.post('/api/public/projects/slug/:slug/supervisor/photos', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const url = sanitizeText(req.body?.url, 500);
    if (!url) return res.status(400).json({ message: 'Image URL is required.' });

    const today = getTodayISTDate();
    const caption = sanitizeText(req.body?.caption || '', 300);
    const photos = await getPhotos(project.id);
    const photo = {
      id: generateId(),
      taskId: 'general',
      url,
      caption,
      date: today,
      uploaderName: 'Supervisor',
      timestamp: Date.now(),
      createdAt: new Date().toISOString(),
    };
    photos.unshift(photo);
    await savePhotos(project.id, photos);
    broadcastProjectUpdate(project.id, 'photos');
    res.status(201).json(photo);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/public/projects/slug/:slug/supervisor/photos/:photoId', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const today = getTodayISTDate();
    const photos = await getPhotos(project.id);
    const target = photos.find(p => p.id === req.params.photoId);
    if (!target) return res.status(404).json({ message: 'Photo not found.' });

    if (getRecordISTDate(target) !== today) {
      return res.status(403).json({ message: 'Older photos cannot be deleted by supervisor.' });
    }

    await savePhotos(project.id, photos.filter(p => p.id !== req.params.photoId));
    broadcastProjectUpdate(project.id, 'photos');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/public/projects/slug/:slug/supervisor/curing', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const photoUrl = sanitizeText(req.body?.photoUrl, 500);
    if (!photoUrl) return res.status(400).json({ message: 'Image URL is required.' });

    const today = getTodayISTDate();
    const remarks = sanitizeText(req.body?.remarks || 'Daily water curing completed', 300);
    const records = await getModuleData('curing', project.id);
    const nowIso = new Date().toISOString();
    const record = {
      id: generateId(),
      date: today,
      photoUrl,
      remarks,
      uploaderName: 'Supervisor',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    records.push(record);
    await saveModuleData('curing', project.id, records);
    broadcastProjectUpdate(project.id, 'curing');
    res.status(201).json(record);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/public/projects/slug/:slug/supervisor/curing/:recordId', publicWriteLimiter, async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const today = getTodayISTDate();
    const records = await getModuleData('curing', project.id);
    const target = records.find(c => c.id === req.params.recordId);
    if (!target) return res.status(404).json({ message: 'Curing record not found.' });

    if (getRecordISTDate(target) !== today) {
      return res.status(403).json({ message: 'Older curing logs cannot be deleted by supervisor.' });
    }

    await saveModuleData('curing', project.id, records.filter(c => c.id !== req.params.recordId));
    broadcastProjectUpdate(project.id, 'curing');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Existing public routes for shareable ledger URLs (/p/:slug/ledger)
app.get('/api/public/projects/slug/:slug/expenses', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(await getModuleData('expenses', project.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/public/projects/slug/:slug/payments', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(await getModuleData('payments', project.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/public/projects/slug/:slug/contacts', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(await getModuleData('contacts', project.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/public/projects/slug/:slug/materials', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(await getModuleData('materials', project.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/public/projects/slug/:slug/paymentSchedule', async (req, res) => {
  try {
    const project = await findProjectBySlug(req.params.slug);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(await getModuleData('paymentSchedule', project.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── ADMIN CLIENT INSIGHTS, REQUESTS & DIGEST AUTOMATION ───

app.get('/api/projects/:projectId/client-insights', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  try {
    const projects = await getProjects();
    const project = projects.find(p => p.id === projectId);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const [analyticsRaw, requestsRaw, digestsRaw, drawings, tasks, photos, payments, paymentSchedule] = await Promise.all([
      getModuleData('clientAnalytics', projectId),
      getModuleData('clientRequests', projectId),
      getModuleData('digests', projectId),
      getModuleData('drawings', projectId),
      getTasks(projectId),
      getPhotos(projectId),
      getModuleData('payments', projectId),
      getModuleData('paymentSchedule', projectId),
    ]);

    const analytics = (Array.isArray(analyticsRaw) && analyticsRaw[0]) ? analyticsRaw[0] : getEmptyAnalytics();
    const requests = [...(Array.isArray(requestsRaw) ? requestsRaw : [])].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const digests = [...(Array.isArray(digestsRaw) ? digestsRaw : [])].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const reviewedDrawings = drawings
      .filter(d => d.clientReview)
      .map(d => ({ id: d.id, title: d.title, revision: d.revision, clientReview: d.clientReview }))
      .sort((a, b) => new Date(b.clientReview?.reviewedAt || 0) - new Date(a.clientReview?.reviewedAt || 0));

    const insights = computeProjectInsights(project, tasks, photos, payments, paymentSchedule);
    const origin = getRequestOrigin(req);
    const digestPreview = buildWhatsAppDigestText(project, insights, origin);

    res.json({
      analytics,
      requests,
      reviewedDrawings,
      digests: digests.slice(0, 10),
      insights,
      digestPreview,
      webhookConfigured: !!(process.env.DIGEST_WEBHOOK_URL || process.env.WHATSAPP_WEBHOOK_URL),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/projects/:projectId/client-requests/:reqId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, reqId } = req.params;
  try {
    const existing = await getModuleData('clientRequests', projectId);
    const list = Array.isArray(existing) ? existing : [];
    const idx = list.findIndex(r => r.id === reqId);
    if (idx === -1) return res.status(404).json({ message: 'Request not found' });

    const allowedStatus = ['Open', 'In Progress', 'Resolved'];
    const nextStatus = allowedStatus.includes(req.body?.status) ? req.body.status : list[idx].status;
    const teamReply = req.body?.teamReply !== undefined ? sanitizeText(req.body.teamReply, 1000) : list[idx].teamReply;
    const nowIso = new Date().toISOString();

    list[idx] = {
      ...list[idx],
      status: nextStatus,
      teamReply,
      repliedAt: req.body?.teamReply !== undefined ? nowIso : list[idx].repliedAt,
      updatedAt: nowIso,
    };

    await saveModuleData('clientRequests', projectId, list);
    broadcastProjectUpdate(projectId, 'clientRequests', { requestId: reqId });
    res.json(list[idx]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects/:projectId/digest/generate', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  try {
    const projects = await getProjects();
    const project = projects.find(p => p.id === projectId);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const origin = getRequestOrigin(req);
    const result = await generateAndStoreDigest(project, {
      origin,
      trigger: 'manual',
      sendWebhook: req.body?.sendWebhook !== false,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── TASKS ROUTES (PROTECTED) ───

app.get('/api/projects/:projectId/tasks', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  try {
    const tasks = await getTasks(projectId);
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects/:projectId/tasks', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  const data = req.body;
  try {
    const tasks = await getTasks(projectId);
    const id = generateId();
    const now = new Date().toISOString();
    const task = { id, ...data, createdAt: now, updatedAt: now };
    tasks.push(task);
    await saveTasks(projectId, tasks);
    broadcastProjectUpdate(projectId, 'tasks');
    res.status(201).json(task);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects/:projectId/tasks/batch', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  const tasksList = req.body;
  try {
    const tasks = await getTasks(projectId);
    const now = new Date().toISOString();
    const newTasks = tasksList.map(t => ({
      id: generateId(),
      ...t,
      createdAt: now,
      updatedAt: now
    }));
    tasks.push(...newTasks);
    await saveTasks(projectId, tasks);
    broadcastProjectUpdate(projectId, 'tasks');
    res.status(201).json(newTasks.map(t => t.id));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/projects/:projectId/tasks/replace', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  const { tasks: tasksList, mode = 'merge' } = req.body || {};

  if (!Array.isArray(tasksList)) {
    return res.status(400).json({ message: 'tasks array is required' });
  }

  try {
    const existingTasks = await getTasks(projectId);
    const now = new Date().toISOString();

    if (mode === 'replace') {
      const nextTasks = tasksList.map((t, idx) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = t || {};
        return {
          ...rest,
          id: generateId(),
          order: rest.order ?? idx + 1,
          createdAt: now,
          updatedAt: now
        };
      });
      await saveTasks(projectId, nextTasks);
      broadcastProjectUpdate(projectId, 'tasks');
      return res.json({
        mode: 'replace',
        count: nextTasks.length,
        added: nextTasks.length,
        updated: 0,
        removed: existingTasks.length
      });
    }

    const existingByNo = new Map();
    const normalizeNo = (val) => String(val ?? '').trim().toLowerCase();

    for (const existing of existingTasks) {
      const key = normalizeNo(existing.taskNo);
      if (!key) continue;
      if (!existingByNo.has(key)) existingByNo.set(key, []);
      existingByNo.get(key).push(existing);
    }

    const matchedIds = new Set();
    let added = 0;
    let updated = 0;

    const nextTasks = tasksList.map((t, idx) => {
      const { id: _id, createdAt: _c, updatedAt: _u, ...incoming } = t || {};
      const key = normalizeNo(incoming.taskNo);
      const bucket = key ? existingByNo.get(key) : null;
      const existing = bucket && bucket.length > 0 ? bucket.shift() : null;

      if (existing) {
        matchedIds.add(existing.id);
        updated++;
        return {
          ...existing,
          taskNo: incoming.taskNo ?? existing.taskNo,
          activity: incoming.activity ?? existing.activity,
          structuralZone: incoming.structuralZone ?? existing.structuralZone ?? '',
          plannedStart: incoming.plannedStart ?? null,
          plannedFinish: incoming.plannedFinish ?? null,
          duration: incoming.duration ?? null,
          trade: incoming.trade ?? '',
          phase: incoming.phase ?? existing.phase ?? 'General',
          order: incoming.order ?? idx + 1,
          status: existing.status || incoming.status || 'Not Started',
          actualStart: existing.actualStart ?? incoming.actualStart ?? null,
          actualFinish: existing.actualFinish ?? incoming.actualFinish ?? null,
          delay: existing.delay !== undefined && existing.delay !== null ? existing.delay : (incoming.delay ?? 0),
          remarks: existing.remarks || incoming.remarks || '',
          id: existing.id,
          createdAt: existing.createdAt || now,
          updatedAt: now
        };
      }

      added++;
      return {
        ...incoming,
        id: generateId(),
        order: incoming.order ?? idx + 1,
        createdAt: now,
        updatedAt: now
      };
    });

    const removed = existingTasks.filter(t => !matchedIds.has(t.id)).length;
    await saveTasks(projectId, nextTasks);
    broadcastProjectUpdate(projectId, 'tasks');

    res.json({
      mode: 'merge',
      count: nextTasks.length,
      added,
      updated,
      removed
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/projects/:projectId/tasks/:taskId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, taskId } = req.params;
  const data = req.body;
  try {
    const tasks = await getTasks(projectId);
    const idx = tasks.findIndex(t => t.id === taskId);
    if (idx === -1) return res.status(404).json({ message: 'Task not found' });

    const prevStatus = tasks[idx].status;
    tasks[idx] = { ...tasks[idx], ...data, id: taskId, updatedAt: new Date().toISOString() };
    await saveTasks(projectId, tasks);
    broadcastProjectUpdate(projectId, 'tasks', { taskId });

    // Optional milestone / delay webhook automation
    if (data.status && data.status !== prevStatus && (data.status === 'Completed' || data.status === 'Delayed')) {
      const projects = await getProjects();
      const project = projects.find(p => p.id === projectId);
      emitAutomationEvent(
        project,
        data.status === 'Completed' ? 'task_completed' : 'task_delayed',
        `Task "${tasks[idx].activity}" changed from ${prevStatus} to ${data.status}`,
        { taskId, taskNo: tasks[idx].taskNo, phase: tasks[idx].phase, status: data.status }
      );
    }

    res.json(tasks[idx]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/projects/:projectId/tasks/:taskId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, taskId } = req.params;
  try {
    const tasks = await getTasks(projectId);
    const filtered = tasks.filter(t => t.id !== taskId);
    await saveTasks(projectId, filtered);
    broadcastProjectUpdate(projectId, 'tasks');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── PHOTOS ROUTES (PROTECTED) ───

app.get('/api/projects/:projectId/photos', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  try {
    const photos = await getPhotos(projectId);
    res.json(photos);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects/:projectId/photos', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId } = req.params;
  const { taskId, ...rest } = req.body;
  try {
    const photos = await getPhotos(projectId);
    const id = generateId();
    const now = new Date().toISOString();
    const photo = { id, taskId, ...rest, createdAt: now };
    photos.unshift(photo);
    await savePhotos(projectId, photos);
    broadcastProjectUpdate(projectId, 'photos');
    res.status(201).json(photo);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/projects/:projectId/photos/:photoId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, photoId } = req.params;
  try {
    const photos = await getPhotos(projectId);
    const filtered = photos.filter(p => p.id !== photoId);
    if (filtered.length === photos.length) {
      return res.status(404).json({ message: 'Photo not found' });
    }
    await savePhotos(projectId, filtered);
    broadcastProjectUpdate(projectId, 'photos');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── GENERIC SUB-MODULE CRUD ROUTES (PROTECTED & ALLOWLISTED) ───

app.get('/api/projects/:projectId/modules/:moduleName', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, moduleName } = req.params;
  if (!isAllowedModuleName(moduleName)) {
    return res.status(400).json({ message: 'Invalid module name' });
  }
  try {
    const data = await getModuleData(moduleName, projectId);
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/projects/:projectId/modules/:moduleName', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, moduleName } = req.params;
  if (!isAllowedModuleName(moduleName)) {
    return res.status(400).json({ message: 'Invalid module name' });
  }
  const record = req.body;
  try {
    const data = await getModuleData(moduleName, projectId);
    const id = generateId();
    const now = new Date().toISOString();
    const newRecord = { id, ...record, createdAt: now, updatedAt: now };
    data.push(newRecord);
    await saveModuleData(moduleName, projectId, data);
    broadcastProjectUpdate(projectId, moduleName);
    res.status(201).json(newRecord);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/projects/:projectId/modules/:moduleName/:itemId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, moduleName, itemId } = req.params;
  if (!isAllowedModuleName(moduleName)) {
    return res.status(400).json({ message: 'Invalid module name' });
  }
  const recordUpdate = req.body;
  try {
    const data = await getModuleData(moduleName, projectId);
    const idx = data.findIndex(i => i.id === itemId);
    if (idx === -1) return res.status(404).json({ message: 'Record not found' });

    data[idx] = { ...data[idx], ...recordUpdate, id: itemId, updatedAt: new Date().toISOString() };
    await saveModuleData(moduleName, projectId, data);
    broadcastProjectUpdate(projectId, moduleName);
    res.json(data[idx]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/projects/:projectId/modules/:moduleName/:itemId', authenticateToken, requireProjectAccess, async (req, res) => {
  const { projectId, moduleName, itemId } = req.params;
  if (!isAllowedModuleName(moduleName)) {
    return res.status(400).json({ message: 'Invalid module name' });
  }
  try {
    const data = await getModuleData(moduleName, projectId);
    const filtered = data.filter(i => i.id !== itemId);
    await saveModuleData(moduleName, projectId, filtered);
    broadcastProjectUpdate(projectId, moduleName);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ─── LOCAL STORAGE MULTIPART UPLOADS ───

app.post('/api/storage/upload', authenticateToken, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded.' });
  }

  try {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const baseName = `file-${uniqueSuffix}`;

    const mimeType = req.file.mimetype || '';
    const taskId = req.body.taskId || '';
    const isBillUpload = ['expense-bill', 'material-bill', 'payment-bill'].includes(taskId);
    let outputFilename;

    if (isBillUpload) {
      const ext = sanitizeUploadExt(req.file.originalname, mimeType.startsWith('image/') ? '.jpg' : '');
      if (!ext) {
        return res.status(400).json({ message: 'Unsupported file type.' });
      }
      outputFilename = `${baseName}${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, outputFilename), req.file.buffer);
    } else if (mimeType.startsWith('image/') && !mimeType.includes('svg')) {
      outputFilename = await processAndSaveImage(req.file.buffer, UPLOADS_DIR, baseName);
    } else {
      const ext = sanitizeUploadExt(req.file.originalname);
      if (!ext) {
        return res.status(400).json({ message: 'Unsupported file type.' });
      }
      outputFilename = `${baseName}${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, outputFilename), req.file.buffer);
    }

    res.json({
      url: `/uploads/${outputFilename}`,
      filename: outputFilename,
      originalName: req.file.originalname,
      size: req.file.size
    });
  } catch (err) {
    console.error('Image processing error:', err);
    res.status(500).json({ message: 'Image processing failed: ' + err.message });
  }
});


// ─── DATA IMPORT / EXPORT BACKUP ROUTES ───

const BACKUP_MODULES = [
  'expenses', 'sitelog', 'materials', 'labour', 'payments', 'paymentSchedule',
  'drawings', 'checklists', 'issues', 'contacts', 'meetings', 'curing',
  'clientRequests', 'clientAnalytics', 'digests'
];

app.post('/api/backup/import', authenticateToken, requireAdmin, async (req, res) => {
  const backup = req.body;
  if (!backup || typeof backup !== 'object' || !Array.isArray(backup.projects)) {
    return res.status(400).json({ message: 'Invalid backup format' });
  }

  try {
    await saveProjects(backup.projects);

    if (Array.isArray(backup.users)) {
      const hashedUsers = [];
      for (const u of backup.users) {
        hashedUsers.push({
          ...u,
          password: u.password && !isBcryptHash(u.password) ? await hashPassword(u.password) : u.password
        });
      }
      await saveUsers(hashedUsers);
    }

    if (backup.tasks && typeof backup.tasks === 'object') {
      for (const pid of Object.keys(backup.tasks)) {
        if (isValidProjectId(pid)) await saveTasks(pid, backup.tasks[pid]);
      }
    }

    if (backup.photos && typeof backup.photos === 'object') {
      for (const pid of Object.keys(backup.photos)) {
        if (isValidProjectId(pid)) await savePhotos(pid, backup.photos[pid]);
      }
    }

    for (const modName of BACKUP_MODULES) {
      if (backup[modName] && typeof backup[modName] === 'object') {
        for (const pid of Object.keys(backup[modName])) {
          if (isValidProjectId(pid)) await saveModuleData(modName, pid, backup[modName][pid]);
        }
      }
    }

    res.json({ success: true, message: 'Backup successfully restored.' });
  } catch (err) {
    res.status(500).json({ message: 'Backup restoration failed: ' + err.message });
  }
});

app.get('/api/backup/export', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const projects = await getProjects();
    const users = await getUsers();

    const tasks = {};
    const photos = {};
    const moduleData = {};
    BACKUP_MODULES.forEach(m => { moduleData[m] = {}; });

    for (const p of projects) {
      tasks[p.id] = await getTasks(p.id);
      photos[p.id] = await getPhotos(p.id);
      for (const m of BACKUP_MODULES) {
        moduleData[m][p.id] = await getModuleData(m, p.id);
      }
    }

    res.json({
      version: '2.1',
      exportedAt: new Date().toISOString(),
      projects,
      users,
      tasks,
      photos,
      ...moduleData
    });
  } catch (err) {
    res.status(500).json({ message: 'Backup export failed: ' + err.message });
  }
});


// ─── STATIC FRONTEND & DYNAMIC OPENGRAPH PREVIEWS FOR /p/:slug ───

const DIST_DIR = fs.existsSync(path.join(__dirname, '../dist/index.html'))
  ? path.join(__dirname, '../dist')
  : path.resolve('dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');

function injectOpenGraphTags(html, { title, description, image, url }) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeImg = escapeHtml(image);
  const safeUrl = escapeHtml(url);

  const metaBlock = `
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Omji Construction" />
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:description" content="${safeDesc}" />
    <meta property="og:image" content="${safeImg}" />
    <meta property="og:url" content="${safeUrl}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${safeTitle}" />
    <meta name="twitter:description" content="${safeDesc}" />
    <meta name="twitter:image" content="${safeImg}" />
  `;

  return html
    .replace(/<title>.*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace('</head>', `${metaBlock}\n  </head>`);
}

app.get(['/p/:slug', '/p/:slug/ledger'], async (req, res, next) => {
  if (!fs.existsSync(INDEX_HTML_PATH)) return next();
  try {
    const project = await findProjectBySlug(req.params.slug);
    let html = fs.readFileSync(INDEX_HTML_PATH, 'utf-8');
    if (project) {
      const [tasks, photos] = await Promise.all([getTasks(project.id), getPhotos(project.id)]);
      const insights = computeProjectInsights(project, tasks, photos, [], []);
      const origin = getRequestOrigin(req);
      const isLedger = req.path.endsWith('/ledger');
      const title = isLedger
        ? `${project.name} — Ledger | Omji Construction`
        : `${project.name} — ${insights.percentComplete}% Complete | Omji Construction`;
      const description = isLedger
        ? `Live transparent project ledger for ${project.name} by Omji Construction.`
        : `${insights.healthLabel} · ${insights.completed}/${insights.total} tasks completed · ${insights.photoCount} site photos. View live schedule, drawings, curing log & payments.`;
      const imgPath = insights.latestPhotoUrl || '/logo.jpg';
      const image = imgPath.startsWith('http') ? imgPath : `${origin}${imgPath}`;
      const url = `${origin}${req.originalUrl}`;
      html = injectOpenGraphTags(html, { title, description, image, url });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch {
    next();
  }
});

app.use(express.static(DIST_DIR));
app.get('*', (req, res) => {
  res.sendFile(INDEX_HTML_PATH);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});
