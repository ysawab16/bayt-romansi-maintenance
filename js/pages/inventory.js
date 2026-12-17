import { api, qs } from '../api.js';
import {
  html, icon, mount, money, fmtNum, emptyState, dialog, formData, fieldError, toast, onAction, debounce, fmtDateTime, busy,
} from '../ui.js';

export function itemForm(item = {}) {
  return html`<div class="form">
    <div class="form-row">
      <div class="field"><label for="f-name" class="req">اسم قطعة الغيار</label><input class="input" id="f-name" name="name" value="${item.name || ''}" required></div>
      <div class="field"><label for="f-sku" class="req">رقم الصنف</label><input class="input" id="f-sku" name="sku" value="${item.sku || ''}" required dir="ltr"></div>
      <div class="field"><label for="f-cat">التصنيف</label><input class="input" id="f-cat" name="category" value="${item.category || ''}" list="cats"></div>
      <div class="field"><label for="f-unit">الوحدة</label><input class="input" id="f-unit" name="unit" value="${item.unit || 'قطعة'}"></div>
      ${item.id ? '' : html`<div class="field"><label for="f-qty">الكمية المتوفرة حاليًا</label><input class="input" type="number" min="0" step="any" id="f-qty" name="qty" value="0" inputmode="decimal"></div>`}
      <div class="field"><label for="f-min">الحد الأدنى للمخزون</label><input class="input" type="number" min="0" step="any" id="f-min" name="min_qty" value="${item.min_qty ?? 0}" inputmode="decimal">
        <span class="hint">يظهر تنبيه عند الوصول إليه.</span></div>
      <div class="field"><label for="f-price">سعر الوحدة</label><input class="input" type="number" min="0" step="0.01" id="f-price" name="unit_price" value="${item.unit_price ?? 0}" inputmode="decimal"></div>
      <div class="field"><label for="f-sup">المورد</label><input class="input" id="f-sup" name="supplier" value="${item.supplier || ''}"></div>
      <div class="field"><label for="f-date">تاريخ الشراء</label><input class="input" type="date" id="f-date" name="purchase_date" value="${item.purchase_date || ''}"></div>
      <div class="field"><label for="f-loc">موقع التخزين</label><input class="input" id="f-loc" name="location" value="${item.location || ''}" placeholder="مثال: المستودع الرئيسي — رف B3"></div>
    </div>
    ${item.id ? html`<label class="check"><input type="checkbox" name="active" ${item.active ? html`checked` : ''}>الصنف نشط ويظهر في الصرف</label>` : ''}
  </div>`;
}

export function validateItem(form) {
  if (!form.name.value.trim()) { fieldError(form.name, 'اكتب اسم القطعة'); return false; }
  if (!form.sku.value.trim()) { fieldError(form.sku, 'اكتب رقم الصنف'); return false; }
  return true;
}

const MOVE = { opening: 'رصيد افتتاحي', purchase: 'شراء', issue: 'صرف', return: 'إرجاع', adjust: 'تسوية جرد' };

export async function render(ctx) {
  const { el, can } = ctx;
  const tab = ctx.query.tab === 'pending' ? 'pending' : 'items';
  const canManage = can('inventory.manage');
  const canApprove = can('inventory.approve_issue');

  mount(el, html`
    <div class="page-head">
      <div><h1>المخزون وقطع الغيار</h1><p>الأرصدة الحالية، وتنبيهات الحد الأدنى، وسجل حركة كل صنف.</p></div>
      <div class="page-actions">
        ${can('reports.view') || can('reports.inventory') ? html`<a class="btn btn-outline" href="#/reports?tab=inventory">${icon('chart-column')}تقارير المخزون</a>` : ''}
        ${canManage ? html`<button class="btn btn-primary" data-action="add">${icon('plus')}إضافة صنف</button>` : ''}
      </div>
    </div>
    ${canApprove ? html`<div class="quick" role="tablist" style="padding:0 0 12px">
      <button role="tab" aria-selected="${tab === 'items'}" aria-pressed="${tab === 'items'}" data-tab="items">الأصناف</button>
      <button role="tab" aria-selected="${tab === 'pending'}" aria-pressed="${tab === 'pending'}" data-tab="pending">طلبات الصرف بانتظار الاعتماد <span id="pcount"></span></button>
    </div>` : ''}
    <section class="panel" id="body"><div class="skeleton" style="height:240px;margin:14px"></div></section>
    <datalist id="cats"></datalist>
  `);
  el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/inventory${b.dataset.tab === 'pending' ? '?tab=pending' : ''}`; }));
  const body = el.querySelector('#body');

  if (canApprove) {
    api.get('/api/inventory/pending').then((p) => { const s = el.querySelector('#pcount'); if (s && p.length) s.textContent = `(${p.length})`; }).catch(() => {});
  }

  if (tab === 'pending') {
    const rows = await api.get('/api/inventory/pending');
    if (!ctx.isCurrent()) return;
    mount(body, rows.length ? html`<div class="table-wrap"><table class="table">
      <thead><tr><th>التاريخ</th><th>طلب الصيانة</th><th>القطعة</th><th>الحركة</th><th class="t-num">الكمية</th><th class="t-num">المتوفر</th><th>بواسطة</th><th></th></tr></thead>
      <tbody>${rows.map((m) => html`<tr>
        <td class="nowrap small">${fmtDateTime(m.created_at)}</td>
        <td>${m.request_number ? html`<a class="req-num" href="#/requests/${m.request_id}">${m.request_number}</a>` : '—'}</td>
        <td><strong>${m.item_name}</strong><div class="small muted num">${m.sku}</div></td>
        <td>${MOVE[m.type]}</td>
        <td class="t-num"><span class="num">${fmtNum(m.qty)}</span> ${m.unit}</td>
        <td class="t-num" style="${m.type === 'issue' && m.available < m.qty ? 'color:var(--danger);font-weight:700' : ''}"><span class="num">${fmtNum(m.available)}</span></td>
        <td>${m.created_by_name}</td>
        <td class="nowrap"><button class="btn btn-ok btn-s" data-action="decide" data-id="${m.id}" data-d="approve">اعتماد</button>
          <button class="btn btn-ghost btn-s" data-action="decide" data-id="${m.id}" data-d="reject">رفض</button></td>
      </tr>`)}</tbody></table></div>` : emptyState('لا توجد طلبات صرف معلقة', 'عندما يسجل مهندس قطع غيار على طلب صيانة ستظهر هنا للاعتماد.'));
  } else {
    mount(body, html`
      <form class="filters" style="grid-template-columns:2fr 1fr 1fr" role="search" id="inv-f">
        <div class="grow"><label class="sr-only" for="iq">بحث</label><input class="input" type="search" id="iq" name="q" placeholder="اسم القطعة، رقم الصنف، المورد…" value="${ctx.query.q || ''}"></div>
        <div><label class="sr-only" for="ic">التصنيف</label><select class="select" id="ic" name="category"><option value="">كل التصنيفات</option></select></div>
        <label class="check small"><input type="checkbox" name="low" value="1" ${ctx.query.low === '1' ? html`checked` : ''}>منخفضة الكمية فقط</label>
      </form>
      <div id="list"></div>`);
    const f = body.querySelector('#inv-f');
    const list = body.querySelector('#list');
    let cats = null;
    const load = async () => {
      const p = Object.fromEntries(new FormData(f).entries());
      const { rows, categories } = await api.get(`/api/inventory/items${qs(p)}`);
      if (!ctx.isCurrent()) return;
      if (!cats) {
        cats = categories;
        f.category.insertAdjacentHTML('beforeend', String(html`${categories.map((c) => html`<option>${c}</option>`)}`));
        el.querySelector('#cats').innerHTML = String(html`${categories.map((c) => html`<option value="${c}">`)}`);
      }
      const total = rows.reduce((s, r) => s + r.value, 0);
      mount(list, rows.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>القطعة</th><th>التصنيف</th><th class="t-num">الكمية المتوفرة</th><th class="t-num">الحد الأدنى</th><th class="t-num">سعر الوحدة</th>
          <th class="t-num">القيمة</th><th>المورد</th><th>موقع التخزين</th>${canManage ? html`<th></th>` : ''}</tr></thead>
        <tbody>${rows.map((r) => html`<tr class="clickable" data-href="#/inventory/${r.id}">
          <td><a href="#/inventory/${r.id}"><strong>${r.name}</strong></a><div class="small muted num">${r.sku}</div></td>
          <td>${r.category || '—'}</td>
          <td class="t-num"><span class="num" style="${r.low ? 'color:var(--danger);font-weight:700' : ''}">${fmtNum(r.qty)}</span> ${r.unit}
            ${r.low ? html`<div><span class="tag-late">${icon('triangle-alert', 'icon-s')}منخفض</span></div>` : ''}</td>
          <td class="t-num num">${fmtNum(r.min_qty)}</td>
          <td class="t-num">${money(r.unit_price)}</td>
          <td class="t-num">${money(r.value)}</td>
          <td>${r.supplier || '—'}</td>
          <td>${r.location || '—'}</td>
          ${canManage ? html`<td class="nowrap"><button class="btn btn-outline btn-s" data-action="move" data-id="${r.id}" data-type="purchase">${icon('plus', 'icon-s')}شراء</button></td>` : ''}
        </tr>`)}</tbody>
        <tfoot><tr><td colspan="5">إجمالي قيمة الأصناف المعروضة</td><td class="t-num">${money(total)}</td><td colspan="${canManage ? 3 : 2}"></td></tr></tfoot>
      </table></div>` : emptyState('لا توجد أصناف', canManage ? 'أضف أول صنف لقطع الغيار.' : 'لم تُضف أصناف بعد.'));
      list.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a,button')) location.hash = tr.dataset.href; }));
    };
    f.addEventListener('change', load);
    f.addEventListener('submit', (e) => { e.preventDefault(); load(); });
    f.q.addEventListener('input', debounce(load, 300));
    await load();
  }

  onAction(el, {
    async add() {
      const res = await dialog({
        title: 'إضافة صنف جديد', wide: true, body: itemForm(),
        async onSubmit(form) { if (!validateItem(form)) return false; return api.post('/api/inventory/items', formData(form)); },
      });
      if (res) { toast('تمت إضافة الصنف', 'success'); ctx.reload(); }
    },
    async move(b) {
      const r = await movementDialog(Number(b.dataset.id), b.dataset.type);
      if (r) ctx.reload();
    },
    async decide(b) {
      await busy(b, async () => {
        try {
          await api.post(`/api/inventory/movements/${b.dataset.id}/decision`, { decision: b.dataset.d });
          toast(b.dataset.d === 'approve' ? 'تم اعتماد الصرف وخصم الكمية' : 'تم رفض الطلب', 'success');
          ctx.refreshCounts();
          ctx.reload();
        } catch (e) { toast(e.message, 'error'); }
      });
    },
  });
}

export async function movementDialog(itemId, type) {
  const { item } = await api.get(`/api/inventory/items/${itemId}`);
  const titles = { purchase: 'تسجيل مشتريات', issue: 'صرف مباشر (بدون طلب صيانة)', return: 'تسجيل كمية مرتجعة للمخزون', adjust: 'تسوية بعد الجرد' };
  const res = await dialog({
    title: `${titles[type]} — ${item.name}`,
    body: html`<div class="form">
      <p class="small muted">الرصيد الحالي: <strong class="num">${fmtNum(item.qty)}</strong> ${item.unit}</p>
      ${type === 'adjust' ? html`<div class="field"><label for="m-c" class="req">الكمية الفعلية بعد الجرد</label><input class="input" type="number" min="0" step="any" id="m-c" name="counted_qty" required inputmode="decimal"></div>`
    : html`<div class="field"><label for="m-q" class="req">الكمية</label><input class="input" type="number" min="0.01" step="any" id="m-q" name="qty" required inputmode="decimal"></div>`}
      ${type === 'purchase' ? html`<div class="form-row">
        <div class="field"><label for="m-p">سعر الوحدة</label><input class="input" type="number" min="0" step="0.01" id="m-p" name="unit_price" value="${item.unit_price}" inputmode="decimal"></div>
        <div class="field"><label for="m-d">تاريخ الشراء</label><input class="input" type="date" id="m-d" name="purchase_date"></div>
        <div class="field"><label for="m-s">المورد</label><input class="input" id="m-s" name="supplier" value="${item.supplier || ''}"></div>
        <div class="field"><label for="m-r">رقم الفاتورة / المرجع</label><input class="input" id="m-r" name="reference" dir="ltr"></div>
      </div>` : ''}
      <div class="field"><label for="m-n">ملاحظات</label><input class="input" id="m-n" name="notes"></div>
    </div>`,
    async onSubmit(form) {
      const field = form.counted_qty || form.qty;
      if (field.value === '' || Number(field.value) < 0) { fieldError(field, 'أدخل كمية صحيحة'); return false; }
      return api.post(`/api/inventory/items/${itemId}/movements`, { type, ...formData(form) });
    },
  });
  if (res) toast(`تم التسجيل. الرصيد الجديد: ${fmtNum(res.balance)}`, 'success');
  return res;
}
