import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db, now } from '../db.js';
import { can } from '../auth.js';
import { h, audit, forbidden, int, TYPES, PRIORITIES, STATUSES, bad } from '../util.js';
import { TOTAL_COST_SQL, PARTS_COST_SQL, visibilityClause } from '../services.js';
import { getSettings } from '../seed.js';

const r = Router();

/* ---------- filters shared by every report ---------- */
export function reportFilter(q, alias = 'r') {
  const where = [`${alias}.deleted_at IS NULL`];
  const p = [];
  if (int(q.entity_id)) { where.push(`${alias}.entity_id = ?`); p.push(int(q.entity_id)); }
  if (int(q.engineer_id)) { where.push(`${alias}.engineer_id = ?`); p.push(int(q.engineer_id)); }
  if (q.type && TYPES[q.type]) { where.push(`${alias}.type = ?`); p.push(q.type); }
  if (q.status === 'open') where.push(`${alias}.status != 'closed'`);
  else if (q.status && STATUSES[q.status]) { where.push(`${alias}.status = ?`); p.push(q.status); }
  if (q.from) { where.push(`${alias}.created_at >= ?`); p.push(`${q.from}T00:00:00`); }
  if (q.to) { where.push(`${alias}.created_at <= ?`); p.push(`${q.to}T23:59:59.999Z`); }
  return { sql: where.join(' AND '), params: p };
}

const LATE_SQL = `((r.status != 'closed' AND r.due_at < :now) OR (r.status = 'closed' AND r.closed_at > r.due_at))`;
const round = (v) => Math.round((v || 0) * 100) / 100;

function requireReports(req, kind) {
  if (can(req.user, 'reports.view')) return;
  if (kind === 'inventory' && can(req.user, 'reports.inventory')) return;
  throw forbidden('ليست لديك صلاحية الاطلاع على التقارير');
}

/* ---------- report builders ---------- */
const builders = {
  branches(q) {
    const f = reportFilter(q);
    const t = now();
    const rows = db.prepare(`SELECT e.id, e.name,
        COUNT(r.id) AS total,
        SUM(r.status = 'closed') AS closed,
        SUM(r.status != 'closed') AS open,
        SUM(r.status != 'closed' AND r.due_at < ?) AS overdue,
        SUM(${LATE_SQL.replaceAll(':now', '?')}) AS late,
        COALESCE(SUM(${TOTAL_COST_SQL}), 0) AS total_cost
      FROM entities e LEFT JOIN requests r ON r.entity_id = e.id AND ${f.sql}
      GROUP BY e.id ORDER BY e.sort`).all(t, t, ...f.params);
    const faults = db.prepare(`SELECT r.entity_id, COALESCE(fc.name, 'غير مصنف') AS name, COUNT(*) AS c FROM requests r
      LEFT JOIN fault_categories fc ON fc.id = r.fault_category_id WHERE ${f.sql} GROUP BY r.entity_id, name ORDER BY c DESC`).all(...f.params);
    for (const row of rows) {
      row.total_cost = round(row.total_cost);
      row.top_faults = faults.filter((x) => x.entity_id === row.id).slice(0, 3).map((x) => `${x.name} (${x.c})`).join('، ');
      for (const k of ['closed', 'open', 'overdue', 'late']) row[k] = row[k] || 0;
    }
    const topFaults = db.prepare(`SELECT COALESCE(fc.name, 'غير مصنف') AS name, COUNT(*) AS count FROM requests r
      LEFT JOIN fault_categories fc ON fc.id = r.fault_category_id WHERE ${f.sql} GROUP BY name ORDER BY count DESC LIMIT 10`).all(...f.params);
    return { rows: rows.filter((x) => x.total > 0 || !int(q.entity_id)), top_faults: topFaults };
  },

  engineers(q) {
    const f = reportFilter(q);
    const t = now();
    const rows = db.prepare(`SELECT u.id, u.full_name AS name, u.specialty,
        COUNT(r.id) AS assigned,
        SUM(r.status = 'closed') AS closed,
        SUM(r.status IN ('pending_review','pending_approval')) AS in_review,
        SUM(r.status != 'closed' AND r.due_at < ?) AS overdue,
        SUM(${LATE_SQL.replaceAll(':now', '?')}) AS late,
        AVG(CASE WHEN r.submitted_at IS NOT NULL AND r.assigned_at IS NOT NULL
                 THEN julianday(r.submitted_at) - julianday(r.assigned_at) END) AS avg_days,
        COALESCE(SUM(${TOTAL_COST_SQL}), 0) AS total_cost
      FROM users u LEFT JOIN requests r ON r.engineer_id = u.id AND ${f.sql}
      WHERE u.role = 'engineer' ${int(q.engineer_id) ? 'AND u.id = ' + int(q.engineer_id) : ''}
      GROUP BY u.id ORDER BY assigned DESC, u.full_name`).all(t, t, ...f.params);
    for (const row of rows) {
      for (const k of ['closed', 'in_review', 'overdue', 'late']) row[k] = row[k] || 0;
      row.avg_days = row.avg_days == null ? null : Math.round(row.avg_days * 10) / 10;
      row.completion_rate = row.assigned ? Math.round((row.closed / row.assigned) * 100) : 0;
      row.total_cost = round(row.total_cost);
    }
    return { rows };
  },

  costs(q) {
    const f = reportFilter(q);
    const tot = db.prepare(`SELECT COUNT(*) AS requests, COALESCE(SUM(${PARTS_COST_SQL}),0) AS parts,
        COALESCE(SUM(c.external_purchases),0) AS external_purchases, COALESCE(SUM(c.workshop),0) AS workshop,
        COALESCE(SUM(c.labor),0) AS labor, COALESCE(SUM(c.other),0) AS other
      FROM requests r LEFT JOIN request_costs c ON c.request_id = r.id WHERE ${f.sql}`).get(...f.params);
    for (const k of Object.keys(tot)) tot[k] = round(tot[k]);
    tot.total = round(tot.parts + tot.external_purchases + tot.workshop + tot.labor + tot.other);
    const byEntity = db.prepare(`SELECT e.name, COUNT(r.id) AS requests, COALESCE(SUM(${TOTAL_COST_SQL}),0) AS total
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE ${f.sql} GROUP BY e.id ORDER BY total DESC`).all(...f.params);
    const byType = db.prepare(`SELECT r.type, COUNT(r.id) AS requests, COALESCE(SUM(${TOTAL_COST_SQL}),0) AS total
      FROM requests r WHERE ${f.sql} GROUP BY r.type`).all(...f.params).map((x) => ({ ...x, name: TYPES[x.type] }));
    const monthly = db.prepare(`SELECT substr(r.created_at, 1, 7) AS month, COUNT(r.id) AS requests,
        COALESCE(SUM(${PARTS_COST_SQL}),0) AS parts, COALESCE(SUM(${TOTAL_COST_SQL}),0) AS total
      FROM requests r WHERE ${f.sql} GROUP BY month ORDER BY month`).all(...f.params);
    [byEntity, byType, monthly].forEach((list) => list.forEach((x) => { x.total = round(x.total); if ('parts' in x) x.parts = round(x.parts); }));
    const invoices = db.prepare(`SELECT COUNT(i.id) AS count, COALESCE(SUM(i.amount),0) AS amount FROM invoices i
      JOIN requests r ON r.id = i.request_id WHERE ${f.sql}`).get(...f.params);
    return { totals: tot, by_entity: byEntity, by_type: byType, monthly, invoices };
  },

  inventory(q) {
    const items = db.prepare(`SELECT id, sku, name, category, unit, qty, min_qty, unit_price, qty * unit_price AS value,
        supplier, location, (qty <= min_qty) AS low FROM inventory_items WHERE active = 1 ORDER BY name`).all();
    const mp = [];
    let mw = "m.status = 'approved'";
    if (q.from) { mw += ' AND m.created_at >= ?'; mp.push(`${q.from}T00:00:00`); }
    if (q.to) { mw += ' AND m.created_at <= ?'; mp.push(`${q.to}T23:59:59.999Z`); }
    const consumed = db.prepare(`SELECT it.id, it.sku, it.name, it.unit,
        SUM(CASE WHEN m.type='issue' THEN m.qty WHEN m.type='return' AND m.request_id IS NOT NULL THEN -m.qty ELSE 0 END) AS consumed,
        SUM(CASE WHEN m.type='issue' THEN m.qty*m.unit_price WHEN m.type='return' AND m.request_id IS NOT NULL THEN -m.qty*m.unit_price ELSE 0 END) AS value
      FROM stock_movements m JOIN inventory_items it ON it.id = m.item_id WHERE ${mw}
      GROUP BY it.id HAVING consumed > 0 ORDER BY consumed DESC LIMIT 15`).all(...mp);
    const movements = db.prepare(`SELECT m.id, m.created_at, m.type, m.qty, m.unit_price, m.balance_after, it.sku, it.name AS item_name,
        rq.number AS request_number, u.full_name AS user_name FROM stock_movements m JOIN inventory_items it ON it.id = m.item_id
        LEFT JOIN requests rq ON rq.id = m.request_id LEFT JOIN users u ON u.id = m.created_by
        WHERE ${mw} ORDER BY m.id DESC LIMIT 500`).all(...mp);
    const totals = {
      items: items.length,
      low: items.filter((i) => i.low).length,
      value: round(items.reduce((s, i) => s + i.value, 0)),
      added: round(movements.filter((m) => ['purchase', 'opening'].includes(m.type)).reduce((s, m) => s + m.qty, 0)),
      issued: round(movements.filter((m) => m.type === 'issue').reduce((s, m) => s + m.qty, 0)),
    };
    for (const c of consumed) c.value = round(c.value);
    for (const i of items) i.value = round(i.value);
    return { totals, items, low: items.filter((i) => i.low), consumed, movements };
  },

  requests(q) {
    const f = reportFilter(q);
    const rows = db.prepare(`SELECT r.number, e.name AS entity, r.requester_name, r.type, r.priority, r.status,
        COALESCE(fc.name,'') AS fault, r.asset, r.description, u.full_name AS engineer, r.created_at, r.due_at, r.closed_at,
        r.approved_by_name, ${TOTAL_COST_SQL} AS total_cost
      FROM requests r JOIN entities e ON e.id = r.entity_id LEFT JOIN users u ON u.id = r.engineer_id
      LEFT JOIN fault_categories fc ON fc.id = r.fault_category_id WHERE ${f.sql} ORDER BY r.created_at DESC LIMIT 5000`).all(...f.params);
    for (const row of rows) row.total_cost = round(row.total_cost);
    return { rows };
  },
};

r.get('/:kind', h((req, res) => {
  const b = builders[req.params.kind];
  if (!b) throw bad('نوع التقرير غير معروف');
  requireReports(req, req.params.kind);
  res.json(b(req.query));
}));

/* ---------- Excel export ---------- */
const TYPE_MOVE = { opening: 'رصيد افتتاحي', purchase: 'شراء', issue: 'صرف', return: 'إرجاع', adjust: 'تسوية جرد' };
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', hour12: false }).replace(',', '') : '');

function addSheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.h, key: c.k, width: c.w || 16, style: c.money ? { numFmt: '#,##0.00' } : {} }));
  ws.addRows(rows);
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4A2420' } };
  head.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  head.height = 22;
  ws.eachRow((row, i) => { if (i > 1) row.alignment = { vertical: 'top', wrapText: true }; });
  return ws;
}

r.get('/:kind/export.xlsx', h(async (req, res) => {
  const kind = req.params.kind;
  const b = builders[kind];
  if (!b) throw bad('نوع التقرير غير معروف');
  requireReports(req, kind);
  const data = b(req.query);
  const cur = getSettings().currency;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'نظام إدارة الصيانة';
  wb.created = new Date();

  if (kind === 'branches') {
    addSheet(wb, 'تقرير الفروع', [
      { h: 'الفرع / الجهة', k: 'name', w: 24 }, { h: 'عدد الطلبات', k: 'total' }, { h: 'المنجزة', k: 'closed' },
      { h: 'المفتوحة', k: 'open' }, { h: 'المتأخرة حاليًا', k: 'overdue' }, { h: 'المتأخرة (إجمالي)', k: 'late' },
      { h: `إجمالي التكاليف (${cur})`, k: 'total_cost', money: true, w: 20 }, { h: 'الأعطال الأكثر تكرارًا', k: 'top_faults', w: 40 },
    ], data.rows);
    addSheet(wb, 'الأعطال الأكثر تكرارًا', [{ h: 'تصنيف العطل', k: 'name', w: 28 }, { h: 'عدد الطلبات', k: 'count' }], data.top_faults);
  } else if (kind === 'engineers') {
    addSheet(wb, 'تقرير المهندسين', [
      { h: 'المهندس', k: 'name', w: 24 }, { h: 'التخصص', k: 'specialty', w: 18 }, { h: 'المهام المسندة', k: 'assigned' },
      { h: 'المنجزة', k: 'closed' }, { h: 'بانتظار المراجعة/الاعتماد', k: 'in_review', w: 20 }, { h: 'المتأخرة حاليًا', k: 'overdue' },
      { h: 'المتأخرة (إجمالي)', k: 'late' }, { h: 'متوسط مدة التنفيذ (يوم)', k: 'avg_days', w: 20 }, { h: 'نسبة الإنجاز %', k: 'completion_rate' },
      { h: `إجمالي التكاليف (${cur})`, k: 'total_cost', money: true, w: 20 },
    ], data.rows);
  } else if (kind === 'costs') {
    const t = data.totals;
    addSheet(wb, 'ملخص التكاليف', [{ h: 'البند', k: 'k', w: 32 }, { h: `القيمة (${cur})`, k: 'v', money: true, w: 18 }], [
      { k: 'تكلفة قطع الغيار', v: t.parts }, { k: 'المشتريات الخارجية', v: t.external_purchases },
      { k: 'الورش والإصلاحات الخارجية', v: t.workshop }, { k: 'العمالة', v: t.labor }, { k: 'مصروفات أخرى', v: t.other },
      { k: 'إجمالي مصروفات الصيانة', v: t.total }, { k: 'إجمالي الفواتير المرفقة', v: data.invoices.amount },
    ]);
    addSheet(wb, 'حسب الفرع', [{ h: 'الفرع', k: 'name', w: 24 }, { h: 'عدد الطلبات', k: 'requests' }, { h: `الإجمالي (${cur})`, k: 'total', money: true, w: 18 }], data.by_entity);
    addSheet(wb, 'حسب نوع الصيانة', [{ h: 'النوع', k: 'name', w: 24 }, { h: 'عدد الطلبات', k: 'requests' }, { h: `الإجمالي (${cur})`, k: 'total', money: true, w: 18 }], data.by_type);
    addSheet(wb, 'مقارنة شهرية', [{ h: 'الشهر', k: 'month' }, { h: 'عدد الطلبات', k: 'requests' }, { h: `قطع الغيار (${cur})`, k: 'parts', money: true, w: 18 }, { h: `الإجمالي (${cur})`, k: 'total', money: true, w: 18 }], data.monthly);
  } else if (kind === 'inventory') {
    addSheet(wb, 'الأصناف', [
      { h: 'رقم الصنف', k: 'sku' }, { h: 'اسم القطعة', k: 'name', w: 28 }, { h: 'التصنيف', k: 'category' }, { h: 'الوحدة', k: 'unit', w: 10 },
      { h: 'الكمية', k: 'qty', w: 10 }, { h: 'الحد الأدنى', k: 'min_qty', w: 10 }, { h: `سعر الوحدة (${cur})`, k: 'unit_price', money: true },
      { h: `القيمة (${cur})`, k: 'value', money: true }, { h: 'المورد', k: 'supplier', w: 20 }, { h: 'موقع التخزين', k: 'location', w: 18 },
    ], data.items);
    addSheet(wb, 'منخفضة الكمية', [{ h: 'رقم الصنف', k: 'sku' }, { h: 'اسم القطعة', k: 'name', w: 28 }, { h: 'الكمية', k: 'qty' }, { h: 'الحد الأدنى', k: 'min_qty' }], data.low);
    addSheet(wb, 'الأكثر استهلاكًا', [{ h: 'رقم الصنف', k: 'sku' }, { h: 'اسم القطعة', k: 'name', w: 28 }, { h: 'الكمية المستهلكة', k: 'consumed', w: 18 }, { h: `القيمة (${cur})`, k: 'value', money: true }], data.consumed);
    addSheet(wb, 'حركة الصرف والإضافة', [
      { h: 'التاريخ', k: 'date', w: 20 }, { h: 'الحركة', k: 'type_label' }, { h: 'رقم الصنف', k: 'sku' }, { h: 'الصنف', k: 'item_name', w: 26 },
      { h: 'الكمية', k: 'qty' }, { h: 'الرصيد بعد الحركة', k: 'balance_after', w: 18 }, { h: 'رقم الطلب', k: 'request_number', w: 18 }, { h: 'المستخدم', k: 'user_name', w: 20 },
    ], data.movements.map((m) => ({ ...m, date: fmtDate(m.created_at), type_label: TYPE_MOVE[m.type] })));
  } else if (kind === 'requests') {
    addSheet(wb, 'طلبات الصيانة', [
      { h: 'رقم الطلب', k: 'number', w: 18 }, { h: 'الفرع / الجهة', k: 'entity', w: 20 }, { h: 'مقدم الطلب', k: 'requester_name', w: 18 },
      { h: 'نوع الصيانة', k: 'type_label', w: 16 }, { h: 'الأولوية', k: 'priority_label', w: 10 }, { h: 'الحالة', k: 'status_label', w: 24 },
      { h: 'تصنيف العطل', k: 'fault', w: 16 }, { h: 'المعدة / الموقع', k: 'asset', w: 18 }, { h: 'الوصف', k: 'description', w: 40 },
      { h: 'المهندس', k: 'engineer', w: 18 }, { h: 'تاريخ الطلب', k: 'created', w: 18 }, { h: 'تاريخ الإغلاق', k: 'closed', w: 18 },
      { h: 'المعتمد', k: 'approved_by_name', w: 18 }, { h: `التكلفة (${cur})`, k: 'total_cost', money: true },
    ], data.rows.map((x) => ({
      ...x, type_label: TYPES[x.type], priority_label: PRIORITIES[x.priority], status_label: STATUSES[x.status],
      created: fmtDate(x.created_at), closed: fmtDate(x.closed_at),
    })));
  }
  audit(req, 'report.export', 'report', null, { kind, format: 'xlsx', filters: req.query });
  const names = { branches: 'تقرير-الفروع', engineers: 'تقرير-المهندسين', costs: 'تقرير-التكاليف', inventory: 'تقرير-المخزون', requests: 'طلبات-الصيانة' };
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${names[kind]}-${now().slice(0, 10)}.xlsx`)}`);
  await wb.xlsx.write(res);
  res.end();
}));

/* Logged when someone prints / saves a report as PDF from the browser. */
r.post('/:kind/printed', h((req, res) => {
  requireReports(req, req.params.kind);
  audit(req, 'report.export', 'report', null, { kind: req.params.kind, format: 'pdf/print', filters: req.body?.filters || {} });
  res.json({ ok: true });
}));

export default r;

/* ---------- dashboard (mounted at /api/dashboard) ---------- */
export const dashboard = Router();
dashboard.get('/', h((req, res) => {
  const v = visibilityClause(req.user);
  const t = now();
  const base = `FROM requests r WHERE ${v.sql}`;
  const one = (extra, ...p) => db.prepare(`SELECT COUNT(*) c ${base} ${extra ? 'AND ' + extra : ''}`).get(...v.params, ...p).c;
  const counts = {
    total: one(''),
    new: one("r.status = 'new'"),
    under_review: one("r.status = 'under_review'"),
    in_progress: one("r.status IN ('assigned','in_progress','returned')"),
    waiting_approval: one("r.status IN ('pending_review','pending_approval')"),
    pending_review: one("r.status = 'pending_review'"),
    pending_approval: one("r.status = 'pending_approval'"),
    open: one("r.status != 'closed'"),
    closed: one("r.status = 'closed'"),
    overdue: one("r.status != 'closed' AND r.due_at < ?", t),
    urgent: one("r.status != 'closed' AND r.priority = 'urgent'"),
    returned: one("r.status = 'returned'"),
  };
  const out = { counts };

  out.by_entity = db.prepare(`SELECT e.id, e.name, COUNT(r.id) AS total, SUM(r.status != 'closed') AS open
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE ${v.sql} GROUP BY e.id ORDER BY total DESC`).all(...v.params);
  out.by_type = db.prepare(`SELECT r.type, COUNT(*) AS total ${base} GROUP BY r.type`).all(...v.params)
    .map((x) => ({ ...x, name: TYPES[x.type] }));

  if (can(req.user, 'requests.view_all') || can(req.user, 'requests.assign')) {
    out.engineers = db.prepare(`SELECT u.id, u.full_name AS name,
        SUM(r.status != 'closed') AS open, SUM(r.status = 'closed') AS closed, COUNT(r.id) AS total,
        SUM(r.status != 'closed' AND r.due_at < ?) AS overdue
      FROM users u LEFT JOIN requests r ON r.engineer_id = u.id AND r.deleted_at IS NULL
      WHERE u.role = 'engineer' AND u.active = 1 GROUP BY u.id ORDER BY open DESC, u.full_name`).all(t)
      .map((x) => ({ ...x, open: x.open || 0, closed: x.closed || 0, overdue: x.overdue || 0,
        completion_rate: x.total ? Math.round(((x.closed || 0) / x.total) * 100) : 0 }));
  }

  if (can(req.user, 'reports.view')) {
    const c = builders.costs({});
    out.costs = { totals: c.totals, by_entity: c.by_entity, monthly: c.monthly.slice(-12) };
    out.top_faults = builders.branches({}).top_faults.slice(0, 6);
  }
  if (can(req.user, 'inventory.view')) {
    out.inventory = db.prepare(`SELECT COUNT(*) AS items, SUM(qty <= min_qty) AS low, COALESCE(SUM(qty * unit_price),0) AS value
      FROM inventory_items WHERE active = 1`).get();
    out.inventory.value = round(out.inventory.value);
    out.inventory.low = out.inventory.low || 0;
    out.inventory.low_items = db.prepare(`SELECT id, sku, name, qty, min_qty, unit FROM inventory_items
      WHERE active = 1 AND qty <= min_qty ORDER BY (qty - min_qty) LIMIT 6`).all();
    if (can(req.user, 'inventory.approve_issue')) {
      out.inventory.pending = db.prepare("SELECT COUNT(*) c FROM stock_movements WHERE status = 'pending'").get().c;
    }
  }
  if (can(req.user, 'pm.view') || can(req.user, 'pm.manage')) {
    const days = Number(getSettings().pm_alert_days || 7);
    const limit = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
    const engFilter = req.user.role === 'engineer' ? 'AND p.engineer_id = ?' : '';
    const ep = req.user.role === 'engineer' ? [req.user.id] : [];
    out.pm_due = db.prepare(`SELECT p.id, p.asset_name, p.task, p.next_date, p.type, u.full_name AS engineer_name
      FROM pm_schedules p LEFT JOIN users u ON u.id = p.engineer_id
      WHERE p.active = 1 AND p.next_date <= ? ${engFilter} ORDER BY p.next_date LIMIT 8`).all(limit, ...ep);
  }
  // Items that need this user's action now.
  const mine = [];
  if (req.user.role === 'engineer') {
    mine.push(...db.prepare(`SELECT r.id, r.number, r.status, r.priority, r.due_at, r.description, e.name AS entity_name
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE r.deleted_at IS NULL AND r.engineer_id = ?
      AND r.status IN ('assigned','in_progress','returned') ORDER BY r.due_at LIMIT 8`).all(req.user.id));
  } else if (can(req.user, 'requests.approve')) {
    mine.push(...db.prepare(`SELECT r.id, r.number, r.status, r.priority, r.due_at, r.description, e.name AS entity_name
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE r.deleted_at IS NULL AND r.status IN ('pending_approval','new')
      ORDER BY r.status = 'pending_approval' DESC, r.created_at LIMIT 8`).all());
  } else if (can(req.user, 'requests.assign')) {
    mine.push(...db.prepare(`SELECT r.id, r.number, r.status, r.priority, r.due_at, r.description, e.name AS entity_name
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE r.deleted_at IS NULL AND r.status IN ('new','under_review','pending_review')
      ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, r.created_at LIMIT 8`).all());
  } else {
    mine.push(...db.prepare(`SELECT r.id, r.number, r.status, r.priority, r.due_at, r.description, e.name AS entity_name
      FROM requests r JOIN entities e ON e.id = r.entity_id WHERE ${v.sql} ORDER BY r.updated_at DESC LIMIT 8`).all(...v.params));
  }
  out.my_queue = mine.map((x) => ({ ...x, overdue: x.status !== 'closed' && x.due_at && x.due_at < t }));
  res.json(out);
}));
