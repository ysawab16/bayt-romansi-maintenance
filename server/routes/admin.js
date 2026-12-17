import { Router } from 'express';
import { db, now } from '../db.js';
import {
  can, requirePerm, hashPassword, validatePasswordStrength, ROLES, SPECIAL_PERMS, destroyUserSessions,
} from '../auth.js';
import { h, audit, bad, notFound, str, int, oneOf, TYPES, PRIORITIES, STATUSES } from '../util.js';
import { getSettings } from '../seed.js';

const r = Router();

/* ---------- shared lookups for the UI ---------- */
r.get('/meta', h((req, res) => {
  const s = getSettings();
  const out = {
    entities: db.prepare('SELECT id, name, kind, city, active FROM entities ORDER BY sort, id').all(),
    fault_categories: db.prepare('SELECT id, name, active FROM fault_categories ORDER BY id').all(),
    labels: { types: TYPES, priorities: PRIORITIES, statuses: STATUSES, roles: ROLES, special_perms: SPECIAL_PERMS },
    settings: { currency: s.currency, org_name: s.org_name, pm_alert_days: s.pm_alert_days,
      sla_urgent_hours: s.sla_urgent_hours, sla_medium_hours: s.sla_medium_hours, sla_normal_hours: s.sla_normal_hours },
  };
  if (can(req.user, 'requests.assign') || can(req.user, 'pm.manage') || can(req.user, 'reports.view')
      || can(req.user, 'requests.view_all')) {
    out.engineers = db.prepare("SELECT id, full_name, specialty, active FROM users WHERE role = 'engineer' ORDER BY full_name").all();
  }
  res.json(out);
}));

/* ---------- engineers overview ---------- */
r.get('/engineers', requirePerm('engineers.view', 'requests.assign'), h((_req, res) => {
  const t = now();
  res.json(db.prepare(`SELECT u.id, u.full_name, u.username, u.specialty, u.phone, u.active,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL) AS total,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL AND r.status IN ('assigned','returned')) AS waiting,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL AND r.status = 'in_progress') AS in_progress,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL AND r.status IN ('pending_review','pending_approval')) AS in_review,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL AND r.status = 'closed') AS closed,
      (SELECT COUNT(*) FROM requests r WHERE r.engineer_id = u.id AND r.deleted_at IS NULL AND r.status != 'closed' AND r.due_at < ?) AS overdue
      FROM users u WHERE u.role = 'engineer' ORDER BY u.active DESC, u.full_name`).all(t));
}));

/* ---------- users ---------- */
const USER_COLS = `u.id, u.username, u.full_name, u.role, u.entity_id, e.name AS entity_name, u.specialty, u.phone, u.email,
  u.extra_perms, u.active, u.must_change_password, u.last_login_at, u.created_at`;

r.get('/users', requirePerm('users.manage'), h((_req, res) => {
  const rows = db.prepare(`SELECT ${USER_COLS} FROM users u LEFT JOIN entities e ON e.id = u.entity_id ORDER BY u.active DESC, u.role, u.full_name`).all();
  for (const row of rows) row.extra_perms = JSON.parse(row.extra_perms || '[]');
  res.json(rows);
}));

function userFields(b, existing) {
  const role = oneOf(b.role ?? existing?.role, Object.keys(ROLES), 'نوع الحساب');
  let entityId = int(b.entity_id ?? existing?.entity_id);
  const kindFor = { system_admin: 'sys_admin', maint_manager: 'maint_mgr', hq_officer: 'hq' };
  if (kindFor[role]) entityId = db.prepare('SELECT id FROM entities WHERE kind = ?').get(kindFor[role])?.id;
  if (role === 'branch_officer') {
    const e = db.prepare("SELECT * FROM entities WHERE id = ? AND kind = 'branch'").get(entityId);
    if (!e) throw bad('اختر الفرع الذي يتبع له مسؤول الفرع');
  }
  if (['engineer', 'inventory_officer'].includes(role)) entityId = null;
  let extra = b.extra_perms ?? (existing ? JSON.parse(existing.extra_perms || '[]') : []);
  if (!Array.isArray(extra)) extra = [];
  extra = extra.filter((p) => SPECIAL_PERMS[p]);
  return {
    full_name: str(b.full_name ?? existing?.full_name, { required: true, max: 120, label: 'الاسم الكامل' }),
    role,
    entity_id: entityId || null,
    specialty: role === 'engineer' ? str(b.specialty ?? existing?.specialty, { max: 120, label: 'التخصص' }) : null,
    phone: str(b.phone ?? existing?.phone, { max: 30, label: 'الجوال' }),
    email: str(b.email ?? existing?.email, { max: 120, label: 'البريد' }),
    extra_perms: JSON.stringify(extra),
  };
}

r.post('/users', requirePerm('users.manage'), h((req, res) => {
  const b = req.body || {};
  const username = str(b.username, { required: true, max: 40, label: 'اسم المستخدم' });
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) throw bad('اسم المستخدم: حروف إنجليزية وأرقام فقط (3 أحرف على الأقل)');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw bad('اسم المستخدم مستخدم مسبقًا');
  const pwErr = validatePasswordStrength(b.password);
  if (pwErr) throw bad(pwErr);
  const f = userFields(b);
  const id = Number(db.prepare(`INSERT INTO users (username, full_name, password_hash, role, entity_id, specialty, phone, email,
      extra_perms, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
    .run(username, f.full_name, hashPassword(b.password), f.role, f.entity_id, f.specialty, f.phone, f.email, f.extra_perms, now())
    .lastInsertRowid);
  audit(req, 'user.create', 'user', id, { username, ...f });
  res.status(201).json({ id });
}));

r.put('/users/:id', requirePerm('users.manage'), h((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(int(req.params.id));
  if (!u) throw notFound('المستخدم غير موجود');
  const b = req.body || {};
  const f = userFields(b, u);
  const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
  if (u.id === req.user.id && (!active || f.role !== 'system_admin')) throw bad('لا يمكنك تعطيل حسابك أو تغيير دورك بنفسك');
  if (u.role === 'engineer' && f.role !== 'engineer') {
    const open = db.prepare("SELECT COUNT(*) c FROM requests WHERE engineer_id = ? AND status != 'closed' AND deleted_at IS NULL").get(u.id).c;
    if (open) throw bad(`لدى المهندس ${open} طلبات مفتوحة؛ أعد توزيعها أولًا`);
  }
  db.prepare(`UPDATE users SET full_name=?, role=?, entity_id=?, specialty=?, phone=?, email=?, extra_perms=?, active=? WHERE id=?`)
    .run(f.full_name, f.role, f.entity_id, f.specialty, f.phone, f.email, f.extra_perms, active, u.id);
  if (b.password) {
    const pwErr = validatePasswordStrength(b.password);
    if (pwErr) throw bad(pwErr);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(b.password), u.id);
    destroyUserSessions(u.id);
  }
  if (!active) destroyUserSessions(u.id);
  const { password_hash: _ph, ...before } = u;
  audit(req, 'user.update', 'user', u.id, { before, after: { ...f, active }, password_reset: Boolean(b.password) });
  res.json({ ok: true });
}));

/* ---------- entities (branches) ---------- */
r.post('/entities', requirePerm('entities.manage'), h((req, res) => {
  const name = str(req.body?.name, { required: true, max: 80, label: 'اسم الفرع' });
  if (db.prepare('SELECT 1 FROM entities WHERE name = ?').get(name)) throw bad('الاسم مستخدم مسبقًا');
  const sort = (db.prepare('SELECT MAX(sort) m FROM entities').get().m || 0) + 1;
  const id = Number(db.prepare("INSERT INTO entities (name, kind, city, sort, created_at) VALUES (?, 'branch', ?, ?, ?)")
    .run(name, str(req.body?.city, { max: 60, label: 'المدينة' }), sort, now()).lastInsertRowid);
  audit(req, 'entity.create', 'entity', id, { name });
  res.status(201).json({ id });
}));

r.put('/entities/:id', requirePerm('entities.manage'), h((req, res) => {
  const e = db.prepare('SELECT * FROM entities WHERE id = ?').get(int(req.params.id));
  if (!e) throw notFound('الفرع غير موجود');
  const name = str(req.body?.name ?? e.name, { required: true, max: 80, label: 'الاسم' });
  if (db.prepare('SELECT 1 FROM entities WHERE name = ? AND id != ?').get(name, e.id)) throw bad('الاسم مستخدم مسبقًا');
  const active = req.body?.active === undefined ? e.active : (req.body.active ? 1 : 0);
  if (!active && e.kind !== 'branch') throw bad('لا يمكن تعطيل الجهات الأساسية');
  db.prepare('UPDATE entities SET name = ?, city = ?, active = ? WHERE id = ?')
    .run(name, str(req.body?.city ?? e.city, { max: 60, label: 'المدينة' }), active, e.id);
  audit(req, 'entity.update', 'entity', e.id, { before: e, after: { name, active } });
  res.json({ ok: true });
}));

/* ---------- fault categories ---------- */
r.post('/fault-categories', requirePerm('settings.manage'), h((req, res) => {
  const name = str(req.body?.name, { required: true, max: 60, label: 'اسم التصنيف' });
  if (db.prepare('SELECT 1 FROM fault_categories WHERE name = ?').get(name)) throw bad('التصنيف موجود مسبقًا');
  const id = Number(db.prepare('INSERT INTO fault_categories (name) VALUES (?)').run(name).lastInsertRowid);
  audit(req, 'fault_category.create', 'fault_category', id, { name });
  res.status(201).json({ id });
}));

r.put('/fault-categories/:id', requirePerm('settings.manage'), h((req, res) => {
  const c = db.prepare('SELECT * FROM fault_categories WHERE id = ?').get(int(req.params.id));
  if (!c) throw notFound();
  const name = str(req.body?.name ?? c.name, { required: true, max: 60, label: 'اسم التصنيف' });
  const active = req.body?.active === undefined ? c.active : (req.body.active ? 1 : 0);
  db.prepare('UPDATE fault_categories SET name = ?, active = ? WHERE id = ?').run(name, active, c.id);
  audit(req, 'fault_category.update', 'fault_category', c.id, { before: c, after: { name, active } });
  res.json({ ok: true });
}));

/* ---------- settings ---------- */
r.put('/settings', requirePerm('settings.manage'), h((req, res) => {
  const b = req.body || {};
  const allowed = ['sla_urgent_hours', 'sla_medium_hours', 'sla_normal_hours', 'pm_alert_days', 'currency', 'org_name'];
  const before = getSettings();
  for (const k of allowed) {
    if (b[k] === undefined) continue;
    let v = String(b[k]).trim();
    if (k.startsWith('sla_') || k === 'pm_alert_days') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 24 * 365) throw bad('قيمة المدة غير صحيحة');
      v = String(n);
    } else if (!v || v.length > 60) throw bad('قيمة غير صحيحة');
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  }
  audit(req, 'settings.update', 'settings', null, { before, after: getSettings() });
  res.json(getSettings());
}));

/* ---------- audit log ---------- */
r.get('/audit', requirePerm('audit.view'), h((req, res) => {
  const where = ['1=1'];
  const p = [];
  if (req.query.q) {
    where.push('(a.action LIKE ? OR a.user_name LIKE ? OR a.details LIKE ?)');
    const l = `%${req.query.q}%`;
    p.push(l, l, l);
  }
  if (req.query.action) { where.push('a.action LIKE ?'); p.push(`${req.query.action}%`); }
  if (int(req.query.user_id)) { where.push('a.user_id = ?'); p.push(int(req.query.user_id)); }
  if (req.query.from) { where.push('a.created_at >= ?'); p.push(`${req.query.from}T00:00:00`); }
  if (req.query.to) { where.push('a.created_at <= ?'); p.push(`${req.query.to}T23:59:59.999Z`); }
  const page = Math.max(1, int(req.query.page) || 1);
  const size = 50;
  const total = db.prepare(`SELECT COUNT(*) c FROM audit_log a WHERE ${where.join(' AND ')}`).get(...p).c;
  const rows = db.prepare(`SELECT a.*, rq.number AS request_number FROM audit_log a
      LEFT JOIN requests rq ON a.target_type = 'request' AND rq.id = a.target_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...p, size, (page - 1) * size);
  res.json({ rows, total, page, page_size: size });
}));

export default r;
