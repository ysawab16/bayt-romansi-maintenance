import { Router } from 'express';
import { db, now, tx } from '../db.js';
import { can, requirePerm } from '../auth.js';
import { h, audit, bad, forbidden, notFound, str, int, oneOf, dateOnly, TYPES } from '../util.js';
import { nextRequestNumber, dueFromPriority, addHistory } from '../services.js';
import { getSettings } from '../seed.js';

const r = Router();

export function addInterval(dateStr, value, unit) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + value);
  if (unit === 'week') d.setUTCDate(d.getUTCDate() + 7 * value);
  if (unit === 'month') {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + value);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  if (unit === 'year') d.setUTCFullYear(d.getUTCFullYear() + value);
  return d.toISOString().slice(0, 10);
}

const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // Riyadh date

r.get('/', requirePerm('pm.view', 'pm.manage'), h((req, res) => {
  const where = ['1=1'];
  const p = [];
  if (req.user.role === 'engineer') { where.push('p.engineer_id = ?'); p.push(req.user.id); }
  if (req.query.type && TYPES[req.query.type]) { where.push('p.type = ?'); p.push(req.query.type); }
  if (req.query.active !== 'all') where.push('p.active = 1');
  const rows = db.prepare(`SELECT p.*, u.full_name AS engineer_name, e.name AS entity_name,
      (SELECT MAX(done_date) FROM pm_log l WHERE l.schedule_id = p.id) AS last_logged
      FROM pm_schedules p LEFT JOIN users u ON u.id = p.engineer_id LEFT JOIN entities e ON e.id = p.entity_id
      WHERE ${where.join(' AND ')} ORDER BY p.active DESC, p.next_date`).all(...p);
  const t = today();
  const alertDays = Number(getSettings().pm_alert_days || 7);
  const soon = new Date(Date.now() + alertDays * 864e5).toISOString().slice(0, 10);
  for (const row of rows) row.state = row.next_date < t ? 'overdue' : row.next_date <= soon ? 'soon' : 'ok';
  res.json({ rows, alert_days: alertDays, today: t });
}));

function fields(b) {
  const lastDate = dateOnly(b.last_date, { label: 'تاريخ آخر صيانة' });
  const everyValue = int(b.every_value);
  if (!everyValue || everyValue < 1 || everyValue > 365) throw bad('تكرار الصيانة غير صحيح');
  const everyUnit = oneOf(b.every_unit, ['day', 'week', 'month', 'year'], 'وحدة التكرار');
  let nextDate = dateOnly(b.next_date, { label: 'موعد الصيانة القادمة' });
  if (!nextDate) {
    if (!lastDate) throw bad('أدخل تاريخ آخر صيانة أو موعد الصيانة القادمة');
    nextDate = addInterval(lastDate, everyValue, everyUnit);
  }
  const engId = int(b.engineer_id);
  if (engId && !db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'engineer'").get(engId)) throw bad('المهندس غير صحيح');
  return {
    asset_name: str(b.asset_name, { required: true, max: 160, label: 'اسم المعدة أو المركبة أو الموقع' }),
    type: oneOf(b.type, Object.keys(TYPES), 'نوع الصيانة'),
    task: str(b.task, { required: true, max: 500, label: 'الصيانة المطلوبة' }),
    entity_id: int(b.entity_id) || null,
    last_date: lastDate,
    next_date: nextDate,
    every_value: everyValue,
    every_unit: everyUnit,
    engineer_id: engId || null,
    notes: str(b.notes, { max: 1000, label: 'الملاحظات' }),
  };
}

r.post('/', requirePerm('pm.manage'), h((req, res) => {
  const f = fields(req.body || {});
  const t = now();
  const id = Number(db.prepare(`INSERT INTO pm_schedules (asset_name, type, task, entity_id, last_date, next_date, every_value,
      every_unit, engineer_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(f.asset_name, f.type, f.task, f.entity_id, f.last_date, f.next_date, f.every_value, f.every_unit, f.engineer_id, f.notes, t, t)
    .lastInsertRowid);
  audit(req, 'pm.create', 'pm_schedule', id, f);
  res.status(201).json({ id });
}));

r.put('/:id', requirePerm('pm.manage'), h((req, res) => {
  const s = db.prepare('SELECT * FROM pm_schedules WHERE id = ?').get(int(req.params.id));
  if (!s) throw notFound('الجدول غير موجود');
  const f = fields({ ...s, ...req.body });
  const active = req.body?.active === undefined ? s.active : (req.body.active ? 1 : 0);
  db.prepare(`UPDATE pm_schedules SET asset_name=?, type=?, task=?, entity_id=?, last_date=?, next_date=?, every_value=?, every_unit=?,
      engineer_id=?, notes=?, active=?, updated_at=? WHERE id=?`)
    .run(f.asset_name, f.type, f.task, f.entity_id, f.last_date, f.next_date, f.every_value, f.every_unit, f.engineer_id, f.notes, active, now(), s.id);
  audit(req, 'pm.update', 'pm_schedule', s.id, { before: s, after: { ...f, active } });
  res.json({ ok: true });
}));

/* Record that the periodic maintenance was done; rolls the next date forward. */
r.post('/:id/done', h((req, res) => {
  const s = db.prepare('SELECT * FROM pm_schedules WHERE id = ?').get(int(req.params.id));
  if (!s) throw notFound('الجدول غير موجود');
  if (!can(req.user, 'pm.manage') && s.engineer_id !== req.user.id) throw forbidden();
  const done = dateOnly(req.body?.done_date, { label: 'تاريخ التنفيذ' }) || today();
  const next = addInterval(done, s.every_value, s.every_unit);
  tx(() => {
    db.prepare(`INSERT INTO pm_log (schedule_id, done_date, request_id, user_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(s.id, done, int(req.body?.request_id) || null, req.user.id, str(req.body?.notes, { max: 500, label: 'الملاحظات' }), now());
    db.prepare('UPDATE pm_schedules SET last_date = ?, next_date = ?, updated_at = ? WHERE id = ?').run(done, next, now(), s.id);
    audit(req, 'pm.done', 'pm_schedule', s.id, { asset: s.asset_name, done_date: done, next_date: next });
  });
  res.json({ next_date: next });
}));

/* Open a maintenance request from a schedule (pre-assigned to its engineer). */
r.post('/:id/request', requirePerm('pm.manage'), h((req, res) => {
  const s = db.prepare('SELECT * FROM pm_schedules WHERE id = ?').get(int(req.params.id));
  if (!s) throw notFound('الجدول غير موجود');
  const entityId = s.entity_id || db.prepare("SELECT id FROM entities WHERE kind = 'maint_mgr'").get().id;
  const t = now();
  const out = tx(() => {
    const number = nextRequestNumber();
    const status = s.engineer_id ? 'assigned' : 'new';
    const id = Number(db.prepare(`INSERT INTO requests (number, entity_id, requester_id, requester_name, type, asset, description,
        priority, notes, status, engineer_id, assigned_at, due_at, pm_schedule_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'medium', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(number, entityId, req.user.id, req.user.full_name, s.type, s.asset_name, `صيانة وقائية: ${s.task}`,
        `موعد الصيانة المجدول: ${s.next_date}`, status, s.engineer_id, s.engineer_id ? t : null,
        new Date(`${s.next_date}T20:59:59.000Z`) > new Date() ? new Date(`${s.next_date}T20:59:59.000Z`).toISOString() : dueFromPriority('medium'),
        s.id, t, t).lastInsertRowid);
    addHistory(id, null, 'new', req.user, 'طلب صيانة وقائية من الجدول الدوري');
    if (status === 'assigned') addHistory(id, 'new', 'assigned', req.user, 'إسناد تلقائي للمسؤول عن الجدول');
    audit(req, 'request.create', 'request', id, { number, from_pm_schedule: s.id });
    return { id, number };
  });
  res.status(201).json(out);
}));

r.get('/:id/log', requirePerm('pm.view', 'pm.manage'), h((req, res) => {
  res.json(db.prepare(`SELECT l.*, u.full_name AS user_name, rq.number AS request_number FROM pm_log l
      LEFT JOIN users u ON u.id = l.user_id LEFT JOIN requests rq ON rq.id = l.request_id
      WHERE l.schedule_id = ? ORDER BY l.done_date DESC`).all(int(req.params.id)));
}));

export default r;
