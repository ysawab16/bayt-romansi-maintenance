import { Router } from 'express';
import { db, now, tx } from '../db.js';
import { can, requirePerm } from '../auth.js';
import { h, audit, bad, forbidden, notFound, str, num, int, oneOf, dateOnly } from '../util.js';
import { getRequestOr404, costSummary, assertFinancialEditable } from '../services.js';
import { actionsFor } from './requests.js';
import { upload, relStored, originalName, removeFiles } from '../uploads.js';

/* Mounted at /api/requests/:id — costs, invoices, spare parts used. */
export const requestFinance = Router({ mergeParams: true });

/* ---------- costs ---------- */
requestFinance.put('/costs', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  if (!can(req.user, 'costs.edit')) throw forbidden();
  assertFinancialEditable(req.user, rq);
  const b = req.body || {};
  const v = {
    external_purchases: num(b.external_purchases, { label: 'تكلفة المشتريات الخارجية' }),
    workshop: num(b.workshop, { label: 'تكلفة الورش والإصلاحات الخارجية' }),
    labor: num(b.labor, { label: 'تكلفة العمالة' }),
    other: num(b.other, { label: 'المصروفات الأخرى' }),
    notes: str(b.notes, { max: 1000, label: 'ملاحظات التكاليف' }),
  };
  const before = costSummary(rq.id);
  db.prepare(`INSERT INTO request_costs (request_id, external_purchases, workshop, labor, other, notes, updated_by, updated_at,
              approved_by, approved_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
              ON CONFLICT(request_id) DO UPDATE SET external_purchases = excluded.external_purchases, workshop = excluded.workshop,
              labor = excluded.labor, other = excluded.other, notes = excluded.notes, updated_by = excluded.updated_by,
              updated_at = excluded.updated_at, approved_by = NULL, approved_at = NULL`)
    .run(rq.id, v.external_purchases, v.workshop, v.labor, v.other, v.notes, req.user.id, now());
  const after = costSummary(rq.id);
  audit(req, rq.status === 'closed' ? 'costs.edit_locked' : 'costs.edit', 'request', rq.id,
    { number: rq.number, before, after });
  res.json(after);
}));

requestFinance.post('/costs/approve', h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  if (!can(req.user, 'costs.approve')) throw forbidden();
  assertFinancialEditable(req.user, rq);
  const t = now();
  db.prepare(`INSERT INTO request_costs (request_id, approved_by, approved_at, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(request_id) DO UPDATE SET approved_by = excluded.approved_by, approved_at = excluded.approved_at`)
    .run(rq.id, req.user.id, t, t);
  const summary = costSummary(rq.id);
  audit(req, 'costs.approve', 'request', rq.id, { number: rq.number, total: summary.total });
  res.json(summary);
}));

/* ---------- invoices ---------- */
function invoiceFields(b) {
  return {
    number: str(b.number, { max: 60, label: 'رقم الفاتورة' }),
    supplier: str(b.supplier, { max: 160, label: 'المورد' }),
    amount: num(b.amount, { label: 'قيمة الفاتورة', required: true }),
    invoice_date: dateOnly(b.invoice_date, { label: 'تاريخ الفاتورة', required: true }),
    kind: oneOf(b.kind || 'purchase', ['purchase', 'receipt', 'workshop', 'other'], 'نوع الفاتورة'),
    notes: str(b.notes, { max: 1000, label: 'الملاحظات' }),
  };
}

requestFinance.post('/invoices', upload.single('file'), h((req, res) => {
  try {
    const rq = getRequestOr404(req.user, int(req.params.id));
    if (!actionsFor(req.user, rq).manage_invoices) throw forbidden('لا يمكنك إضافة فواتير لهذا الطلب');
    assertFinancialEditable(req.user, rq);
    const f = invoiceFields(req.body);
    const t = now();
    const id = tx(() => {
      let attId = null;
      if (req.file) {
        attId = Number(db.prepare(`INSERT INTO attachments (request_id, kind, original_name, stored_name, mime, size, uploaded_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(rq.id, f.kind === 'receipt' ? 'receipt' : 'invoice', originalName(req.file),
          relStored(req.file), req.file.mimetype, req.file.size, req.user.id, t).lastInsertRowid);
      }
      const iid = Number(db.prepare(`INSERT INTO invoices (request_id, number, supplier, amount, invoice_date, kind, notes,
          attachment_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(rq.id, f.number, f.supplier, f.amount, f.invoice_date, f.kind, f.notes, attId, req.user.id, t, t).lastInsertRowid);
      audit(req, rq.status === 'closed' ? 'invoice.add_locked' : 'invoice.add', 'request', rq.id, { number: rq.number, invoice_id: iid, ...f });
      return iid;
    });
    res.status(201).json({ id });
  } catch (e) {
    if (req.file) removeFiles([req.file]);
    throw e;
  }
}));

/* Mounted at /api/invoices */
export const invoices = Router();

function loadInvoice(req) {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(int(req.params.iid));
  if (!inv) throw notFound('الفاتورة غير موجودة');
  const rq = getRequestOr404(req.user, inv.request_id);
  if (!actionsFor(req.user, rq).manage_invoices) throw forbidden('لا يمكنك تعديل هذه الفاتورة');
  assertFinancialEditable(req.user, rq);
  return { inv, rq };
}

invoices.put('/:iid', h((req, res) => {
  const { inv, rq } = loadInvoice(req);
  const f = invoiceFields(req.body || {});
  db.prepare(`UPDATE invoices SET number = ?, supplier = ?, amount = ?, invoice_date = ?, kind = ?, notes = ?, updated_at = ?
              WHERE id = ?`).run(f.number, f.supplier, f.amount, f.invoice_date, f.kind, f.notes, now(), inv.id);
  audit(req, rq.status === 'closed' ? 'invoice.edit_locked' : 'invoice.edit', 'request', rq.id,
    { number: rq.number, invoice_id: inv.id, before: inv, after: f });
  res.json({ ok: true });
}));

invoices.delete('/:iid', h((req, res) => {
  const { inv, rq } = loadInvoice(req);
  tx(() => {
    db.prepare('DELETE FROM invoices WHERE id = ?').run(inv.id);
    if (inv.attachment_id) db.prepare('DELETE FROM attachments WHERE id = ?').run(inv.attachment_id);
    audit(req, rq.status === 'closed' ? 'invoice.delete_locked' : 'invoice.delete', 'request', rq.id, { number: rq.number, invoice: inv });
  });
  res.json({ ok: true });
}));

/* ---------- spare parts used on a request ---------- */
requestFinance.post('/parts', requirePerm('inventory.record_usage'), h((req, res) => {
  const rq = getRequestOr404(req.user, int(req.params.id));
  if (!actionsFor(req.user, rq).record_parts) throw forbidden('لا يمكن تسجيل قطع غيار لهذا الطلب الآن');
  const b = req.body || {};
  const type = oneOf(b.type || 'issue', ['issue', 'return'], 'نوع الحركة');
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND active = 1').get(int(b.item_id));
  if (!item) throw bad('اختر قطعة غيار صحيحة');
  const qty = num(b.qty, { min: 0.01, label: 'الكمية', required: true });
  if (type === 'return') {
    const net = db.prepare(`SELECT COALESCE(SUM(CASE WHEN type='issue' THEN qty ELSE -qty END),0) n FROM stock_movements
        WHERE request_id = ? AND item_id = ? AND status = 'approved' AND type IN ('issue','return')`).get(rq.id, item.id).n;
    if (qty > net + 1e-9) throw bad(`لا يمكن إرجاع كمية أكبر من المصروفة لهذا الطلب (${net})`);
  }
  const t = now();
  const autoApprove = can(req.user, 'inventory.approve_issue') && b.approve_now !== false;
  const result = tx(() => {
    const mid = Number(db.prepare(`INSERT INTO stock_movements (item_id, type, qty, unit_price, request_id, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
      .run(item.id, type, qty, item.unit_price, rq.id, str(b.notes, { max: 500, label: 'الملاحظات' }), req.user.id, t).lastInsertRowid);
    audit(req, type === 'issue' ? 'stock.issue_request' : 'stock.return_request', 'request', rq.id,
      { number: rq.number, item: item.name, sku: item.sku, qty, unit_price: item.unit_price, movement_id: mid });
    if (autoApprove) decideMovement(req, mid, 'approve');
    return { id: mid, status: autoApprove ? 'approved' : 'pending' };
  });
  res.status(201).json(result);
}));

/** Approve or reject a pending movement. Approval changes stock; must run inside a transaction. */
export function decideMovement(req, movementId, decision) {
  const m = db.prepare('SELECT * FROM stock_movements WHERE id = ?').get(movementId);
  if (!m) throw notFound('الحركة غير موجودة');
  if (m.status !== 'pending') throw bad('تم البت في هذه الحركة مسبقًا');
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(m.item_id);
  const t = now();
  if (decision === 'reject') {
    db.prepare("UPDATE stock_movements SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?").run(req.user.id, t, m.id);
    audit(req, 'stock.reject', 'inventory_item', item.id, { movement_id: m.id, type: m.type, qty: m.qty, request_id: m.request_id });
    return;
  }
  if (m.request_id) {
    const rq = db.prepare('SELECT * FROM requests WHERE id = ?').get(m.request_id);
    assertFinancialEditable(req.user, rq);
  }
  const delta = m.type === 'issue' ? -m.qty : m.qty;
  const balance = Math.round((item.qty + delta) * 1000) / 1000;
  if (balance < 0) throw bad(`الكمية المتوفرة من "${item.name}" (${item.qty}) لا تكفي لصرف ${m.qty}`);
  db.prepare('UPDATE inventory_items SET qty = ?, updated_at = ? WHERE id = ?').run(balance, t, item.id);
  db.prepare("UPDATE stock_movements SET status = 'approved', decided_by = ?, decided_at = ?, balance_after = ? WHERE id = ?")
    .run(req.user.id, t, balance, m.id);
  audit(req, m.type === 'issue' ? 'stock.issue_approve' : 'stock.return_approve', 'inventory_item', item.id,
    { movement_id: m.id, item: item.name, qty: m.qty, balance_after: balance, request_id: m.request_id });
}
