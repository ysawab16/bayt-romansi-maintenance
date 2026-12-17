/* End-to-end API test: runs the real server against a temporary data folder. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnt-test-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'Admin12345';
process.env.BACKUP_EVERY_HOURS = '9999';

let server;
let base;

before(async () => {
  const { createApp } = await import('../server/app.js');
  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

/* tiny client with its own cookie */
function client() {
  let cookie = '';
  const call = async (method, url, body, { raw = false, form = null, headers = {} } = {}) => {
    const h = { 'X-Requested-With': 'fetch', ...headers };
    if (cookie) h.Cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers: h, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    if (raw) return res;
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  return {
    get: (u, o) => call('GET', u, undefined, o),
    post: (u, b, o) => call('POST', u, b, o),
    put: (u, b, o) => call('PUT', u, b, o),
    del: (u, b, o) => call('DELETE', u, b, o),
    async login(username, password, newPassword) {
      const r = await call('POST', '/api/auth/login', { username, password });
      assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
      if (r.body.must_change_password && newPassword) {
        const c = await call('POST', '/api/auth/change-password', { current_password: password, new_password: newPassword });
        assert.equal(c.status, 200, JSON.stringify(c.body));
      }
      return this;
    },
  };
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
function fileForm(fields, files) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  for (const [field, buf, name, type] of files) fd.append(field, new Blob([buf], { type }), name);
  return fd;
}

const S = {};

test('admin must change temporary password before using the system', async () => {
  const admin = client();
  const r = await admin.post('/api/auth/login', { username: 'admin', password: 'Admin12345' });
  assert.equal(r.body.must_change_password, true);
  assert.equal((await admin.get('/api/dashboard')).status, 403);
  assert.equal((await admin.post('/api/auth/change-password', { current_password: 'Admin12345', new_password: 'short' })).status, 400);
  assert.equal((await admin.post('/api/auth/change-password', { current_password: 'Admin12345', new_password: 'Admin-New-2026' })).status, 200);
  assert.equal((await admin.get('/api/dashboard')).status, 200);
  S.admin = admin;
  const bad = await client().post('/api/auth/login', { username: 'admin', password: 'wrong' });
  assert.equal(bad.status, 400);
});

test('13 requesting entities and 3 maintenance types are seeded', async () => {
  const m = await S.admin.get('/api/meta');
  assert.equal(m.body.entities.length, 13);
  assert.equal(m.body.entities.filter((e) => e.kind === 'branch').length, 10);
  assert.deepEqual(Object.keys(m.body.labels.types), ['building', 'equipment', 'vehicle']);
  assert.equal(Object.keys(m.body.labels.statuses).length, 8);
  S.entities = Object.fromEntries(m.body.entities.map((e) => [e.name, e.id]));
});

test('CSRF: state-changing calls without the app header are refused', async () => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('system admin creates users for every role', async () => {
  const mk = async (u) => {
    const r = await S.admin.post('/api/users', { password: 'Temp-12345', ...u });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id;
  };
  S.ids = {
    mgr: await mk({ username: 'mgr', full_name: 'مدير الصيانة', role: 'maint_manager' }),
    eng1: await mk({ username: 'eng1', full_name: 'م. خالد', role: 'engineer', specialty: 'كهرباء' }),
    eng2: await mk({ username: 'eng2', full_name: 'م. سعد', role: 'engineer', specialty: 'ميكانيكا' }),
    tabuk: await mk({ username: 'tabuk', full_name: 'مسؤول تبوك', role: 'branch_officer', entity_id: S.entities['فرع تبوك'] }),
    jazan: await mk({ username: 'jazan', full_name: 'مسؤول جيزان', role: 'branch_officer', entity_id: S.entities['فرع جيزان'] }),
    hq: await mk({ username: 'hqoff', full_name: 'مسؤول الإدارة', role: 'hq_officer' }),
    inv: await mk({ username: 'inv', full_name: 'أمين المستودع', role: 'inventory_officer' }),
  };
  const dup = await S.admin.post('/api/users', { username: 'mgr', full_name: 'x', role: 'engineer', password: 'Temp-12345' });
  assert.equal(dup.status, 400);
  const noBranch = await S.admin.post('/api/users', { username: 'b2', full_name: 'x', role: 'branch_officer', password: 'Temp-12345' });
  assert.equal(noBranch.status, 400);
  for (const k of ['mgr', 'eng1', 'eng2', 'tabuk', 'jazan', 'hq', 'inv']) S[k] = await client().login(k === 'hq' ? 'hqoff' : k, 'Temp-12345', 'Changed-12345');
  assert.equal((await S.mgr.get('/api/users')).status, 403);
});

test('branch officer raises a request for their own branch only, with photos', async () => {
  const form = fileForm({
    entity_id: S.entities['فرع جيزان'], // ignored: officers can only file for their own branch
    type: 'building', priority: 'urgent', description: 'تسرب مياه في سقف المستودع', requester_name: 'أحمد', notes: 'يحتاج تدخل سريع',
  }, [['photos', PNG, 'صورة العطل.png', 'image/png']]);
  const r = await S.tabuk.post('/api/requests', undefined, { form });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.number, /^MR-\d{4}-00001$/);
  S.req1 = r.body.id;
  const d = await S.tabuk.get(`/api/requests/${S.req1}`);
  assert.equal(d.body.entity.name, 'فرع تبوك');
  assert.equal(d.body.status, 'new');
  assert.equal(d.body.priority, 'urgent');
  assert.equal(d.body.attachments.length, 1);
  assert.equal(d.body.attachments[0].original_name, 'صورة العطل.png');
  assert.ok(d.body.due_at);
  S.faultPhoto = d.body.attachments[0].id;

  const bad = await S.tabuk.post('/api/requests', { type: 'building', priority: 'normal', description: '' });
  assert.equal(bad.status, 400);
  const badFile = await S.tabuk.post('/api/requests', undefined, {
    form: fileForm({ type: 'building', priority: 'normal', description: 'x' }, [['photos', Buffer.from('hi'), 'a.exe', 'application/x-msdownload']]),
  });
  assert.equal(badFile.status, 400);

  const r2 = await S.hq.post('/api/requests', { type: 'vehicle', priority: 'normal', description: 'تغيير زيت السيارة', asset: 'هايلكس 1234' });
  assert.equal(r2.status, 201);
  S.req2 = r2.body.id;
  const r3 = await S.mgr.post('/api/requests', { entity_id: S.entities['فرع جيزان'], type: 'equipment', priority: 'medium', description: 'عطل في الفرن' });
  assert.equal(r3.status, 201);
  S.req3 = r3.body.id;
  assert.equal((await S.eng1.post('/api/requests', { type: 'building', priority: 'normal', description: 'x' })).status, 403);
});

test('visibility: each role sees only what it should', async () => {
  assert.equal((await S.jazan.get(`/api/requests/${S.req1}`)).status, 403);
  assert.equal((await S.eng1.get(`/api/requests/${S.req1}`)).status, 403);
  assert.equal((await S.jazan.get('/api/requests')).body.total, 1);
  assert.equal((await S.tabuk.get('/api/requests')).body.total, 1);
  assert.equal((await S.mgr.get('/api/requests')).body.total, 3);
  assert.equal((await S.jazan.get(`/api/files/${S.faultPhoto}`)).status, 403);
  const f = await S.tabuk.get(`/api/files/${S.faultPhoto}`, { raw: true });
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'image/png');
});

test('full workflow: review → assign → reassign → execute → return → re-submit → forward → final approval', async () => {
  const act = (c, action, extra = {}) => c.post(`/api/requests/${S.req1}/action`, { action, ...extra });
  assert.equal((await act(S.tabuk, 'start_review')).status, 403);
  assert.equal((await act(S.mgr, 'start_review')).body.status, 'under_review');
  assert.equal((await act(S.mgr, 'assign', { engineer_id: S.ids.eng1 })).body.status, 'assigned');
  assert.equal((await S.eng1.get(`/api/requests/${S.req1}`)).status, 200);
  // reassign
  assert.equal((await act(S.mgr, 'assign', { engineer_id: S.ids.eng2, due_date: '2099-01-01' })).status, 200);
  assert.equal((await S.eng1.get(`/api/requests/${S.req1}`)).status, 403);
  assert.equal((await act(S.eng2, 'start_work')).body.status, 'in_progress');
  // cannot submit without report & after photo
  let r = await act(S.eng2, 'submit', { work_report: '' });
  assert.equal(r.status, 400);
  r = await act(S.eng2, 'submit', { work_report: 'تم إصلاح التسرب' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /صورة/);
  const up = await S.eng2.post(`/api/requests/${S.req1}/attachments`, undefined, {
    form: fileForm({ kind: 'after' }, [['files', PNG, 'بعد.png', 'image/png']]),
  });
  assert.equal(up.status, 201);
  // a branch officer cannot add "after" photos
  const up2 = await S.tabuk.post(`/api/requests/${S.req1}/attachments`, undefined, { form: fileForm({ kind: 'after' }, [['files', PNG, 'x.png', 'image/png']]) });
  assert.equal(up2.status, 403);
  assert.equal((await act(S.eng2, 'submit', { work_report: 'تم إصلاح التسرب وعزل السقف' })).body.status, 'pending_review');
  // manager returns with a reason
  assert.equal((await act(S.mgr, 'return')).status, 400);
  assert.equal((await act(S.mgr, 'return', { note: 'أرفق صورة أوضح' })).body.status, 'returned');
  assert.equal((await act(S.eng2, 'start_work')).body.status, 'in_progress');
  assert.equal((await act(S.eng2, 'submit', { work_report: 'تم الإصلاح + صورة أوضح' })).body.status, 'pending_review');
  // manager cannot approve; forwards to the system admin
  assert.equal((await act(S.mgr, 'approve')).status, 403);
  assert.equal((await act(S.mgr, 'forward', { note: 'العمل سليم' })).body.status, 'pending_approval');
  // the request is NOT closed until the system admin approves
  const pending = await S.tabuk.get(`/api/requests/${S.req1}`);
  assert.equal(pending.body.status, 'pending_approval');
  assert.equal(pending.body.closed_at, null);
  S.req1Pending = true;
});

test('inventory: purchase, issue to a request (approval deducts), insufficient stock, return', async () => {
  const add = await S.inv.post('/api/inventory/items', { sku: 'P-100', name: 'محبس مياه 1 إنش', category: 'سباكة', qty: 10, min_qty: 4, unit_price: 25, supplier: 'مؤسسة الريان', location: 'رف A1' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  S.item = add.body.id;
  assert.equal((await S.eng1.post('/api/inventory/items', { sku: 'X', name: 'x' })).status, 403);
  assert.equal((await S.inv.post('/api/inventory/items', { sku: 'p-100', name: 'dup' })).status, 400);

  const buy = await S.inv.post(`/api/inventory/items/${S.item}/movements`, { type: 'purchase', qty: 5, unit_price: 25, supplier: 'مؤسسة الريان' });
  assert.equal(buy.body.balance, 15);

  // engineer records usage on request 1 (in pending_approval: no longer editable by engineer) → use request 3
  await S.mgr.post(`/api/requests/${S.req3}/action`, { action: 'assign', engineer_id: S.ids.eng1 });
  await S.eng1.post(`/api/requests/${S.req3}/action`, { action: 'start_work' });
  const use = await S.eng1.post(`/api/requests/${S.req3}/parts`, { item_id: S.item, qty: 3 });
  assert.equal(use.status, 201, JSON.stringify(use.body));
  assert.equal(use.body.status, 'pending');
  let item = await S.inv.get(`/api/inventory/items/${S.item}`);
  assert.equal(item.body.item.qty, 15, 'not deducted before approval');
  assert.equal((await S.eng1.post(`/api/inventory/movements/${use.body.id}/decision`, { decision: 'approve' })).status, 403);
  assert.equal((await S.inv.post(`/api/inventory/movements/${use.body.id}/decision`, { decision: 'approve' })).status, 200);
  item = await S.inv.get(`/api/inventory/items/${S.item}`);
  assert.equal(item.body.item.qty, 12, 'deducted on approval');

  const big = await S.eng1.post(`/api/requests/${S.req3}/parts`, { item_id: S.item, qty: 50 });
  const dec = await S.inv.post(`/api/inventory/movements/${big.body.id}/decision`, { decision: 'approve' });
  assert.equal(dec.status, 400);
  assert.match(dec.body.error, /لا تكفي/);
  assert.equal((await S.inv.post(`/api/inventory/movements/${big.body.id}/decision`, { decision: 'reject' })).status, 200);

  // return 1 unused piece (manager approves immediately)
  const ret = await S.mgr.post(`/api/requests/${S.req3}/parts`, { item_id: S.item, qty: 1, type: 'return' });
  assert.equal(ret.body.status, 'approved');
  assert.equal((await S.mgr.post(`/api/requests/${S.req3}/parts`, { item_id: S.item, qty: 9, type: 'return' })).status, 400);
  item = await S.inv.get(`/api/inventory/items/${S.item}`);
  assert.equal(item.body.item.qty, 13);
  assert.ok(item.body.moves.length >= 5, 'movement history kept');
});

test('costs are computed automatically (parts + other items)', async () => {
  const r = await S.mgr.put(`/api/requests/${S.req3}/costs`, { external_purchases: 100, workshop: 50.5, labor: 30, other: 19.5 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.parts, 50); // (3 issued - 1 returned) × 25
  assert.equal(r.body.total, 250);
  assert.equal((await S.eng1.put(`/api/requests/${S.req3}/costs`, { labor: 1 })).status, 403);
  const ap = await S.mgr.post(`/api/requests/${S.req3}/costs/approve`);
  assert.ok(ap.body.approved_at);
});

test('invoices: attach, list per request, and lock after final approval', async () => {
  const inv = await S.eng2.post(`/api/requests/${S.req1}/invoices`, undefined, {
    form: fileForm({ number: 'INV-77', supplier: 'مؤسسة الريان', amount: 345.5, invoice_date: '2026-12-01', kind: 'purchase' },
      [['file', PDF, 'فاتورة.pdf', 'application/pdf']]),
  });
  // pending_approval: engineer is no longer the actor, so it is refused
  assert.equal(inv.status, 403);
  const inv2 = await S.mgr.post(`/api/requests/${S.req1}/invoices`, undefined, {
    form: fileForm({ number: 'INV-77', supplier: 'مؤسسة الريان', amount: 345.5, invoice_date: '2026-12-01', kind: 'purchase' },
      [['file', PDF, 'فاتورة.pdf', 'application/pdf']]),
  });
  assert.equal(inv2.status, 201, JSON.stringify(inv2.body));
  S.invoice = inv2.body.id;
  const d = await S.mgr.get(`/api/requests/${S.req1}`);
  assert.equal(d.body.invoices.length, 1);
  assert.equal(d.body.invoices[0].amount, 345.5);
  assert.ok(d.body.invoices[0].attachment_id);

  // final approval by the system admin
  const ok = await S.admin.post(`/api/requests/${S.req1}/action`, { action: 'approve', note: 'معتمد' });
  assert.equal(ok.body.status, 'closed');
  const closed = await S.tabuk.get(`/api/requests/${S.req1}`);
  assert.equal(closed.body.approved_by_name, 'مدير النظام');
  assert.ok(closed.body.approved_at);
  assert.ok(closed.body.closed_at);
  assert.equal(closed.body.history.at(-1).to_status, 'closed');

  // locked for the maintenance manager
  const e1 = await S.mgr.put(`/api/invoices/${S.invoice}`, { number: 'INV-77', amount: 1, invoice_date: '2026-12-01' });
  assert.equal(e1.status, 403);
  assert.equal((await S.mgr.put(`/api/requests/${S.req1}/costs`, { labor: 5 })).status, 403);
  // allowed with the special permission (system admin) and logged
  const e2 = await S.admin.put(`/api/invoices/${S.invoice}`, { number: 'INV-77', amount: 350, invoice_date: '2026-12-01', supplier: 'مؤسسة الريان' });
  assert.equal(e2.status, 200);
  const log = await S.admin.get('/api/audit?action=invoice.edit_locked');
  assert.equal(log.body.total, 1);
  assert.equal(log.body.rows[0].user_name, 'مدير النظام');
});

test('search filters work', async () => {
  const byNum = await S.mgr.get('/api/requests?q=MR-');
  assert.equal(byNum.body.total, 3);
  assert.equal((await S.mgr.get(`/api/requests?entity_id=${S.entities['فرع تبوك']}`)).body.total, 1);
  assert.equal((await S.mgr.get(`/api/requests?engineer_id=${S.ids.eng1}`)).body.total, 1);
  assert.equal((await S.mgr.get('/api/requests?type=vehicle')).body.total, 1);
  assert.equal((await S.mgr.get('/api/requests?status=closed')).body.total, 1);
  assert.equal((await S.mgr.get(`/api/requests?q=${encodeURIComponent('م. خالد')}`)).body.total, 1);
});

test('deleting requires the special permission, keeps an audit record', async () => {
  assert.equal((await S.mgr.del(`/api/requests/${S.req2}`, { reason: 'تجربة' })).status, 403);
  assert.equal((await S.admin.del(`/api/requests/${S.req2}`, {})).status, 400);
  assert.equal((await S.admin.del(`/api/requests/${S.req2}`, { reason: 'طلب مكرر' })).status, 200);
  assert.equal((await S.hq.get(`/api/requests/${S.req2}`)).status, 404);
  const log = await S.admin.get('/api/audit?action=request.delete');
  assert.equal(log.body.total, 1);
});

test('dashboard and reports return correct numbers', async () => {
  const d = await S.admin.get('/api/dashboard');
  assert.equal(d.body.counts.total, 2);
  assert.equal(d.body.counts.closed, 1);
  assert.equal(d.body.counts.in_progress, 1);
  assert.ok(d.body.costs.totals.total >= 250);
  assert.equal(d.body.inventory.items, 1);

  const own = await S.tabuk.get('/api/dashboard');
  assert.equal(own.body.counts.total, 1);
  assert.equal(own.body.costs, undefined);

  const c = await S.mgr.get('/api/reports/costs');
  assert.equal(c.body.totals.parts, 50);
  assert.equal(c.body.totals.total, 250);
  assert.equal(c.body.invoices.amount, 350);
  const b = await S.mgr.get('/api/reports/branches');
  assert.equal(b.body.rows.find((x) => x.name === 'فرع تبوك').closed, 1);
  const e = await S.mgr.get('/api/reports/engineers');
  assert.equal(e.body.rows.find((x) => x.name === 'م. سعد').closed, 1);
  const i = await S.inv.get('/api/reports/inventory');
  assert.equal(i.body.totals.value, 13 * 25);
  assert.equal(i.body.consumed[0].consumed, 2);
  assert.equal((await S.inv.get('/api/reports/costs')).status, 403);
  assert.equal((await S.tabuk.get('/api/reports/branches')).status, 403);

  for (const kind of ['branches', 'engineers', 'costs', 'inventory', 'requests']) {
    const x = await S.mgr.get(`/api/reports/${kind}/export.xlsx?type=building`, { raw: true });
    assert.equal(x.status, 200, kind);
    const buf = Buffer.from(await x.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK', `${kind} is a valid xlsx`);
  }
});

test('preventive maintenance: schedule, alerts, mark done, open request', async () => {
  const r = await S.mgr.post('/api/pm', { asset_name: 'مولد كهربائي - تبوك', type: 'equipment', task: 'تغيير زيت وفلاتر', last_date: '2026-01-31', every_value: 1, every_unit: 'month', engineer_id: S.ids.eng1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  let list = await S.mgr.get('/api/pm');
  const s = list.body.rows[0];
  assert.equal(s.next_date, '2026-02-28', 'month-end clamp');
  assert.equal(s.state, 'overdue');
  const done = await S.eng1.post(`/api/pm/${s.id}/done`, { done_date: '2026-12-10' });
  assert.equal(done.body.next_date, '2027-01-10');
  assert.equal((await S.eng2.post(`/api/pm/${s.id}/done`, {})).status, 403);
  const req = await S.mgr.post(`/api/pm/${s.id}/request`);
  assert.equal(req.status, 201);
  const rd = await S.eng1.get(`/api/requests/${req.body.id}`);
  assert.equal(rd.body.status, 'assigned');
  list = await S.eng1.get('/api/pm');
  assert.equal(list.body.rows.length, 1);
});

test('backups: snapshot and full zip download', async () => {
  assert.equal((await S.mgr.get('/api/backups')).status, 403);
  assert.equal((await S.admin.post('/api/backups')).status, 201);
  assert.equal((await S.admin.get('/api/backups')).body.length, 1);
  const z = await S.admin.get('/api/backups/full.zip', { raw: true });
  assert.equal(z.status, 200);
  const buf = Buffer.from(await z.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
});

test('disabling a user ends their session', async () => {
  assert.equal((await S.admin.put(`/api/users/${S.ids.jazan}`, { active: false })).status, 200);
  assert.equal((await S.jazan.get('/api/requests')).status, 401);
  const l = await client().post('/api/auth/login', { username: 'jazan', password: 'Changed-12345' });
  assert.equal(l.status, 400);
});

test('data persists after restarting the server', async () => {
  server.close();
  const { createApp } = await import('../server/app.js');
  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await S.admin.get(`/api/requests/${S.req1}`);
  assert.equal(r.status, 200, 'session and data survive restart');
  assert.equal(r.body.status, 'closed');
});
