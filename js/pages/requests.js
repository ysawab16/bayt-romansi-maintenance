import { api, qs } from '../api.js';
import {
  html, icon, mount, fmtDateTime, statusBadge, priorityTag, lateTag, money, emptyState, debounce, typeIcon, relTime,
} from '../ui.js';

const FILTER_KEYS = ['q', 'entity_id', 'engineer_id', 'type', 'status', 'priority', 'fault_category_id', 'overdue', 'from', 'to', 'sort', 'page'];

export async function render(ctx) {
  const { el, meta, can, me } = ctx;
  const L = meta.labels;
  const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, ctx.query[k] || '']));
  const showEntity = can('requests.view_all') || me.role === 'engineer';
  const showEngineerFilter = !!meta.engineers && me.role !== 'engineer';

  const quick = [
    ['الكل', {}],
    ['المفتوحة', { status: 'open' }],
    ['الجديدة', { status: 'new' }],
    ['قيد التنفيذ', { status: 'in_progress' }],
    ['بانتظار الاعتماد', { status: 'waiting_approval' }],
    ['المتأخرة', { overdue: '1' }],
    ['العاجلة', { priority: 'urgent', status: 'open' }],
    ['المغلقة', { status: 'closed' }],
  ];
  const isQuick = (q) => {
    const keys = ['status', 'overdue', 'priority'];
    return keys.every((k) => (q[k] || '') === (f[k] || ''));
  };
  const opt = (value, label, cur) => html`<option value="${value}" ${String(cur) === String(value) ? html`selected` : ''}>${label}</option>`;

  mount(el, html`
    <div class="page-head">
      <div><h1>طلبات الصيانة</h1><p>ابحث برقم الطلب أو الفرع أو المهندس، وتابع حالة كل طلب.</p></div>
      <div class="page-actions">
        ${can('reports.view') ? html`<a class="btn btn-outline" id="export" href="#">${icon('file-spreadsheet')}تصدير Excel</a>` : ''}
        ${can('requests.create') ? html`<a class="btn btn-primary" href="#/requests/new">${icon('circle-plus')}رفع طلب صيانة</a>` : ''}
      </div>
    </div>
    <section class="panel">
      <h2 class="sr-only">قائمة الطلبات</h2>
      <div class="quick" role="group" aria-label="تصفية سريعة">
        ${quick.map(([label, q], i) => html`<button type="button" data-quick="${i}" aria-pressed="${isQuick(q)}">${label}</button>`)}
      </div>
      <form class="filters" id="filters" role="search">
        <div class="grow"><label class="sr-only" for="f-q">بحث</label>
          <input class="input" id="f-q" name="q" type="search" placeholder="رقم الطلب، الوصف، المهندس، الفرع…" value="${f.q}"></div>
        ${showEntity ? html`<div><label class="sr-only" for="f-entity">الفرع</label><select class="select" id="f-entity" name="entity_id">
          ${opt('', 'كل الفروع والجهات', f.entity_id)}${meta.entities.map((e) => opt(e.id, e.name, f.entity_id))}</select></div>` : ''}
        ${showEngineerFilter ? html`<div><label class="sr-only" for="f-eng">المهندس</label><select class="select" id="f-eng" name="engineer_id">
          ${opt('', 'كل المهندسين', f.engineer_id)}${meta.engineers.map((e) => opt(e.id, e.full_name, f.engineer_id))}</select></div>` : ''}
        <div><label class="sr-only" for="f-type">نوع الصيانة</label><select class="select" id="f-type" name="type">
          ${opt('', 'كل الأنواع', f.type)}${Object.entries(L.types).map(([k, v]) => opt(k, v, f.type))}</select></div>
        <div><label class="sr-only" for="f-status">الحالة</label><select class="select" id="f-status" name="status">
          ${opt('', 'كل الحالات', f.status)}${opt('open', 'المفتوحة (غير المغلقة)', f.status)}${opt('waiting_approval', 'بانتظار المراجعة والاعتماد', f.status)}
          ${Object.entries(L.statuses).map(([k, v]) => opt(k, v, f.status))}</select></div>
        <div><label class="sr-only" for="f-pr">الأولوية</label><select class="select" id="f-pr" name="priority">
          ${opt('', 'كل الأولويات', f.priority)}${Object.entries(L.priorities).map(([k, v]) => opt(k, v, f.priority))}</select></div>
        <div><label class="small muted" for="f-from" style="display:block">من تاريخ</label><input class="input" type="date" id="f-from" name="from" value="${f.from}"></div>
        <div><label class="small muted" for="f-to" style="display:block">إلى تاريخ</label><input class="input" type="date" id="f-to" name="to" value="${f.to}"></div>
        <div><label class="small muted" for="f-fc" style="display:block">تصنيف العطل</label><select class="select" id="f-fc" name="fault_category_id">
          ${opt('', 'الكل', f.fault_category_id)}${meta.fault_categories.map((c) => opt(c.id, c.name, f.fault_category_id))}</select></div>
        <div><label class="small muted" for="f-sort" style="display:block">الترتيب</label><select class="select" id="f-sort" name="sort">
          ${opt('newest', 'الأحدث أولًا', f.sort)}${opt('oldest', 'الأقدم أولًا', f.sort)}${opt('due', 'الأقرب استحقاقًا', f.sort)}${opt('priority', 'حسب الأولوية', f.sort)}</select></div>
        <div style="display:flex;align-items:flex-end;gap:6px">
          <label class="check small" style="min-height:40px"><input type="checkbox" name="overdue" value="1" ${f.overdue === '1' ? html`checked` : ''}>المتأخرة فقط</label>
        </div>
        <div style="display:flex;align-items:flex-end"><button type="button" class="btn btn-ghost btn-s" id="clear">${icon('rotate-ccw', 'icon-s')}مسح التصفية</button></div>
      </form>
      <div id="results" aria-live="polite"><div class="skeleton" style="height:240px;margin:14px"></div></div>
    </section>
  `);

  const form = el.querySelector('#filters');
  const results = el.querySelector('#results');
  const go = (next) => {
    const merged = { ...next };
    Object.keys(merged).forEach((k) => { if (!merged[k]) delete merged[k]; });
    const target = `#/requests${qs(merged)}`;
    if (location.hash !== target) history.replaceState(null, '', target);
    load(merged);
  };
  const current = () => {
    const o = Object.fromEntries(new FormData(form).entries());
    if (!o.overdue) o.overdue = '';
    return o;
  };

  form.addEventListener('change', () => go(current()));
  form.addEventListener('submit', (e) => { e.preventDefault(); go(current()); });
  form.q.addEventListener('input', debounce(() => go(current()), 350));
  el.querySelector('#clear').addEventListener('click', () => { form.reset(); [...form.elements].forEach((x) => { if (x.tagName === 'SELECT') x.selectedIndex = 0; else if (x.type !== 'checkbox') x.value = ''; else x.checked = false; }); go({}); syncQuick({}); });
  el.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
    const q = quick[Number(b.dataset.quick)][1];
    form.status.value = q.status || '';
    form.priority.value = q.priority || '';
    form.overdue.checked = q.overdue === '1';
    syncQuick(q);
    go(current());
  }));
  function syncQuick(q) {
    el.querySelectorAll('[data-quick]').forEach((b) => {
      const qq = quick[Number(b.dataset.quick)][1];
      b.setAttribute('aria-pressed', String(['status', 'overdue', 'priority'].every((k) => (qq[k] || '') === (q[k] || ''))));
    });
  }
  el.querySelector('#export')?.addEventListener('click', (e) => {
    e.preventDefault();
    const { page, sort, q, priority, overdue, fault_category_id: _fc, ...rest } = current();
    void page; void sort; void q; void priority; void overdue; void _fc;
    location.href = `demo-data/reports/requests/export.xlsx${qs(rest)}`;
  });

  async function load(params) {
    let data;
    try {
      data = await api.get(`/api/requests${qs(params)}`);
    } catch (err) {
      mount(results, emptyState('تعذر تحميل الطلبات', err.message));
      return;
    }
    if (!ctx.isCurrent()) return;
    syncQuick(params);
    if (!data.rows.length) {
      const anyFilter = Object.keys(params).some((k) => !['sort', 'page'].includes(k));
      mount(results, anyFilter
        ? emptyState('لا توجد طلبات مطابقة', 'جرّب تغيير كلمات البحث أو إزالة بعض عوامل التصفية.')
        : emptyState('لا توجد طلبات صيانة بعد', 'عند رفع أول طلب سيظهر هنا.',
          can('requests.create') ? html`<a class="btn btn-primary" href="#/requests/new">${icon('circle-plus')}رفع طلب صيانة</a>` : ''));
      return;
    }
    const pages = Math.ceil(data.total / data.page_size);
    mount(results, html`
      <div class="table-wrap req-table"><table class="table">
        <thead><tr>
          <th>رقم الطلب</th>${showEntity ? html`<th>الفرع / الجهة</th>` : ''}<th>المشكلة</th><th>النوع</th><th>الأولوية</th>
          <th>الحالة</th><th>المهندس</th><th>تاريخ الطلب</th>${can('reports.view') ? html`<th class="t-num">التكلفة</th>` : ''}
        </tr></thead>
        <tbody>${data.rows.map((r) => html`<tr class="clickable" data-href="#/requests/${r.id}">
          <td><a class="req-num" href="#/requests/${r.id}">${r.number}</a></td>
          ${showEntity ? html`<td class="nowrap">${r.entity_name}</td>` : ''}
          <td><div class="clip">${r.description}</div>${r.asset ? html`<div class="small muted">${r.asset}</div>` : ''}</td>
          <td class="nowrap"><span style="display:inline-flex;gap:6px;align-items:center">${icon(typeIcon(r.type), 'icon-s')}${L.types[r.type].replace('صيانة ', '')}</span></td>
          <td>${priorityTag(r.priority, L.priorities)}</td>
          <td><div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${statusBadge(r.status, L.statuses)}${r.overdue ? lateTag() : ''}</div></td>
          <td class="nowrap">${r.engineer_name || html`<span class="muted">لم يُسند</span>`}</td>
          <td class="nowrap small">${fmtDateTime(r.created_at)}</td>
          ${can('reports.view') ? html`<td class="t-num">${r.total_cost ? money(r.total_cost) : html`<span class="muted">—</span>`}</td>` : ''}
        </tr>`)}</tbody>
      </table></div>
      <div class="req-cards">${data.rows.map((r) => html`
        <a class="req-card" href="#/requests/${r.id}">
          <div class="req-card-top"><span class="req-num">${r.number}</span>${statusBadge(r.status, L.statuses)}</div>
          <div class="clip">${r.description}</div>
          <div class="req-card-meta">
            ${showEntity ? html`<span>${r.entity_name}</span>` : ''}
            <span>${L.types[r.type]}</span>
            ${priorityTag(r.priority, L.priorities)}
            ${r.overdue ? lateTag() : ''}
            <span>${r.engineer_name || 'لم يُسند'}</span>
            <span>${relTime(r.created_at)}</span>
          </div>
        </a>`)}</div>
      <div class="pager">
        <span>عرض <span class="num">${(data.page - 1) * data.page_size + 1}–${Math.min(data.total, data.page * data.page_size)}</span> من <span class="num">${data.total}</span> طلب</span>
        <span style="display:flex;gap:6px">
          <button class="btn btn-outline btn-s" data-page="${data.page - 1}" ${data.page <= 1 ? html`disabled` : ''}>${icon('chevron-right', 'icon-s')}السابق</button>
          <button class="btn btn-outline btn-s" data-page="${data.page + 1}" ${data.page >= pages ? html`disabled` : ''}>التالي${icon('chevron-left', 'icon-s')}</button>
        </span>
      </div>`);
    results.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      location.hash = tr.dataset.href;
    }));
    results.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => {
      go({ ...current(), page: b.dataset.page });
      el.scrollIntoView({ block: 'start' });
    }));
  }

  load(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
}
