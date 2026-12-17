import { api, qs } from '../api.js';
import { html, icon, mount, fmtDateTime, emptyState, esc } from '../ui.js';

export const ACTIONS = {
  'auth.login': 'تسجيل دخول', 'auth.logout': 'تسجيل خروج', 'auth.login_failed': 'محاولة دخول فاشلة', 'auth.password_changed': 'تغيير كلمة المرور',
  'request.create': 'رفع طلب صيانة', 'request.start_review': 'بدء مراجعة الطلب', 'request.assign': 'إسناد لمهندس', 'request.reassign': 'إعادة توزيع الطلب',
  'request.start_work': 'بدء التنفيذ', 'request.submit': 'إرسال للمراجعة', 'request.forward': 'إحالة لمدير النظام', 'request.return': 'إعادة للمهندس',
  'request.approve': 'اعتماد الإغلاق النهائي', 'request.delete': 'حذف طلب', 'request.report_saved': 'حفظ تقرير الأعمال',
  'attachment.add': 'إضافة مرفقات', 'attachment.delete': 'حذف مرفق',
  'costs.edit': 'تعديل التكاليف', 'costs.edit_locked': 'تعديل تكاليف طلب معتمد', 'costs.approve': 'اعتماد المصروفات',
  'invoice.add': 'إضافة فاتورة', 'invoice.edit': 'تعديل فاتورة', 'invoice.delete': 'حذف فاتورة',
  'invoice.add_locked': 'إضافة فاتورة لطلب معتمد', 'invoice.edit_locked': 'تعديل فاتورة طلب معتمد', 'invoice.delete_locked': 'حذف فاتورة طلب معتمد',
  'inventory.item_add': 'إضافة صنف', 'inventory.item_edit': 'تعديل صنف',
  'stock.purchase': 'تسجيل مشتريات', 'stock.issue': 'صرف مباشر', 'stock.return': 'كمية مرتجعة', 'stock.adjust': 'تسوية جرد',
  'stock.issue_request': 'طلب صرف قطعة', 'stock.return_request': 'طلب إرجاع قطعة', 'stock.issue_approve': 'اعتماد صرف قطعة',
  'stock.return_approve': 'اعتماد إرجاع قطعة', 'stock.reject': 'رفض حركة مخزون',
  'report.export': 'استخراج تقرير', 'pm.create': 'إضافة جدول صيانة دورية', 'pm.update': 'تعديل جدول صيانة', 'pm.done': 'تسجيل تنفيذ صيانة دورية',
  'user.create': 'إنشاء مستخدم', 'user.update': 'تعديل مستخدم', 'user.admin_reset': 'إعادة تعيين كلمة مرور المدير',
  'entity.create': 'إضافة فرع', 'entity.update': 'تعديل فرع', 'fault_category.create': 'إضافة تصنيف عطل', 'fault_category.update': 'تعديل تصنيف عطل',
  'settings.update': 'تعديل الإعدادات', 'backup.create': 'إنشاء نسخة احتياطية', 'backup.download': 'تنزيل نسخة احتياطية',
};

const GROUPS = [['', 'كل العمليات'], ['request.', 'طلبات الصيانة'], ['costs.', 'التكاليف'], ['invoice.', 'الفواتير'], ['stock.', 'حركة المخزون'],
  ['inventory.', 'أصناف المخزون'], ['report.', 'استخراج التقارير'], ['user.', 'المستخدمون'], ['auth.', 'الدخول'], ['pm.', 'الصيانة الوقائية']];

function summary(row) {
  let d;
  try { d = JSON.parse(row.details || 'null'); } catch { return ''; }
  if (!d) return '';
  const bits = [];
  if (d.number) bits.push(d.number);
  if (d.engineer) bits.push(`المهندس: ${d.engineer}`);
  if (d.item) bits.push(`${d.item}${d.qty !== undefined ? ` × ${d.qty}` : ''}`);
  if (d.note) bits.push(d.note);
  if (d.reason) bits.push(`السبب: ${d.reason}`);
  if (d.after?.total !== undefined) bits.push(`الإجمالي: ${d.before?.total ?? '—'} ← ${d.after.total}`);
  if (d.kind && row.action === 'report.export') bits.push(`${d.kind} (${d.format})`);
  if (d.username) bits.push(d.username);
  if (d.name) bits.push(d.name);
  return bits.join(' — ');
}

export async function render(ctx) {
  const { el } = ctx;
  const q = { q: ctx.query.q || '', action: ctx.query.action || '', from: ctx.query.from || '', to: ctx.query.to || '', page: ctx.query.page || '' };
  const data = await api.get(`/api/audit${qs(q)}`);
  if (!ctx.isCurrent()) return;
  const pages = Math.ceil(data.total / data.page_size);
  mount(el, html`
    <div class="page-head"><div><h1>سجل العمليات</h1><p>كل إجراء في النظام مسجل باسم المستخدم وتاريخه ووقته، ولا يمكن تعديله.</p></div></div>
    <section class="panel">
      <form class="filters" style="grid-template-columns:2fr 1fr 1fr 1fr" id="af">
        <div class="grow"><label class="sr-only" for="aq">بحث</label><input class="input" type="search" id="aq" name="q" value="${q.q}" placeholder="اسم المستخدم أو رقم الطلب…"></div>
        <div><label class="sr-only" for="aa">نوع العملية</label><select class="select" id="aa" name="action">${GROUPS.map(([v, l]) => html`<option value="${v}" ${q.action === v ? html`selected` : ''}>${l}</option>`)}</select></div>
        <div><label class="sr-only" for="a1">من</label><input class="input" type="date" id="a1" name="from" value="${q.from}"></div>
        <div><label class="sr-only" for="a2">إلى</label><input class="input" type="date" id="a2" name="to" value="${q.to}"></div>
      </form>
      ${data.rows.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>التاريخ والوقت</th><th>المستخدم</th><th>العملية</th><th>التفاصيل</th><th>عنوان IP</th></tr></thead>
        <tbody>${data.rows.map((r) => html`<tr>
          <td class="nowrap small">${fmtDateTime(r.created_at)}</td>
          <td>${r.user_name || html`<span class="muted">—</span>`}</td>
          <td>${ACTIONS[r.action] || r.action}${r.action.endsWith('_locked') || r.action === 'request.delete' ? html` ${icon('shield-alert', 'icon-s')}` : ''}</td>
          <td class="small">${r.request_number && r.target_type === 'request' ? html`<a class="req-num" href="#/requests/${r.target_id}">${r.request_number}</a> ` : ''}${summary(r)}</td>
          <td class="small muted ltr">${r.ip || ''}</td>
        </tr>`)}</tbody></table></div>
        <div class="pager"><span>الصفحة <span class="num">${data.page}</span> من <span class="num">${pages}</span> — <span class="num">${data.total}</span> عملية</span>
          <span style="display:flex;gap:6px">
            <a class="btn btn-outline btn-s" ${data.page > 1 ? html`href="#/audit${qs({ ...q, page: data.page - 1 })}"` : html`aria-disabled="true"`}>السابق</a>
            <a class="btn btn-outline btn-s" ${data.page < pages ? html`href="#/audit${qs({ ...q, page: data.page + 1 })}"` : html`aria-disabled="true"`}>التالي</a></span></div>`
    : emptyState('لا توجد عمليات مطابقة', '')}
    </section>`);
  void esc;
  const f = el.querySelector('#af');
  const go = () => { location.hash = `#/audit${qs(Object.fromEntries(new FormData(f).entries()))}`; };
  f.addEventListener('change', go);
  f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
}
