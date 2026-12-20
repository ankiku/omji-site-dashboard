const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BCRYPT_ROUNDS = 10;

function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$/.test(value);
}

async function hashPassword(plainPassword) {
  return bcrypt.hash(String(plainPassword), BCRYPT_ROUNDS);
}

async function verifyPassword(plainPassword, storedPassword) {
  if (!plainPassword || !storedPassword) {
    return { ok: false, needsRehash: false };
  }
  if (isBcryptHash(storedPassword)) {
    const ok = await bcrypt.compare(String(plainPassword), storedPassword);
    return { ok, needsRehash: false };
  }
  // Legacy plaintext compatibility: auto-upgrade on login or startup migration
  const ok = String(plainPassword) === String(storedPassword);
  return { ok, needsRehash: ok };
}

function stripPassword(user) {
  if (!user) return user;
  const { password: _password, ...safe } = user;
  return safe;
}

/**
 * Loads JWT_SECRET from environment, or generates and persists a random
 * 64-hex secret inside data/.jwt_secret so there is never a hardcoded secret.
 */
function resolveJwtSecret(dataDir) {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    return process.env.JWT_SECRET.trim();
  }
  const secretFile = path.join(dataDir, '.jwt_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf-8').trim();
      if (saved.length >= 32) return saved;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600, encoding: 'utf-8' });
    console.warn('JWT_SECRET was not set in env; generated a persisted secret at data/.jwt_secret.');
    return generated;
  } catch (err) {
    console.warn('Warning: could not persist generated JWT secret:', err.message);
    return crypto.randomBytes(32).toString('hex');
  }
}

function isValidProjectId(id) {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed || trimmed === '[object Object]') return false;
  return /^[a-zA-Z0-9_-]{2,80}$/.test(trimmed);
}

const ALLOWED_MODULES = new Set([
  'expenses', 'sitelog', 'materials', 'labour', 'payments', 'paymentSchedule',
  'drawings', 'checklists', 'issues', 'contacts', 'meetings', 'curing',
  'clientRequests', 'clientAnalytics', 'digests'
]);

function isAllowedModuleName(name) {
  return typeof name === 'string' && ALLOWED_MODULES.has(name);
}

const SAFE_UPLOAD_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif',
  '.pdf', '.xlsx', '.xls', '.xlsm', '.csv', '.txt',
  '.dwg', '.dxf', '.doc', '.docx', '.ppt', '.pptx'
]);

function sanitizeUploadExt(originalName, fallback = '') {
  const raw = path.extname(String(originalName || '')).toLowerCase();
  if (SAFE_UPLOAD_EXTS.has(raw)) return raw;
  if (fallback && SAFE_UPLOAD_EXTS.has(fallback.toLowerCase())) return fallback.toLowerCase();
  return null;
}

function sanitizeText(value, maxLen = 500) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizePublicProject(project) {
  if (!project) return null;
  return {
    id: project.id,
    name: project.name || '',
    slug: project.slug || '',
    clientName: project.clientName || '',
    architectName: project.architectName || '',
    location: project.location || '',
    scopeOfWork: project.scopeOfWork || '',
    startDate: project.startDate || null,
    targetHandover: project.targetHandover || null,
    floorsCount: project.floorsCount || 1,
    hasBasement: !!project.hasBasement,
    cameraUrls: Array.isArray(project.cameraUrls) ? project.cameraUrls.filter(Boolean) : [],
    managerPhone: project.managerPhone || '',
    socialLinks: project.socialLinks && typeof project.socialLinks === 'object' ? {
      instagram: project.socialLinks.instagram || '',
      website: project.socialLinks.website || '',
      googleBusiness: project.socialLinks.googleBusiness || '',
    } : null,
    updatedAt: project.updatedAt || project.createdAt || null,
    createdAt: project.createdAt || null,
  };
}

function sanitizePublicContacts(contacts) {
  if (!Array.isArray(contacts)) return [];
  return contacts.map(c => ({
    id: c.id,
    name: c.name || '',
    role: c.role || '',
    company: c.company || '',
    phone: c.phone || '',
  }));
}

function createRateLimiter({ windowMs = 10 * 60 * 1000, max = 15 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip || req.socket?.remoteAddress || 'anon'}:${req.path}`;
    const entry = hits.get(key) || [];
    const recent = entry.filter(ts => now - ts < windowMs);
    if (recent.length >= max) {
      return res.status(429).json({ message: 'Too many requests. Please wait a few minutes and try again.' });
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 1000) {
      for (const [k, list] of hits.entries()) {
        if (list.every(ts => now - ts >= windowMs)) hits.delete(k);
      }
    }
    next();
  };
}

module.exports = {
  isBcryptHash,
  hashPassword,
  verifyPassword,
  stripPassword,
  resolveJwtSecret,
  isValidProjectId,
  isAllowedModuleName,
  ALLOWED_MODULES,
  sanitizeUploadExt,
  sanitizeText,
  escapeHtml,
  sanitizePublicProject,
  sanitizePublicContacts,
  createRateLimiter,
};
