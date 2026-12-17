import { api, qs } from '../api.js';
import {
  html, icon, mount, fmtDate, emptyState, dialog, formData, fieldError, toast, onAction, todayISO, typeIcon, confirmDialog,
} from '../ui.js';

const UNIT = { day: 'يوم', week: 'أسبوع', month: 'شهر', year: 'سنة' };
const every = (v, u) => (v === 1 ? `كل ${UNIT[u]}` : `كل ${v} ${{ day: 'أيام', week: 'أسابيع', month: 'أشهر', year: 'سنوات' }[u]}`);

export async function render(ctx) {
  const { el, meta, can } = ctx;
  const L = meta.labels;
  const manage = can('pm.manage');
  const type = ctx.query.type || '';
  const data = await api.get(`/api/pm${qs({ type, active: ctx.query.all ? 'all' : '' })}`);
  if (!ctx.isCurrent()) return;
  const overdue = data.rows.filter((r) => r.active && r.state === 'overdue');
  const soon = data.rows.filter((r) => r.active && r.state === 'soon');

  mount(el, html`
    <div class="page-head">
      <div><h1>الصيانة الوقائية</h1><p>جدولة الصيانة الدورية للمباني والمعدات والمركبات، مع تنبيه قبل الموعد بـ ${data.alert_days} أيام.</p></div>
      ${manage ? html`<div class="page-actions"><button class="btn btn-primary" data-action="add">${icon('calendar-plus')}إضافة جدول صيانة</button></div>` : ''}
    </div>
    ${overdue.length || soon.length ? html`<div class="callout ${overdue.length ? 'danger' : 'warn'}" style="margin-bottom:16px">${icon('bell-ring')}
      <span>${overdue.length ? html`<strong>${overdue.length}</strong> مواعيد فات موعدها. ` : ''}${soon.length ? html`<strong>${soon.length}</strong> مواعيد خلال ${data.alert_days} أيام.` : ''}</span></div>` : ''}
    <div class="quick" style="padding:0 0 12px" role="group" aria-label="تصفية حسب النوع">
      <a class="btn btn-s ${!type ? 'btn-primary' : 'btn-outline'}" href="#/pm">الكل</a>
      ${Object.entries(L.types).map(([k, v]) => html`<a class="btn btn-s ${type === k ? 'btn-primary' : 'btn-outline'}" href="#/pm?type=${k}">${v}</a>`)}
    </div>
    <section class="panel">
      ${data.rows.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>المعدة / المركبة / الموقع</th><th>الصيانة المطلوبة</th><th>آخر صيانة</th><th>الموعد القادم</th><th>التكرار</th><th>المسؤول</th><th></th></tr></thead>
        <tbody>${data.rows.map((p) => html`<tr style="${p.active ? '' : 'opacity:.55'}">
          <td><span style="display:inline-flex;gap:6px;align-items:center">${icon(typeIcon(p.type), 'icon-s')}<strong>${p.asset_name}</strong></span>
            <div class="small muted">${L.types[p.type]}${p.entity_name ? ` — ${p.entity_name}` : ''}</div></td>
          <td>${p.task}${p.notes ? html`<div class="small muted">${p.notes}</div>` : ''}</td>
          <td class="nowrap">${fmtDate(p.last_date)}</td>
          <td class="nowrap"><strong style="${p.state === 'overdue' ? 'color:var(--danger)' : p.state === 'soon' ? 'color:var(--warn)' : ''}">${fmtDate(p.next_date)}</strong>
            ${p.active && p.state === 'overdue' ? html`<div class="tag-late">${icon('clock-alert', 'icon-s')}فات موعدها</div>` : p.active && p.state === 'soon' ? html`<div class="small" style="color:var(--warn);font-weight:600">قريبًا</div>` : ''}</td>
          <td class="nowrap">${every(p.every_value, p.every_unit)}</td>
          <td>${p.engineer_name || html`<span class="muted">—</span>`}</td>
          <td class="nowrap">
            ${p.active && (manage || p.engineer_id === ctx.me.id) ? html`<button class="btn btn-ok btn-s" data-action="done" data-id="${p.id}">${icon('check', 'icon-s')}تم التنفيذ</button>` : ''}
            ${manage && p.active ? html`<button class="btn btn-outline btn-s" data-action="request" data-id="${p.id}" title="فتح طلب صيانة لهذا الموعد">${icon('clipboard-plus', 'icon-s')}طلب صيانة</button>` : ''}
            ${manage ? html`<button class="btn btn-ghost btn-s" data-action="edit" data-id="${p.id}" aria-label="تعديل">${icon('pencil', 'icon-s')}</button>` : ''}
            <button class="btn btn-ghost btn-s" data-action="log" data-id="${p.id}" aria-label="سجل التنفيذ">${icon('history', 'icon-s')}</button>
          </td>
        </tr>`)}</tbody></table></div>`
    : emptyState('لا توجد جداول صيانة دورية', manage ? 'أضف المعدات والمركبات والمواقع التي تحتاج صيانة منتظمة.' : 'لم تُسند إليك جداول صيانة دورية.')}
    </section>
    ${!ctx.query.all ? html`<p class="small" style="margin-top:10px"><a href="#/pm?all=1${type ? `&type=${type}` : ''}">عرض الجداول الموقوفة أيضًا</a></p>` : ''}
  `);

  const form = (p = {}) => html`<div class="form">
    <div class="field"><label for="p-a" class="req">اسم المعدة أو المركبة أو الموقع</label><input class="input" id="p-a" name="asset_name" value="${p.asset_name || ''}" required></div>
    <div class="form-row">
      <div class="field"><label for="p-t" class="req">نوع الصيانة</label><select class="select" id="p-t" name="type">
        ${Object.entries(L.types).map(([k, v]) => html`<option value="${k}" ${p.type === k ? html`selected` : ''}>${v}</option>`)}</select></div>
      <div class="field"><label for="p-e">الفرع / الموقع</label><select class="select" id="p-e" name="entity_id"><option value="">—</option>
        ${meta.entities.map((e) => html`<option value="${e.id}" ${p.entity_id === e.id ? html`selected` : ''}>${e.name}</option>`)}</select></div>
    </div>
    <div class="field"><label for="p-k" class="req">الصيانة المطلوبة</label><input class="input" id="p-k" name="task" value="${p.task || ''}" placeholder="مثال: تغيير زيت وفلاتر، فحص طفايات الحريق" required></div>
    <div class="form-row">
      <div class="field"><label for="p-l">تاريخ آخر صيانة</label><input class="input" type="date" id="p-l" name="last_date" value="${p.last_date || ''}"></div>
      <div class="field"><label for="p-n">موعد الصيانة القادمة</label><input class="input" type="date" id="p-n" name="next_date" value="${p.next_date || ''}">
        <span class="hint">اتركه فارغًا ليُحسب من آخر صيانة والتكرار.</span></div>
      <div class="field"><label for="p-v" class="req">التكرار كل</label><input class="input" type="number" min="1" max="365" id="p-v" name="every_value" value="${p.every_value || 1}" required></div>
      <div class="field"><label for="p-u">الوحدة</label><select class="select" id="p-u" name="every_unit">
        ${Object.entries(UNIT).map(([k, v]) => html`<option value="${k}" ${(p.every_unit || 'month') === k ? html`selected` : ''}>${v}</option>`)}</select></div>
    </div>
    <div class="field"><label for="p-g">المسؤول عن التنفيذ</label><select class="select" id="p-g" name="engineer_id"><option value="">—</option>
      ${(meta.engineers || []).filter((e) => e.active).map((e) => html`<option value="${e.id}" ${p.engineer_id === e.id ? html`selected` : ''}>${e.full_name}</option>`)}</select></div>
    <div class="field"><label for="p-o">ملاحظات</label><input class="input" id="p-o" name="notes" value="${p.notes || ''}"></div>
    ${p.id ? html`<label class="check"><input type="checkbox" name="active" ${p.active ? html`checked` : ''}>الجدول فعّال</label>` : ''}
  </div>`;
  const validate = (f) => {
    if (!f.asset_name.value.trim()) { fieldError(f.asset_name, 'اكتب اسم المعدة أو المركبة أو الموقع'); return false; }
    if (!f.task.value.trim()) { fieldError(f.task, 'اكتب الصيانة المطلوبة'); return false; }
    if (!f.last_date.value && !f.next_date.value) { fieldError(f.next_date, 'أدخل تاريخ آخر صيانة أو الموعد القادم'); return false; }
    return true;
  };

  onAction(el, {
    async add() {
      const r = await dialog({ title: 'إضافة جدول صيانة دورية', wide: true, body: form(),
        async onSubmit(f) { if (!validate(f)) return false; return api.post('/api/pm', formData(f)); } });
      if (r) { toast('تمت إضافة الجدول', 'success'); ctx.reload(); }
    },
    async edit(b) {
      const p = data.rows.find((x) => x.id === Number(b.dataset.id));
      const r = await dialog({ title: 'تعديل جدول الصيانة', wide: true, body: form(p),
        async onSubmit(f) { if (!validate(f)) return false; const d = formData(f); d.active = f.active.checked; return api.put(`/api/pm/${p.id}`, d); } });
      if (r) { toast('تم الحفظ', 'success'); ctx.reload(); }
    },
    async done(b) {
      const p = data.rows.find((x) => x.id === Number(b.dataset.id));
      const r = await dialog({
        title: `تسجيل تنفيذ الصيانة — ${p.asset_name}`, submitLabel: 'تسجيل',
        body: html`<div class="form"><div class="field"><label for="d-d" class="req">تاريخ التنفيذ</label><input class="input" type="date" id="d-d" name="done_date" value="${todayISO()}" max="${todayISO()}" required></div>
          <div class="field"><label for="d-n">ملاحظات</label><input class="input" id="d-n" name="notes"></div>
          <p class="hint">سيُحسب الموعد القادم تلقائيًا (${every(p.every_value, p.every_unit)}).</p></div>`,
        async onSubmit(f) { return api.post(`/api/pm/${p.id}/done`, formData(f)); },
      });
      if (r) { toast(`تم التسجيل. الموعد القادم: ${fmtDate(r.next_date)}`, 'success'); ctx.reload(); }
    },
    async request(b) {
      const p = data.rows.find((x) => x.id === Number(b.dataset.id));
      const ok = await confirmDialog({ title: 'فتح طلب صيانة', message: `سيُنشأ طلب صيانة وقائية لـ «${p.asset_name}»${p.engineer_name ? ` ويُسند إلى ${p.engineer_name}` : ''}.`, confirmLabel: 'إنشاء الطلب' });
      if (!ok) return;
      try { const r = await api.post(`/api/pm/${p.id}/request`); toast(`تم إنشاء الطلب ${r.number}`, 'success'); location.hash = `#/requests/${r.id}`; } catch (e) { toast(e.message, 'error'); }
    },
    async log(b) {
      const rows = await api.get(`/api/pm/${b.dataset.id}/log`);
      await dialog({ title: 'سجل تنفيذ الصيانة الدورية', body: rows.length ? html`<table class="table"><thead><tr><th>التاريخ</th><th>بواسطة</th><th>ملاحظات</th></tr></thead>
        <tbody>${rows.map((x) => html`<tr><td class="nowrap">${fmtDate(x.done_date)}</td><td>${x.user_name || '—'}</td><td>${x.notes || ''}${x.request_number ? html` <a href="#/requests/${x.request_id}">${x.request_number}</a>` : ''}</td></tr>`)}</tbody></table>`
        : html`<p class="muted">لم يُسجل تنفيذ بعد.</p>` });
    },
  });
}
