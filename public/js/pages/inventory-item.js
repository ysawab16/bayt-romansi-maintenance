import { api } from '../api.js';
import { html, icon, mount, money, fmtNum, fmtDate, fmtDateTime, dialog, formData, toast, onAction, emptyState } from '../ui.js';
import { itemForm, validateItem, movementDialog } from './inventory.js';

const MOVE = { opening: 'رصيد افتتاحي', purchase: 'شراء', issue: 'صرف', return: 'إرجاع', adjust: 'تسوية جرد' };
const ST = { pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض' };

export async function render(ctx) {
  const { el, params, can } = ctx;
  const { item, moves } = await api.get(`/api/inventory/items/${params.id}`);
  if (!ctx.isCurrent()) return;
  const low = item.qty <= item.min_qty;
  const canManage = can('inventory.manage');

  mount(el, html`
    <a class="crumb" href="#/inventory">${icon('arrow-right', 'icon-s')}المخزون</a>
    <div class="page-head">
      <div><h1>${item.name}</h1><p><span class="num">${item.sku}</span>${item.category ? ` — ${item.category}` : ''}${item.active ? '' : ' — معطّل'}</p></div>
      ${canManage ? html`<div class="page-actions">
        <button class="btn btn-primary" data-action="move" data-type="purchase">${icon('plus')}تسجيل مشتريات</button>
        <button class="btn btn-outline" data-action="move" data-type="return">${icon('package-plus')}كمية مرتجعة</button>
        <button class="btn btn-outline" data-action="move" data-type="issue">${icon('package-minus')}صرف مباشر</button>
        <button class="btn btn-outline" data-action="move" data-type="adjust">${icon('list-checks')}تسوية جرد</button>
        <button class="btn btn-ghost" data-action="edit">${icon('pencil')}تعديل البيانات</button>
      </div>` : ''}
    </div>
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi ${low ? 'is-alert' : ''}"><span class="kpi-label">الكمية المتوفرة</span><span class="kpi-value"><span class="num">${fmtNum(item.qty)}</span> <span class="small">${item.unit}</span></span></div>
      <div class="kpi"><span class="kpi-label">الحد الأدنى</span><span class="kpi-value num">${fmtNum(item.min_qty)}</span></div>
      <div class="kpi"><span class="kpi-label">سعر الوحدة</span><span class="kpi-value" style="font-size:22px">${money(item.unit_price)}</span></div>
      <div class="kpi"><span class="kpi-label">قيمة الرصيد</span><span class="kpi-value" style="font-size:22px">${money(item.value)}</span></div>
    </div>
    ${low ? html`<div class="callout warn" style="margin-bottom:16px">${icon('triangle-alert')}<span>الرصيد وصل إلى الحد الأدنى أو أقل. يُنصح بإعادة الطلب من المورد.</span></div>` : ''}
    <div class="detail-grid">
      <section class="panel">
        <div class="panel-head"><h2>سجل حركة الصنف</h2></div>
        ${moves.length ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th>التاريخ</th><th>الحركة</th><th class="t-num">الكمية</th><th class="t-num">سعر الوحدة</th><th class="t-num">الرصيد بعدها</th><th>طلب الصيانة</th><th>بواسطة</th><th>الحالة</th></tr></thead>
          <tbody>${moves.map((m) => html`<tr>
            <td class="nowrap small">${fmtDateTime(m.created_at)}</td>
            <td>${MOVE[m.type]}${m.reference ? html`<div class="small muted num">${m.reference}</div>` : ''}${m.notes ? html`<div class="small muted">${m.notes}</div>` : ''}</td>
            <td class="t-num num" style="color:${['issue'].includes(m.type) || (m.type === 'adjust' && m.qty < 0) ? 'var(--danger)' : 'var(--ok)'}">${['issue'].includes(m.type) ? '−' : m.qty < 0 ? '' : '+'}${fmtNum(m.qty)}</td>
            <td class="t-num">${money(m.unit_price)}</td>
            <td class="t-num num">${m.balance_after == null ? '—' : fmtNum(m.balance_after)}</td>
            <td>${m.request_number ? html`<a class="req-num" href="#/requests/${m.request_id}">${m.request_number}</a>` : '—'}</td>
            <td class="small">${m.created_by_name || '—'}${m.decided_by_name && m.decided_by_name !== m.created_by_name ? html`<br><span class="muted">اعتماد: ${m.decided_by_name}</span>` : ''}</td>
            <td><span class="badge ${m.status === 'approved' ? 'st-closed' : m.status === 'pending' ? 'st-pending_review' : 'st-returned'}">${ST[m.status]}</span></td>
          </tr>`)}</tbody></table></div>` : emptyState('لا توجد حركات', '')}
      </section>
      <aside class="panel">
        <div class="panel-head"><h2>بيانات الصنف</h2></div>
        <div class="panel-body"><dl class="dl">
          <dt>رقم الصنف</dt><dd class="num">${item.sku}</dd>
          <dt>التصنيف</dt><dd>${item.category || '—'}</dd>
          <dt>الوحدة</dt><dd>${item.unit}</dd>
          <dt>المورد</dt><dd>${item.supplier || '—'}</dd>
          <dt>تاريخ الشراء</dt><dd>${fmtDate(item.purchase_date)}</dd>
          <dt>موقع التخزين</dt><dd>${item.location || '—'}</dd>
        </dl></div>
      </aside>
    </div>
  `);

  onAction(el, {
    async move(b) { if (await movementDialog(item.id, b.dataset.type)) ctx.reload(); },
    async edit() {
      const res = await dialog({
        title: 'تعديل بيانات الصنف', wide: true, body: itemForm(item),
        async onSubmit(form) {
          if (!validateItem(form)) return false;
          const d = formData(form);
          d.active = form.active.checked;
          return api.put(`/api/inventory/items/${item.id}`, d);
        },
      });
      if (res) { toast('تم الحفظ', 'success'); ctx.reload(); }
    },
  });
}
