import crypto from 'node:crypto';
import { db, now } from './db.js';
import { config } from './config.js';

/* ---------- passwords (scrypt, no native deps) ---------- */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}

export function validatePasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'كلمة المرور يجب ألا تقل عن 8 أحرف';
  if (!/[0-9]/.test(pw) || !/[^0-9]/.test(pw)) return 'كلمة المرور يجب أن تحتوي على أرقام وحروف';
  return null;
}

/* ---------- roles & permissions ---------- */
export const ROLES = {
  system_admin: 'مدير النظام',
  maint_manager: 'مدير الصيانة',
  engineer: 'مهندس',
  branch_officer: 'مسؤول فرع',
  hq_officer: 'مسؤول الإدارة العامة',
  inventory_officer: 'مسؤول المخزون',
};

const ROLE_PERMS = {
  system_admin: ['*'],
  maint_manager: [
    'requests.create', 'requests.create_any_entity', 'requests.view_all', 'requests.assign', 'requests.review',
    'engineers.view', 'inventory.view', 'inventory.manage', 'inventory.approve_issue', 'inventory.record_usage',
    'costs.edit', 'costs.approve', 'invoices.manage', 'reports.view', 'pm.manage', 'pm.view', 'audit.view',
  ],
  engineer: ['requests.work', 'inventory.view', 'inventory.record_usage', 'invoices.manage_own', 'pm.view'],
  branch_officer: ['requests.create'],
  hq_officer: ['requests.create'],
  inventory_officer: [
    'inventory.view', 'inventory.manage', 'inventory.approve_issue', 'inventory.record_usage',
    'requests.view_all', 'reports.inventory', 'pm.view',
  ],
};

/* Extra, individually granted permissions (managed by the system admin). */
export const SPECIAL_PERMS = {
  'requests.delete': 'حذف طلبات الصيانة',
  'records.edit_locked': 'تعديل الفواتير والتكاليف بعد اعتماد الإغلاق',
  'backup.download': 'تنزيل النسخ الاحتياطية',
  'reports.view': 'الاطلاع على التقارير',
};

export function permsFor(user) {
  const base = ROLE_PERMS[user.role] || [];
  let extra = [];
  try { extra = JSON.parse(user.extra_perms || '[]'); } catch { /* ignore */ }
  return new Set([...base, ...extra]);
}

export function can(user, perm) {
  if (!user) return false;
  const p = user._perms || (user._perms = permsFor(user));
  return p.has('*') || p.has(perm);
}

/* ---------- sessions ---------- */
const COOKIE = 'mbr_session';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionDays * 864e5);
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha(token), userId, now(), expires.toISOString(), req.ip, String(req.get('user-agent') || '').slice(0, 200));
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires, path: '/',
  });
}

export function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
  res.clearCookie(COOKIE, { path: '/' });
}

export function destroyUserSessions(userId, exceptReq) {
  const keep = exceptReq?.cookies?.[COOKIE];
  if (keep) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha(keep));
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionMiddleware(req, _res, next) {
  req.cookies = parseCookies(req.headers.cookie);
  const token = req.cookies[COOKIE];
  if (token) {
    const row = db.prepare(`SELECT u.* , s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
                            WHERE s.token_hash = ?`).get(sha(token));
    if (row && row.active && row.expires_at > now()) {
      delete row.password_hash;
      req.user = row;
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول' });
  if (req.user.must_change_password && !req.path.startsWith('/auth/')) {
    return res.status(403).json({ error: 'يجب تغيير كلمة المرور المؤقتة أولًا', code: 'MUST_CHANGE_PASSWORD' });
  }
  next();
}

export function requirePerm(...perms) {
  return (req, res, next) => {
    if (perms.some((p) => can(req.user, p))) return next();
    res.status(403).json({ error: 'ليست لديك صلاحية لتنفيذ هذا الإجراء' });
  };
}

/* Basic brute-force protection for the login form. */
const attempts = new Map();
export function loginThrottle(key) {
  const rec = attempts.get(key) || { n: 0, until: 0 };
  if (rec.until > Date.now()) return Math.ceil((rec.until - Date.now()) / 1000);
  return 0;
}
export function loginFailed(key) {
  const rec = attempts.get(key) || { n: 0, until: 0 };
  rec.n += 1;
  if (rec.n >= 5) { rec.until = Date.now() + 5 * 60 * 1000; rec.n = 0; }
  attempts.set(key, rec);
}
export function loginOk(key) { attempts.delete(key); }

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
}
