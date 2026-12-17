import { api } from '../api.js';
import { html, icon, mount, LOGO, fmtDateTime, fmtDate, money, fmtNum } from '../ui.js';

const INV_KIND = { purchase: 'فاتورة مشتريات', receipt: 'إيصال', workshop: 'فاتورة ورشة', other: 'أخرى' };
const KIND = { fault: 'صورة العطل', after: 'بعد الصيانة', invoice: 'فاتورة', receipt: 'إيصال', other: 'مرفق' };

export async function render(ctx) {
  const { el, params, meta } = ctx;
  const L = meta.labels;
  const r = await api.get(`/api/requests/${params.id}`);
  document.title = `طلب صيانة ${r.number}`;
  const images = r.attachments.filter((a) => a.mime.startsWith('image/') && !/hei[cf]/.test(a.mime));
  const files = r.attachments.filter((a) => !images.includes(a));

  mount(el, html`
    <div class="no-print" style="display:flex;gap:8px;margin-bottom:16px">
      <button class="btn btn-primary" id="do-print">${icon('printer')}طباعة / حفظ PDF</button>
      <a class="btn btn-outline" href="#/requests/${r.id}">${icon('arrow-right', 'icon-s')}العودة للطلب</a>
    </div>
    <article>
      <header class="print-head">
        <div class="brand">${LOGO}<span class="brand-name">البيت الرومانسي<small>تقرير طلب صيانة</small></span></div>
        <div style="text-align:left"><div class="num" style="font-size:20px;font-weight:700">${r.number}</div><div class="small">${L.statuses[r.status]}</div></div>
      </header>

      <section class="panel" style="margin-bottom:12px"><div class="panel-body">
        <dl class="dl" style="grid-template-columns:max-content 1fr max-content 1fr">
          <dt>الفرع / الجهة</dt><dd>${r.entity.name}</dd><dt>مقدم الطلب</dt><dd>${r.requester_name}</dd>
          <dt>نوع الصيانة</dt><dd>${r.labels.type}</dd><dt>الأولوية</dt><dd>${r.labels.priority}</dd>
          <dt>تصنيف العطل</dt><dd>${r.category?.name || '—'}</dd><dt>المعدة / الموقع</dt><dd>${r.asset || '—'}</dd>
          <dt>تاريخ الطلب</dt><dd>${fmtDateTime(r.created_at)}</dd><dt>المهندس</dt><dd>${r.engineer?.full_name || '—'}</dd>
          <dt>تاريخ الإسناد</dt><dd>${fmtDateTime(r.assigned_at)}</dd><dt>إرسال للمراجعة</dt><dd>${fmtDateTime(r.submitted_at)}</dd>
        </dl>
        <h3 class="small" style="margin:12px 0 4px">وصف المشكلة</h3><p class="report-text">${r.description}</p>
        ${r.notes ? html`<h3 class="small" style="margin:12px 0 4px">ملاحظات</h3><p>${r.notes}</p>` : ''}
        <h3 class="small" style="margin:12px 0 4px">تقرير الأعمال المنفذة</h3><p class="report-text">${r.work_report || '—'}</p>
      </div></section>

      ${images.length ? html`<section style="margin-bottom:12px"><h3 style="margin-bottom:8px">الصور</h3><div class="print-photos">
        ${images.map((a) => html`<figure><img src="demo-data/files/${a.id}" alt="${a.original_name}"><figcaption>${KIND[a.kind]} — ${a.original_name}</figcaption></figure>`)}</div></section>` : ''}
      ${files.length ? html`<p class="small" style="margin-bottom:12px">مرفقات أخرى: ${files.map((a) => `${KIND[a.kind]}: ${a.original_name}`).join('، ')}</p>` : ''}

      ${r.costs ? html`<section class="panel" style="margin-bottom:12px"><div class="panel-body">
        <h3 style="margin-bottom:8px">المصروفات</h3>
        ${r.parts.filter((p) => p.status === 'approved').length ? html`<table class="table" style="margin-bottom:10px"><thead><tr><th>القطعة</th><th>الحركة</th><th class="t-num">الكمية</th><th class="t-num">سعر الوحدة</th><th class="t-num">الإجمالي</th></tr></thead>
          <tbody>${r.parts.filter((p) => p.status === 'approved').map((p) => html`<tr><td>${p.item_name} <span class="num small">${p.sku}</span></td><td>${p.type === 'issue' ? 'صرف' : 'إرجاع'}</td><td class="t-num num">${fmtNum(p.qty)}</td><td class="t-num">${money(p.unit_price)}</td><td class="t-num">${money((p.type === 'return' ? -1 : 1) * p.qty * p.unit_price)}</td></tr>`)}</tbody></table>` : ''}
        <table class="table"><tbody>
          <tr><td>قطع الغيار</td><td class="t-num">${money(r.costs.parts)}</td></tr>
          <tr><td>المشتريات الخارجية</td><td class="t-num">${money(r.costs.external_purchases)}</td></tr>
          <tr><td>الورش والإصلاحات الخارجية</td><td class="t-num">${money(r.costs.workshop)}</td></tr>
          <tr><td>العمالة</td><td class="t-num">${money(r.costs.labor)}</td></tr>
          <tr><td>مصروفات أخرى</td><td class="t-num">${money(r.costs.other)}</td></tr>
        </tbody><tfoot><tr><td>إجمالي التكلفة</td><td class="t-num">${money(r.costs.total)}</td></tr></tfoot></table>
        ${r.invoices.length ? html`<h3 style="margin:12px 0 8px">الفواتير</h3><table class="table"><thead><tr><th>رقم الفاتورة</th><th>النوع</th><th>المورد</th><th>التاريخ</th><th class="t-num">القيمة</th></tr></thead>
          <tbody>${r.invoices.map((i) => html`<tr><td class="num">${i.number || '—'}</td><td>${INV_KIND[i.kind]}</td><td>${i.supplier || '—'}</td><td>${fmtDate(i.invoice_date)}</td><td class="t-num">${money(i.amount)}</td></tr>`)}</tbody></table>` : ''}
      </div></section>` : ''}

      <section class="panel"><div class="panel-body">
        <h3 style="margin-bottom:8px">بيانات الاعتماد</h3>
        <dl class="dl" style="grid-template-columns:max-content 1fr max-content 1fr">
          <dt>مراجعة مدير الصيانة</dt><dd>${r.mgr_reviewed_by_name || '—'}</dd><dt>تاريخ المراجعة</dt><dd>${fmtDateTime(r.mgr_reviewed_at)}</dd>
          <dt>اعتماد الإغلاق النهائي</dt><dd>${r.approved_by_name || 'لم يُعتمد بعد'}</dd><dt>تاريخ الاعتماد</dt><dd>${fmtDateTime(r.approved_at)}</dd>
        </dl>
        <h3 class="small" style="margin:14px 0 6px">سجل الحالة</h3>
        <table class="table"><tbody>${r.history.map((h) => html`<tr><td class="nowrap small">${fmtDateTime(h.created_at)}</td><td>${L.statuses[h.to_status]}</td><td>${h.user_name || ''}</td><td class="small">${h.note || ''}</td></tr>`)}</tbody></table>
        <div class="sign-row"><div>المهندس المنفذ</div><div>مدير الصيانة</div><div>مدير النظام</div></div>
      </div></section>
      <p class="small muted" style="margin-top:10px">طُبع في ${fmtDateTime(new Date().toISOString())}</p>
    </article>`);
  el.querySelector('#do-print').addEventListener('click', () => window.print());
  await Promise.all([...el.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((res) => { img.onload = res; img.onerror = res; }))));
  setTimeout(() => window.print(), 300);
}
