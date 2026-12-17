import { db, now } from './db.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (msg) => new HttpError(400, msg);
export const forbidden = (msg = 'ليست لديك صلاحية لتنفيذ هذا الإجراء') => new HttpError(403, msg);
export const notFound = (msg = 'العنصر غير موجود') => new HttpError(404, msg);

/** Wrap async/sync route handlers so thrown errors reach the error handler. */
export const h = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (e) { next(e); }
};

export function audit(req, action, targetType, targetId, details) {
  db.prepare(`INSERT INTO audit_log (user_id, user_name, action, target_type, target_id, details, ip, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(req.user?.id ?? null, req.user?.full_name ?? null, action, targetType ?? null, targetId ?? null,
      details ? JSON.stringify(details) : null, req.ip ?? null, now());
}

export function str(v, { max = 2000, required = false, label = 'الحقل' } = {}) {
  if (v === undefined || v === null) v = '';
  v = String(v).trim();
  if (required && !v) throw bad(`${label} مطلوب`);
  if (v.length > max) throw bad(`${label} أطول من المسموح (${max} حرف)`);
  return v || null;
}

export function num(v, { min = 0, max = 1e12, label = 'القيمة', required = false } = {}) {
  if (v === '' || v === undefined || v === null) {
    if (required) throw bad(`${label} مطلوب`);
    return 0;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${label} يجب أن يكون رقمًا`);
  if (n < min || n > max) throw bad(`${label} خارج النطاق المسموح`);
  return Math.round(n * 100) / 100;
}

export function int(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

export function oneOf(v, allowed, label = 'القيمة') {
  if (!allowed.includes(v)) throw bad(`${label} غير صحيحة`);
  return v;
}

export function dateOnly(v, { label = 'التاريخ', required = false } = {}) {
  if (!v) { if (required) throw bad(`${label} مطلوب`); return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad(`${label} غير صحيح`);
  return String(v);
}

export const TYPES = { building: 'صيانة المباني', equipment: 'صيانة المعدات', vehicle: 'صيانة المركبات' };
export const PRIORITIES = { normal: 'عادي', medium: 'متوسط', urgent: 'عاجل' };
export const STATUSES = {
  new: 'طلب جديد',
  under_review: 'قيد المراجعة',
  assigned: 'تم إسناده للمهندس',
  in_progress: 'قيد التنفيذ',
  pending_review: 'بانتظار المراجعة',
  pending_approval: 'بانتظار اعتماد الإغلاق',
  closed: 'مغلق ومعتمد',
  returned: 'معاد للمهندس لاستكمال العمل',
};
export const OPEN_STATUSES = Object.keys(STATUSES).filter((s) => s !== 'closed');
