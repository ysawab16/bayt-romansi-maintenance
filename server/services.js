import { db, now } from './db.js';
import { can } from './auth.js';
import { forbidden, notFound } from './util.js';
import { getSettings } from './seed.js';

/** SQL fragment + params restricting requests to what this user may see. Alias: r */
export function visibilityClause(user) {
  if (can(user, 'requests.view_all')) return { sql: 'r.deleted_at IS NULL', params: [] };
  if (user.role === 'engineer') return { sql: 'r.deleted_at IS NULL AND r.engineer_id = ?', params: [user.id] };
  return { sql: 'r.deleted_at IS NULL AND r.entity_id = ?', params: [user.entity_id ?? -1] };
}

export function canSeeRequest(user, r) {
  if (!r || r.deleted_at) return false;
  if (can(user, 'requests.view_all')) return true;
  if (user.role === 'engineer') return r.engineer_id === user.id;
  return r.entity_id === user.entity_id;
}

export function getRequestOr404(user, id) {
  const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  if (!r || r.deleted_at) throw notFound('طلب الصيانة غير موجود');
  if (!canSeeRequest(user, r)) throw forbidden('لا يمكنك الاطلاع على هذا الطلب');
  return r;
}

export function nextRequestNumber() {
  const year = new Date().getFullYear();
  const key = `request_${year}`;
  db.prepare('INSERT OR IGNORE INTO counters (name, value) VALUES (?, 0)').run(key);
  db.prepare('UPDATE counters SET value = value + 1 WHERE name = ?').run(key);
  const { value } = db.prepare('SELECT value FROM counters WHERE name = ?').get(key);
  return `MR-${year}-${String(value).padStart(5, '0')}`;
}

export function dueFromPriority(priority, from = new Date()) {
  const s = getSettings();
  const hours = Number(s[`sla_${priority}_hours`] || 168);
  return new Date(from.getTime() + hours * 3600e3).toISOString();
}

/** Parts cost = approved issues - approved returns linked to the request. */
export function partsCost(requestId) {
  const row = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN type = 'issue' THEN qty * unit_price WHEN type = 'return' THEN -qty * unit_price ELSE 0 END), 0) AS v
    FROM stock_movements WHERE request_id = ? AND status = 'approved'`).get(requestId);
  return Math.round(row.v * 100) / 100;
}

export function costSummary(requestId) {
  const c = db.prepare('SELECT * FROM request_costs WHERE request_id = ?').get(requestId) || {};
  const parts = partsCost(requestId);
  const external = c.external_purchases || 0;
  const workshop = c.workshop || 0;
  const labor = c.labor || 0;
  const other = c.other || 0;
  const total = Math.round((parts + external + workshop + labor + other) * 100) / 100;
  return {
    parts, external_purchases: external, workshop, labor, other, total,
    notes: c.notes || null, approved_by: c.approved_by || null, approved_at: c.approved_at || null,
    updated_at: c.updated_at || null,
  };
}

/** SQL expression for the total cost of request r (used in reports). */
export const TOTAL_COST_SQL = `(
  COALESCE((SELECT SUM(CASE WHEN m.type='issue' THEN m.qty*m.unit_price WHEN m.type='return' THEN -m.qty*m.unit_price ELSE 0 END)
            FROM stock_movements m WHERE m.request_id = r.id AND m.status='approved'),0)
  + COALESCE((SELECT c.external_purchases + c.workshop + c.labor + c.other FROM request_costs c WHERE c.request_id = r.id),0)
)`;
export const PARTS_COST_SQL = `COALESCE((SELECT SUM(CASE WHEN m.type='issue' THEN m.qty*m.unit_price WHEN m.type='return' THEN -m.qty*m.unit_price ELSE 0 END)
            FROM stock_movements m WHERE m.request_id = r.id AND m.status='approved'),0)`;

/** Financial records lock once the request is closed (approved), unless special permission. */
export function assertFinancialEditable(user, r) {
  if (r.status === 'closed' && !can(user, 'records.edit_locked')) {
    throw forbidden('الطلب مغلق ومعتمد؛ تعديل السجلات المالية يتطلب صلاحية خاصة');
  }
}

export function isOverdue(r) {
  return r.status !== 'closed' && r.due_at && r.due_at < now();
}

export function addHistory(requestId, from, to, user, note) {
  db.prepare(`INSERT INTO status_history (request_id, from_status, to_status, user_id, user_name, note, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`).run(requestId, from, to, user?.id ?? null, user?.full_name ?? null, note || null, now());
}
