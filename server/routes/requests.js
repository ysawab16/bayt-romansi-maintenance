import { Router } from 'express';
import fs from 'node:fs';
import { db, now, tx } from '../db.js';
import { can, requirePerm } from '../auth.js';
import {
  h, audit, bad, forbidden, notFound, str, int, oneOf, TYPES, PRIORITIES, STATUSES,
} from '../util.js';
import {
  visibilityClause, getRequestOr404, nextRequestNumber, dueFromPriority, costSummary, addHistory,
  isOverdue, TOTAL_COST_SQL, canSeeRequest,
} from '../services.js';
import { upload, relStored, originalName, removeFiles, absStored } from '../uploads.js';

const r = Router();

/* ---------- allowed actions for the UI and for enforcement ---------- */
export function actionsFor(user, req) {
  const s = req.status;
  const mgr = can(user, 'requests.assign');
  const reviewer = can(user, 'requests.review');
  const isEng = req.engineer_id === user.id && user.role === 'engineer';
  const open = s !== 'closed';
  const engWorking = isEng && ['assigned', 'in_progress', 'returned'].includes(s);
  const canFinance = open || can(user, 'records.edit_locked');
  return {
    start_review: mgr && s === 'new',
    assign: mgr && ['new', 'under_review', 'assigned', 'in_progress', 'returned'].includes(s),
    start_work: isEng && ['assigned', 'returned'].includes(s),
    write_report: isEng && ['in_progress', 'returned', 'assigned'].includes(s),
    submit: isEng && s === 'in_progress',
    forward: reviewer && s === 'pending_review',
    return: (reviewer && s === 'pending_review') || (can(user, 'requests.approve') && s === 'pending_approval'),
    approve: can(user, 'requests.approve') && s === 'pending_approval',
    delete: can(user, 'requests.delete'),
    upload_fault: open && (mgr || req.entity_id === user.entity_id),
    upload_after: isEng && ['in_progress', 'returned', 'assigned'].includes(s),
    edit_costs: can(user, 'costs.edit') && canFinance,
    approve_costs: can(user, 'costs.approve') && canFinance,
    manage_invoices: (can(user, 'invoices.manage') || (can(user, 'invoices.manage_own') && engWorking)) && canFinance,
    record_parts: can(user, 'inventory.record_usage') && (engWorking || can(user, 'requests.view_all')) && open,
    see_costs: can(user, 'costs.edit') || can(user, 'reports.view') || can(user, 'inventory.manage') || isEng
      || req.entity_id === user.entity_id,
  };
}

/* ---------- list / search ---------- */
r.get('/', h((req, res) => {
  const v = visibilityClause(req.user);
  const where = [v.sql];
  const params = [...v.params];
  const q = req.query;

  if (q.q) {
    where.push(`(r.number LIKE ? OR r.description LIKE ? OR r.asset LIKE ? OR r.requester_name LIKE ?
                 OR e.name LIKE ? OR u.full_name LIKE ?)`);
    const like = `%${String(q.q).trim()}%`;
    params.push(like, like, like, like, like, like);
  }
  if (q.number) { where.push('r.number LIKE ?'); params.push(`%${q.number}%`); }
  if (int(q.entity_id)) { where.push('r.entity_id = ?'); params.push(int(q.entity_id)); }
  if (int(q.engineer_id)) { where.push('r.engineer_id = ?'); params.push(int(q.engineer_id)); }
  if (q.type && TYPES[q.type]) { where.push('r.type = ?'); params.push(q.type); }
  if (q.priority && PRIORITIES[q.priority]) { where.push('r.priority = ?'); params.push(q.priority); }
  if (int(q.fault_category_id)) { where.push('r.fault_category_id = ?'); params.push(int(q.fault_category_id)); }
  if (q.status === 'open') where.push("r.status != 'closed'");
  else if (q.status === 'waiting_approval') where.push("r.status IN ('pending_review','pending_approval')");
  else if (q.status && STATUSES[q.status]) { where.push('r.status = ?'); params.push(q.status); }
  if (q.overdue === '1') { where.push("r.status != 'closed' AND r.due_at < ?"); params.push(now()); }
  if (q.from) { where.push('r.created_at >= ?'); params.push(`${q.from}T00:00:00`); }
  if (q.to) { where.push('r.created_at <= ?'); params.push(`${q.to}T23:59:59.999Z`); }

  const page = Math.max(1, int(q.page) || 1);
  const size = Math.min(100, Math.max(5, int(q.page_size) || 20));
  const sortMap = {
    newest: 'r.created_at DESC', oldest: 'r.created_at ASC', due: 'r.due_at IS NULL, r.due_at ASC',
    priority: "CASE r.priority WHEN 'urgent' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, r.created_at DESC",
  };
  const order = sortMap[q.sort] || sortMap.newest;
  const from = `FROM requests r JOIN entities e ON e.id = r.entity_id LEFT JOIN users u ON u.id = r.engineer_id
                LEFT JOIN fault_categories fc ON fc.id = r.fault_category_id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) c ${from}`).get(...params).c;
  const rows = db.prepare(`SELECT r.id, r.number, r.entity_id, e.name AS entity_name, r.requester_name, r.type, r.priority,
      r.status, r.description, r.asset, r.engineer_id, u.full_name AS engineer_name, fc.name AS fault_category,
      r.created_at, r.due_at, r.closed_at, ${TOTAL_COST_SQL} AS total_cost,
      (SELECT COUNT(*) FROM attachments a WHERE a.request_id = r.id) AS attachments_count
      ${from} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  const t = now();
  for (const row of rows) row.overdue = row.status !== 'closed' && row.due_at && row.due_at < t;
  res.json({ rows, total, page, page_size: size });
}));

/* ---------- create ---------- */
r.post('/', requirePerm('requests.create'), upload.array('photos', 10), h((req, res) => {
  try {
    const b = req.body;
    let entityId = req.user.entity_id;
    if (can(req.user, 'requests.create_any_entity') && int(b.entity_id)) entityId = int(b.entity_id);
    const entity = db.prepare('SELECT * FROM entities WHERE id = ? AND active = 1').get(entityId);
    if (!entity) throw bad('اختر الفرع أو الجهة');
    const type = oneOf(b.type, Object.keys(TYPES), 'نوع الصيانة');
    const priority = oneOf(b.priority || 'normal', Object.keys(PRIORITIES), 'درجة الأولوية');
    const description = str(b.description, { required: true, max: 4000, label: 'وصف المشكلة' });
    const requesterName = str(b.requester_name, { max: 120, label: 'اسم مقدم الطلب' }) || req.user.full_name;
    const fcId = int(b.fault_category_id);
    if (fcId && !db.prepare('SELECT 1 FROM fault_categories WHERE id = ?').get(fcId)) throw bad('تصنيف العطل غير صحيح');

    const t = now();
    const id = tx(() => {
      const number = nextRequestNumber();
      const info = db.prepare(`INSERT INTO requests (number, entity_id, requester_id, requester_name, type, fault_category_id,
          asset, description, priority, notes, status, due_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`)
        .run(number, entity.id, req.user.id, requesterName, type, fcId || null,
          str(b.asset, { max: 200, label: 'المعدة أو الموقع' }), description, priority,
          str(b.notes, { max: 2000, label: 'الملاحظات' }), dueFromPriority(priority), t, t);
      const rid = Number(info.lastInsertRowid);
      for (const f of req.files || []) {
        db.prepare(`INSERT INTO attachments (request_id, kind, original_name, stored_name, mime, size, uploaded_by, created_at)
                    VALUES (?, 'fault', ?, ?, ?, ?, ?, ?)`).run(rid, originalName(f), relStored(f), f.mimetype, f.size, req.user.id, t);
      }
      addHistory(rid, null, 'new', req.user, 'تم رفع الطلب');
      audit(req, 'request.create', 'request', rid, { number, entity: entity.name, type, priority, photos: (req.files || []).length });
      return rid;
    });
    res.status(201).json({ id, number: db.prepare('SELECT number FROM requests WHERE id = ?').get(id).number });
  } catch (e) {
    removeFiles(req.files);
    throw e;
  }
}));

/* ---------- detail ---------- */
r.get('/:id', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  res.json(requestDetail(req.user, rq));
}));

export function requestDetail(user, rq) {
  const entity = db.prepare('SELECT id, name, kind FROM entities WHERE id = ?').get(rq.entity_id);
  const engineer = rq.engineer_id
    ? db.prepare('SELECT id, full_name, specialty, phone FROM users WHERE id = ?').get(rq.engineer_id) : null;
  const category = rq.fault_category_id
    ? db.prepare('SELECT id, name FROM fault_categories WHERE id = ?').get(rq.fault_category_id) : null;
  const attachments = db.prepare(`SELECT a.id, a.kind, a.original_name, a.mime, a.size, a.created_at, a.uploaded_by,
      u.full_name AS uploaded_by_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.request_id = ? ORDER BY a.id`).all(rq.id);
  const history = db.prepare('SELECT * FROM status_history WHERE request_id = ? ORDER BY id').all(rq.id);
  const actions = actionsFor(user, rq);
  const reviewer = rq.mgr_reviewed_by ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(rq.mgr_reviewed_by) : null;
  const out = {
    ...rq, entity, engineer, category, attachments, history, actions,
    mgr_reviewed_by_name: reviewer?.full_name || null,
    overdue: isOverdue(rq),
    labels: { type: TYPES[rq.type], priority: PRIORITIES[rq.priority], status: STATUSES[rq.status] },
  };
  if (actions.see_costs) {
    out.costs = costSummary(rq.id);
    out.invoices = db.prepare(`SELECT i.*, u.full_name AS created_by_name FROM invoices i
        LEFT JOIN users u ON u.id = i.created_by WHERE i.request_id = ? ORDER BY i.id`).all(rq.id);
    out.parts = db.prepare(`SELECT m.*, it.name AS item_name, it.sku, it.unit, u.full_name AS created_by_name,
        d.full_name AS decided_by_name FROM stock_movements m JOIN inventory_items it ON it.id = m.item_id
        LEFT JOIN users u ON u.id = m.created_by LEFT JOIN users d ON d.id = m.decided_by
        WHERE m.request_id = ? ORDER BY m.id`).all(rq.id);
  }
  return out;
}

/* ---------- workflow actions ---------- */
r.post('/:id/action', h((req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  const action = String(b.action || '');
  const result = tx(() => {
    const rq = getRequestOr404(req.user, id);
    const allowed = actionsFor(req.user, rq);
    if (!allowed[action]) throw forbidden('هذا الإجراء غير متاح لك في حالة الطلب الحالية');
    const t = now();
    const note = str(b.note, { max: 2000, label: 'الملاحظة' });
    const set = (fields) => {
      const keys = Object.keys(fields);
      db.prepare(`UPDATE requests SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...keys.map((k) => fields[k]), t, id);
    };
    const move = (to, fields = {}, historyNote = note) => {
      set({ status: to, ...fields });
      addHistory(id, rq.status, to, req.user, historyNote);
    };

    switch (action) {
      case 'start_review':
        move('under_review');
        break;
      case 'assign': {
        const engId = int(b.engineer_id);
        const eng = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'engineer' AND active = 1").get(engId);
        if (!eng) throw bad('اختر مهندسًا صحيحًا');
        let due = rq.due_at;
        if (b.due_date) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(b.due_date)) throw bad('تاريخ الاستحقاق غير صحيح');
          due = new Date(`${b.due_date}T20:59:59.000Z`).toISOString(); // end of day, Riyadh time
        }
        const re = rq.engineer_id && rq.engineer_id !== eng.id;
        move('assigned', { engineer_id: eng.id, assigned_at: t, due_at: due },
          [re ? `إعادة توزيع إلى ${eng.full_name}` : `إسناد إلى ${eng.full_name}`, note].filter(Boolean).join(' — '));
        audit(req, re ? 'request.reassign' : 'request.assign', 'request', id,
          { number: rq.number, engineer: eng.full_name, previous_engineer_id: rq.engineer_id, due_at: due });
        return { status: 'assigned' };
      }
      case 'start_work':
        move('in_progress', { started_at: rq.started_at || t });
        break;
      case 'submit': {
        const report = str(b.work_report ?? rq.work_report, { max: 6000, label: 'تقرير الأعمال المنفذة' });
        if (!report) throw bad('اكتب تقريرًا مختصرًا عن الأعمال المنفذة قبل الإرسال');
        const afterCount = db.prepare("SELECT COUNT(*) c FROM attachments WHERE request_id = ? AND kind = 'after'").get(id).c;
        if (!afterCount) throw bad('أرفق صورة واحدة على الأقل توضح الحالة بعد الصيانة');
        move('pending_review', { work_report: report, submitted_at: t });
        break;
      }
      case 'forward':
        move('pending_approval', { mgr_reviewed_by: req.user.id, mgr_reviewed_at: t });
        break;
      case 'return':
        if (!note) throw bad('اكتب سبب الإعادة والنواقص المطلوب استكمالها');
        move('returned');
        break;
      case 'approve':
        move('closed', {
          approved_by: req.user.id, approved_by_name: req.user.full_name, approved_at: t, closed_at: t,
        }, note || 'اعتماد الإغلاق النهائي');
        break;
      default:
        throw bad('إجراء غير معروف');
    }
    audit(req, `request.${action}`, 'request', id, { number: rq.number, from: rq.status, note });
    return { status: db.prepare('SELECT status FROM requests WHERE id = ?').get(id).status };
  });
  res.json(result);
}));

/* Engineer saves the work report as a draft (without submitting). */
r.put('/:id/report', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  if (!actionsFor(req.user, rq).write_report) throw forbidden();
  const report = str(req.body?.work_report, { max: 6000, label: 'تقرير الأعمال' });
  db.prepare('UPDATE requests SET work_report = ?, updated_at = ? WHERE id = ?').run(report, now(), rq.id);
  audit(req, 'request.report_saved', 'request', rq.id, { number: rq.number });
  res.json({ ok: true });
}));

/* ---------- attachments ---------- */
r.post('/:id/attachments', upload.array('files', 10), h((req, res) => {
  try {
    const rq = getRequestOr404(req.user, int(req.params.id));
    const kind = oneOf(req.body.kind, ['fault', 'after', 'receipt', 'other'], 'نوع المرفق');
    const a = actionsFor(req.user, rq);
    const ok = (kind === 'fault' && a.upload_fault) || (kind === 'after' && a.upload_after)
      || (['receipt', 'other'].includes(kind) && (a.upload_after || a.manage_invoices));
    if (!ok) throw forbidden('لا يمكنك إضافة هذا النوع من المرفقات الآن');
    if (!req.files?.length) throw bad('اختر ملفًا واحدًا على الأقل');
    const t = now();
    tx(() => {
      for (const f of req.files) {
        db.prepare(`INSERT INTO attachments (request_id, kind, original_name, stored_name, mime, size, uploaded_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(rq.id, kind, originalName(f), relStored(f), f.mimetype, f.size, req.user.id, t);
      }
      audit(req, 'attachment.add', 'request', rq.id, { number: rq.number, kind, count: req.files.length });
    });
    res.status(201).json({ ok: true });
  } catch (e) {
    removeFiles(req.files);
    throw e;
  }
}));

r.delete('/:id/attachments/:aid', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  const att = db.prepare('SELECT * FROM attachments WHERE id = ? AND request_id = ?').get(int(req.params.aid), rq.id);
  if (!att) throw notFound('المرفق غير موجود');
  const locked = ['pending_approval', 'closed'].includes(rq.status);
  if (locked && !can(req.user, 'records.edit_locked')) throw forbidden('لا يمكن حذف المرفقات بعد إرسال الطلب للاعتماد');
  if (att.uploaded_by !== req.user.id && !can(req.user, 'requests.assign')) throw forbidden('يمكن حذف المرفق من قِبل من رفعه فقط');
  if (db.prepare('SELECT 1 FROM invoices WHERE attachment_id = ?').get(att.id)) throw bad('هذا المرفق مرتبط بفاتورة؛ احذفه من قسم الفواتير');
  db.prepare('DELETE FROM attachments WHERE id = ?').run(att.id);
  // The file stays on disk so that the audit trail can be reconstructed if needed.
  audit(req, 'attachment.delete', 'request', rq.id, { number: rq.number, attachment: att.original_name, stored: att.stored_name });
  res.json({ ok: true });
}));

/* ---------- delete (special permission only, soft delete) ---------- */
r.delete('/:id', requirePerm('requests.delete'), h((req, res) => {
  const rq = db.prepare('SELECT * FROM requests WHERE id = ? AND deleted_at IS NULL').get(int(req.params.id));
  if (!rq) throw notFound('طلب الصيانة غير موجود');
  const reason = str(req.body?.reason, { required: true, max: 500, label: 'سبب الحذف' });
  db.prepare('UPDATE requests SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(now(), req.user.id, rq.id);
  audit(req, 'request.delete', 'request', rq.id, { number: rq.number, reason });
  res.json({ ok: true });
}));

/* ---------- request audit trail ---------- */
r.get('/:id/audit', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  const rows = db.prepare(`SELECT * FROM audit_log WHERE target_type = 'request' AND target_id = ? ORDER BY id DESC LIMIT 300`).all(rq.id);
  res.json(rows);
}));

export default r;

/* ---------- file download (mounted separately at /api/files) ---------- */
export const files = Router();
files.get('/:id', h((req, res) => {
  const att = db.prepare('SELECT * FROM attachments WHERE id = ?').get(int(req.params.id));
  if (!att) throw notFound('الملف غير موجود');
  const rq = db.prepare('SELECT * FROM requests WHERE id = ?').get(att.request_id);
  if (!canSeeRequest(req.user, rq)) throw forbidden();
  const abs = absStored(att.stored_name);
  if (!fs.existsSync(abs)) throw notFound('الملف غير موجود على الخادم');
  res.setHeader('Content-Type', att.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  const disp = req.query.download === '1' ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${disp}; filename*=UTF-8''${encodeURIComponent(att.original_name)}`);
  fs.createReadStream(abs).pipe(res);
}));
