/*
 * بيانات تجريبية للتعرّف على البرنامج: npm run seed-demo
 * تُنشئ مستخدمين تجريبيين وطلبات بحالات مختلفة ومخزونًا وجداول صيانة دورية.
 * تعمل فقط على قاعدة بيانات لا تحتوي على طلبات (لحماية البيانات الحقيقية).
 * كلمة مرور كل الحسابات التجريبية: DEMO_PASSWORD أو Demo@2026
 */
import { createApp } from '../app.js';
import { db } from '../db.js';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { hashPassword } from '../auth.js';
import { config } from '../config.js';

const PW = process.env.DEMO_PASSWORD || 'Demo@2026';
const app = createApp();
if (db.prepare('SELECT COUNT(*) c FROM requests').get().c > 0) {
  console.error('توجد طلبات في قاعدة البيانات بالفعل؛ لن تُضاف بيانات تجريبية.');
  process.exit(1);
}
db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE username = 'admin'").run(hashPassword(PW));
fs.rmSync(path.join(config.dataDir, 'initial-admin-password.txt'), { force: true });

const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const headers = { 'X-Requested-With': 'fetch' };
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${url}: ${data?.error}`);
    return data;
  };
  return {
    post: (u, b) => call('POST', u, b ?? {}), put: (u, b) => call('PUT', u, b ?? {}), get: (u) => call('GET', u),
    async login(u) { await call('POST', '/api/auth/login', { username: u, password: PW }); return this; },
  };
}

const admin = await client().login('admin');
const meta = await admin.get('/api/meta');
const E = Object.fromEntries(meta.entities.map((e) => [e.name, e.id]));
const FC = Object.fromEntries(meta.fault_categories.map((c) => [c.name, c.id]));

const users = [
  { username: 'maint.manager', full_name: 'عبدالله الحربي', role: 'maint_manager', phone: '0550000001' },
  { username: 'eng.khalid', full_name: 'م. خالد العتيبي', role: 'engineer', specialty: 'كهرباء وتكييف', phone: '0550000002' },
  { username: 'eng.saad', full_name: 'م. سعد القحطاني', role: 'engineer', specialty: 'ميكانيكا ومركبات', phone: '0550000003' },
  { username: 'eng.fahad', full_name: 'م. فهد الشهري', role: 'engineer', specialty: 'مباني وسباكة', phone: '0550000004' },
  { username: 'store', full_name: 'ماجد الدوسري', role: 'inventory_officer' },
  { username: 'hq.office', full_name: 'نورة السبيعي', role: 'hq_officer' },
  { username: 'tabuk', full_name: 'مسؤول فرع تبوك', role: 'branch_officer', entity_id: E['فرع تبوك'] },
  { username: 'jazan', full_name: 'مسؤول فرع جيزان', role: 'branch_officer', entity_id: E['فرع جيزان'] },
  { username: 'sulay', full_name: 'مسؤول فرع السلي', role: 'branch_officer', entity_id: E['فرع السلي'] },
  { username: 'aziziyah', full_name: 'مسؤول فرع العزيزية', role: 'branch_officer', entity_id: E['فرع العزيزية'] },
  { username: 'khamis', full_name: 'مسؤول فرع خميس مشيط', role: 'branch_officer', entity_id: E['فرع خميس مشيط'] },
];
const ids = {};
for (const u of users) ids[u.username] = (await admin.post('/api/users', { ...u, password: PW })).id;
db.prepare('UPDATE users SET must_change_password = 0').run();

const C = {};
for (const u of users) C[u.username] = await client().login(u.username);
const mgr = C['maint.manager'];

/* inventory */
const items = [
  ['EL-001', 'قاطع كهربائي 32 أمبير', 'كهرباء', 40, 10, 45, 'مؤسسة النور للكهرباء', 'رف A1'],
  ['EL-014', 'كشاف LED 50 واط', 'كهرباء', 25, 8, 85, 'مؤسسة النور للكهرباء', 'رف A2'],
  ['AC-210', 'فريون R410 (أسطوانة)', 'تكييف', 6, 4, 320, 'شركة البرودة', 'مستودع B'],
  ['AC-118', 'فلتر مكيف سبليت', 'تكييف', 30, 12, 28, 'شركة البرودة', 'رف B2'],
  ['PL-030', 'محبس مياه 1 إنش', 'سباكة', 18, 6, 35, 'مؤسسة الريان', 'رف C1'],
  ['PL-044', 'خلاط مغسلة', 'سباكة', 5, 5, 160, 'مؤسسة الريان', 'رف C3'],
  ['VH-501', 'زيت محرك 5W-30 (4 لتر)', 'مركبات', 22, 8, 120, 'مركز الوقود', 'مستودع D'],
  ['VH-520', 'فحمات فرامل أمامية', 'مركبات', 3, 4, 240, 'قطع غيار الخليج', 'مستودع D'],
  ['KT-301', 'سخان فرن صناعي', 'معدات مطبخ', 4, 2, 650, 'تجهيزات المطاعم الحديثة', 'مستودع E'],
];
const I = {};
for (const [sku, name, category, qty, min, price, supplier, location] of items) {
  I[sku] = (await C.store.post('/api/inventory/items', { sku, name, category, qty, min_qty: min, unit_price: price, supplier, location, purchase_date: '2026-09-01' })).id;
}

/* requests through the real workflow */
async function newReq(who, body) { return (await C[who].post('/api/requests', body)).id; }
async function act(c, id, action, extra = {}) { await c.post(`/api/requests/${id}/action`, { action, ...extra }); }
// a small placeholder image (240x160, light green with a check band) so demo thumbnails are visible
function demoPng(w = 240, h = 160) {
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3; const band = y > h * 0.42 && y < h * 0.58;
    const [r, g, b] = band ? [26, 127, 75] : [221 + (x % 20 < 10 ? 6 : 0), 238, 228];
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const tinyPng = demoPng();
async function afterPhoto(c, id) {
  const fd = new FormData();
  fd.append('kind', 'after');
  fd.append('files', new Blob([tinyPng], { type: 'image/png' }), 'بعد-الصيانة.png');
  await c.post(`/api/requests/${id}/attachments`, fd);
}
async function complete(id, eng, report, { parts = [], costs = null, close = true } = {}) {
  await act(mgr, id, 'assign', { engineer_id: ids[eng] });
  await act(C[eng], id, 'start_work');
  for (const [sku, qty] of parts) await mgr.post(`/api/requests/${id}/parts`, { item_id: I[sku], qty });
  await afterPhoto(C[eng], id);
  await act(C[eng], id, 'submit', { work_report: report });
  if (costs) await mgr.put(`/api/requests/${id}/costs`, costs);
  await act(mgr, id, 'forward', { note: 'تمت مراجعة الأعمال والمرفقات' });
  if (close) await act(admin, id, 'approve', { note: 'معتمد' });
}
const backdate = (id, daysAgo) => {
  const t = new Date(Date.now() - daysAgo * 864e5);
  const due = new Date(t.getTime() + 3 * 864e5).toISOString();
  db.prepare('UPDATE requests SET created_at = ?, due_at = ? WHERE id = ?').run(t.toISOString(), due, id);
  db.prepare('UPDATE status_history SET created_at = ? WHERE request_id = ? AND from_status IS NULL').run(t.toISOString(), id);
};

const plan = [
  ['tabuk', { type: 'building', priority: 'urgent', fault_category_id: FC['سباكة'], asset: 'دورة مياه الموظفين', description: 'تسرب مياه من سقف دورة المياه ووصول المياه لأرضية المستودع.' }, 160, ['eng.fahad', 'تم تغيير المحبس وعزل التمديد المتضرر وإصلاح السقف المستعار.', [['PL-030', 2]], { workshop: 0, labor: 150, external_purchases: 80, other: 0 }]],
  ['jazan', { type: 'equipment', priority: 'medium', fault_category_id: FC['أجهزة ومعدات مطبخ'], asset: 'الفرن الصناعي رقم 1', description: 'الفرن لا يصل لدرجة الحرارة المطلوبة.' }, 130, ['eng.khalid', 'تم تغيير السخان التالف وفحص الثرموستات.', [['KT-301', 1]], { workshop: 0, labor: 200, external_purchases: 0, other: 0 }]],
  ['hq.office', { type: 'vehicle', priority: 'normal', fault_category_id: FC['محرك ومكينة'], asset: 'تويوتا هايلكس — أ ب ج 4521', description: 'موعد تغيير الزيت والفلاتر.' }, 115, ['eng.saad', 'تم تغيير الزيت والفلتر وفحص الإطارات.', [['VH-501', 2]], { workshop: 0, labor: 0, external_purchases: 45, other: 0 }]],
  ['sulay', { type: 'building', priority: 'medium', fault_category_id: FC['تكييف وتبريد'], asset: 'صالة العملاء', description: 'المكيف لا يبرد بشكل كافٍ.' }, 95, ['eng.khalid', 'تمت تعبئة الفريون وتنظيف الفلاتر.', [['AC-210', 1], ['AC-118', 2]], { workshop: 0, labor: 120, external_purchases: 0, other: 0 }]],
  ['aziziyah', { type: 'equipment', priority: 'urgent', fault_category_id: FC['كهرباء'], asset: 'لوحة الكهرباء الرئيسية', description: 'انقطاع متكرر في الكهرباء عن قسم التحضير.' }, 70, ['eng.khalid', 'تم استبدال قاطعين وإعادة توزيع الأحمال.', [['EL-001', 2]], { workshop: 0, labor: 250, external_purchases: 0, other: 30 }]],
  ['khamis', { type: 'vehicle', priority: 'urgent', fault_category_id: FC['إطارات وفرامل'], asset: 'شاحنة توصيل — 7781', description: 'صوت احتكاك عند الضغط على الفرامل.' }, 45, ['eng.saad', 'تم تغيير فحمات الفرامل الأمامية وخراطة الهوبات في ورشة خارجية.', [['VH-520', 1]], { workshop: 380, labor: 0, external_purchases: 0, other: 0 }]],
  ['tabuk', { type: 'building', priority: 'normal', fault_category_id: FC['كهرباء'], asset: 'واجهة الفرع', description: 'إنارة اللوحة الخارجية لا تعمل.' }, 25, ['eng.khalid', 'تم استبدال كشافين LED.', [['EL-014', 2]], { workshop: 0, labor: 60, external_purchases: 0, other: 0 }]],
];
for (const [who, body, days, [eng, report, parts, costs]] of plan) {
  const id = await newReq(who, body);
  await complete(id, eng, report, { parts, costs });
  backdate(id, days);
  const closedAt = new Date(Date.now() - (days - 2) * 864e5).toISOString();
  db.prepare('UPDATE requests SET closed_at = ?, approved_at = ?, submitted_at = ?, assigned_at = ? WHERE id = ?')
    .run(closedAt, closedAt, new Date(Date.now() - (days - 1.5) * 864e5).toISOString(), new Date(Date.now() - (days - 0.2) * 864e5).toISOString(), id);
}

// open requests in various states
const r1 = await newReq('jazan', { type: 'building', priority: 'urgent', fault_category_id: FC['أنظمة أمن وسلامة'], asset: 'باب الطوارئ', description: 'باب الطوارئ لا يُغلق بإحكام وجرس الإنذار لا يعمل.' });
const r2 = await newReq('sulay', { type: 'equipment', priority: 'medium', fault_category_id: FC['تكييف وتبريد'], asset: 'ثلاجة العرض رقم 2', description: 'درجة حرارة الثلاجة مرتفعة وتكوّن ثلج على الملف.' });
await act(mgr, r2, 'start_review');
const r3 = await newReq('tabuk', { type: 'vehicle', priority: 'normal', fault_category_id: FC['كهرباء مركبة'], asset: 'فان توصيل — 3390', description: 'البطارية تفرغ بسرعة.' });
await act(mgr, r3, 'assign', { engineer_id: ids['eng.saad'] });
const r4 = await newReq('aziziyah', { type: 'building', priority: 'medium', fault_category_id: FC['نجارة وأبواب'], asset: 'باب المستودع الخلفي', description: 'مفصلات الباب مكسورة والباب لا يقفل.' });
await act(mgr, r4, 'assign', { engineer_id: ids['eng.fahad'] });
await act(C['eng.fahad'], r4, 'start_work');
await C['eng.fahad'].post(`/api/requests/${r4}/parts`, { item_id: I['PL-044'], qty: 1, notes: 'للمغسلة المجاورة' });
backdate(r4, 6);
const r5 = await newReq('khamis', { type: 'equipment', priority: 'urgent', fault_category_id: FC['معدات تشغيل'], asset: 'ماكينة التغليف', description: 'الماكينة تتوقف بعد دقائق من التشغيل.' });
await complete(r5, 'eng.khalid', 'تم تنظيف الحساسات وتغيير السير.', { costs: { workshop: 0, labor: 180, external_purchases: 95, other: 0 }, close: false });
const r6 = await newReq('hq.office', { type: 'building', priority: 'normal', fault_category_id: FC['دهانات وتشطيبات'], asset: 'مكاتب الإدارة — الدور الثاني', description: 'تقشر الدهان في الممر الرئيسي.' });
await act(mgr, r6, 'assign', { engineer_id: ids['eng.fahad'] });
await act(C['eng.fahad'], r6, 'start_work');
await afterPhoto(C['eng.fahad'], r6);
await act(C['eng.fahad'], r6, 'submit', { work_report: 'تمت معالجة الجدار ودهانه.' });
await act(mgr, r6, 'return', { note: 'يرجى إرفاق صورة للممر كاملًا بعد الدهان.' });
const r7 = await newReq('jazan', { type: 'vehicle', priority: 'medium', fault_category_id: FC['محرك ومكينة'], asset: 'شاحنة تبريد — 5520', description: 'لمبة فحص المحرك تعمل.' });
await act(mgr, r7, 'assign', { engineer_id: ids['eng.saad'] });
await act(C['eng.saad'], r7, 'start_work');
await afterPhoto(C['eng.saad'], r7);
await act(C['eng.saad'], r7, 'submit', { work_report: 'تم فحص الكمبيوتر وتغيير حساس الأكسجين.' });
backdate(r1, 2);

/* preventive maintenance */
const today = new Date();
const d = (n) => new Date(today.getTime() + n * 864e5).toISOString().slice(0, 10);
await mgr.post('/api/pm', { asset_name: 'مولد الكهرباء — فرع تبوك', type: 'equipment', task: 'تغيير زيت وفلاتر وتشغيل تجريبي', entity_id: E['فرع تبوك'], next_date: d(3), every_value: 3, every_unit: 'month', engineer_id: ids['eng.khalid'] });
await mgr.post('/api/pm', { asset_name: 'طفايات الحريق — جميع الفروع', type: 'building', task: 'فحص وتعبئة طفايات الحريق', next_date: d(-4), every_value: 6, every_unit: 'month', engineer_id: ids['eng.fahad'] });
await mgr.post('/api/pm', { asset_name: 'شاحنة تبريد — 5520', type: 'vehicle', task: 'صيانة دورية كل 5000 كم', entity_id: E['فرع جيزان'], next_date: d(20), every_value: 2, every_unit: 'month', engineer_id: ids['eng.saad'] });
await mgr.post('/api/pm', { asset_name: 'مكيفات الإدارة العامة', type: 'building', task: 'تنظيف الفلاتر وفحص الضغط', entity_id: E['الإدارة العامة'], next_date: d(6), every_value: 1, every_unit: 'month', engineer_id: ids['eng.khalid'] });

server.close();
console.log('\nتمت إضافة البيانات التجريبية. كلمة المرور لكل الحسابات:', PW);
console.log('الحسابات: admin (مدير النظام)،', users.map((u) => `${u.username}`).join('، '));
