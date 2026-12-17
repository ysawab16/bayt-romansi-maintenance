import { Router } from 'express';
import { db, now, tx } from '../db.js';
import { requirePerm } from '../auth.js';
import { h, audit, bad, notFound, str, num, int, oneOf, dateOnly } from '../util.js';
import { decideMovement } from './finance.js';

const r = Router();

r.get('/items', requirePerm('inventory.view'), h((req, res) => {
  const where = ['1=1'];
  const p = [];
  if (req.query.q) {
    where.push('(name LIKE ? OR sku LIKE ? OR category LIKE ? OR supplier LIKE ?)');
    const l = `%${String(req.query.q).trim()}%`;
    p.push(l, l, l, l);
  }
  if (req.query.category) { where.push('category = ?'); p.push(req.query.category); }
  if (req.query.low === '1') where.push('qty <= min_qty');
  if (req.query.active !== 'all') where.push('active = 1');
  const rows = db.prepare(`SELECT *, qty * unit_price AS value, (qty <= min_qty) AS low,
      (SELECT COUNT(*) FROM stock_movements m WHERE m.item_id = inventory_items.id AND m.status = 'pending') AS pending
      FROM inventory_items WHERE ${where.join(' AND ')} ORDER BY (qty <= min_qty) DESC, name`).all(...p);
  const categories = db.prepare("SELECT DISTINCT category FROM inventory_items WHERE category IS NOT NULL AND category != '' ORDER BY category")
    .all().map((x) => x.category);
  res.json({ rows, categories });
}));

function itemFields(b) {
  return {
    sku: str(b.sku, { required: true, max: 60, label: 'رقم الصنف' }),
    name: str(b.name, { required: true, max: 160, label: 'اسم القطعة' }),
    category: str(b.category, { max: 80, label: 'التصنيف' }),
    unit: str(b.unit, { max: 30, label: 'الوحدة' }) || 'قطعة',
    min_qty: num(b.min_qty, { label: 'الحد الأدنى' }),
    unit_price: num(b.unit_price, { label: 'سعر الوحدة' }),
    supplier: str(b.supplier, { max: 160, label: 'المورد' }),
    purchase_date: dateOnly(b.purchase_date, { label: 'تاريخ الشراء' }),
    location: str(b.location, { max: 120, label: 'موقع التخزين' }),
  };
}

r.post('/items', requirePerm('inventory.manage'), h((req, res) => {
  const f = itemFields(req.body || {});
  const opening = num(req.body?.qty, { label: 'الكمية الافتتاحية' });
  if (db.prepare('SELECT 1 FROM inventory_items WHERE sku = ?').get(f.sku)) throw bad('رقم الصنف مستخدم مسبقًا');
  const t = now();
  const id = tx(() => {
    const iid = Number(db.prepare(`INSERT INTO inventory_items (sku, name, category, unit, qty, min_qty, unit_price, supplier,
        purchase_date, location, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(f.sku, f.name, f.category, f.unit, opening, f.min_qty, f.unit_price, f.supplier, f.purchase_date, f.location, t, t).lastInsertRowid);
    if (opening > 0) {
      db.prepare(`INSERT INTO stock_movements (item_id, type, qty, unit_price, status, supplier, notes, balance_after, created_by, created_at,
          decided_by, decided_at) VALUES (?, 'opening', ?, ?, 'approved', ?, 'رصيد افتتاحي', ?, ?, ?, ?, ?)`)
        .run(iid, opening, f.unit_price, f.supplier, opening, req.user.id, t, req.user.id, t);
    }
    audit(req, 'inventory.item_add', 'inventory_item', iid, { ...f, opening_qty: opening });
    return iid;
  });
  res.status(201).json({ id });
}));

r.put('/items/:id', requirePerm('inventory.manage'), h((req, res) => {
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(int(req.params.id));
  if (!item) throw notFound('الصنف غير موجود');
  const f = itemFields(req.body || {});
  if (db.prepare('SELECT 1 FROM inventory_items WHERE sku = ? AND id != ?').get(f.sku, item.id)) throw bad('رقم الصنف مستخدم مسبقًا');
  const active = req.body?.active === undefined ? item.active : (req.body.active ? 1 : 0);
  db.prepare(`UPDATE inventory_items SET sku=?, name=?, category=?, unit=?, min_qty=?, unit_price=?, supplier=?, purchase_date=?,
      location=?, active=?, updated_at=? WHERE id=?`)
    .run(f.sku, f.name, f.category, f.unit, f.min_qty, f.unit_price, f.supplier, f.purchase_date, f.location, active, now(), item.id);
  audit(req, 'inventory.item_edit', 'inventory_item', item.id, { before: item, after: { ...f, active } });
  res.json({ ok: true });
}));

r.get('/items/:id', requirePerm('inventory.view'), h((req, res) => {
  const item = db.prepare('SELECT *, qty * unit_price AS value FROM inventory_items WHERE id = ?').get(int(req.params.id));
  if (!item) throw notFound('الصنف غير موجود');
  const moves = db.prepare(`SELECT m.*, u.full_name AS created_by_name, d.full_name AS decided_by_name, rq.number AS request_number
      FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by LEFT JOIN users d ON d.id = m.decided_by
      LEFT JOIN requests rq ON rq.id = m.request_id WHERE m.item_id = ? ORDER BY m.id DESC`).all(item.id);
  res.json({ item, moves });
}));

/* Purchases, returns to store and stock-count adjustments (direct, by inventory managers). */
r.post('/items/:id/movements', requirePerm('inventory.manage'), h((req, res) => {
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(int(req.params.id));
  if (!item) throw notFound('الصنف غير موجود');
  const b = req.body || {};
  const type = oneOf(b.type, ['purchase', 'issue', 'return', 'adjust'], 'نوع الحركة');
  const t = now();
  const out = tx(() => {
    let qty; let delta; let price = item.unit_price;
    if (type === 'adjust') {
      const counted = num(b.counted_qty, { label: 'الكمية الفعلية بعد الجرد', required: true });
      delta = counted - item.qty;
      qty = delta;
    } else {
      qty = num(b.qty, { min: 0.01, label: 'الكمية', required: true });
      delta = type === 'issue' ? -qty : qty;
      if (type === 'purchase' && b.unit_price !== undefined && b.unit_price !== '') price = num(b.unit_price, { label: 'سعر الوحدة' });
    }
    const balance = Math.round((item.qty + delta) * 1000) / 1000;
    if (balance < 0) throw bad(`الرصيد الحالي (${item.qty}) لا يكفي`);
    const requestId = int(b.request_id) || null;
    if (requestId && !db.prepare('SELECT 1 FROM requests WHERE id = ? AND deleted_at IS NULL').get(requestId)) throw bad('رقم الطلب غير صحيح');
    if (requestId && type === 'issue') throw bad('صرف القطع لطلب صيانة يتم من صفحة الطلب نفسه');
    const mid = Number(db.prepare(`INSERT INTO stock_movements (item_id, type, qty, unit_price, request_id, status, supplier, reference,
        notes, balance_after, created_by, created_at, decided_by, decided_at)
        VALUES (?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(item.id, type, qty, price, null, str(b.supplier, { max: 160, label: 'المورد' }),
        str(b.reference, { max: 80, label: 'المرجع' }), str(b.notes, { max: 500, label: 'الملاحظات' }),
        balance, req.user.id, t, req.user.id, t).lastInsertRowid);
    const upd = { qty: balance };
    if (type === 'purchase') {
      // New purchases update the reference price, supplier and purchase date of the item.
      upd.unit_price = price;
      if (b.supplier) upd.supplier = String(b.supplier).slice(0, 160);
      upd.purchase_date = dateOnly(b.purchase_date) || t.slice(0, 10);
    }
    const keys = Object.keys(upd);
    db.prepare(`UPDATE inventory_items SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => upd[k]), t, item.id);
    audit(req, `stock.${type}`, 'inventory_item', item.id, { item: item.name, qty, unit_price: price, balance_after: balance, movement_id: mid });
    return { id: mid, balance };
  });
  res.status(201).json(out);
}));

/* Pending issues/returns waiting for approval. */
r.get('/pending', requirePerm('inventory.approve_issue'), h((_req, res) => {
  res.json(db.prepare(`SELECT m.*, it.name AS item_name, it.sku, it.unit, it.qty AS available, rq.number AS request_number,
      u.full_name AS created_by_name FROM stock_movements m JOIN inventory_items it ON it.id = m.item_id
      LEFT JOIN requests rq ON rq.id = m.request_id LEFT JOIN users u ON u.id = m.created_by
      WHERE m.status = 'pending' ORDER BY m.id`).all());
}));

r.post('/movements/:id/decision', requirePerm('inventory.approve_issue'), h((req, res) => {
  const decision = oneOf(req.body?.decision, ['approve', 'reject'], 'القرار');
  tx(() => decideMovement(req, int(req.params.id), decision));
  res.json({ ok: true });
}));

export default r;
