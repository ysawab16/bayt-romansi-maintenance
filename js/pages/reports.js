import { api, qs } from '../api.js';
import { html, icon, mount, money, fmtNum, emptyState } from '../ui.js';
import { makeChart, PALETTE } from '../charts.js';

export const TABS = {
  branches: 'تقارير الفروع',
  engineers: 'تقارير المهندسين',
  costs: 'تقارير التكاليف',
  inventory: 'تقارير المخزون',
};

export async function render(ctx) {
  const { el, meta, can } = ctx;
  const L = meta.labels;
  const allowed = Object.keys(TABS).filter((k) => can('reports.view') || (k === 'inventory' && can('reports.inventory')));
  const tab = allowed.includes(ctx.query.tab) ? ctx.query.tab : allowed[0];
  const f = { entity_id: ctx.query.entity_id || '', engineer_id: ctx.query.engineer_id || '', type: ctx.query.type || '',
    status: ctx.query.status || '', from: ctx.query.from || '', to: ctx.query.to || '' };
  const opt = (v, l, cur) => html`<option value="${v}" ${String(v) === String(cur) ? html`selected` : ''}>${l}</option>`;
  const filtersQs = qs(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));

  mount(el, html`
    <div class="page-head">
      <div><h1>التقارير</h1><p>اختر الفترة والفرع والمهندس ونوع الصيانة، ثم صدّر التقرير إلى Excel أو اطبعه / احفظه PDF.</p></div>
      <div class="page-actions">
        <a class="btn btn-outline" href="demo-data/reports/${tab}/export.xlsx${filtersQs}">${icon('file-spreadsheet')}تصدير Excel</a>
        <a class="btn btn-outline" href="#/print/report/${tab}${filtersQs}" target="_blank" rel="noopener">${icon('printer')}طباعة / PDF</a>
        ${can('reports.view') ? html`<a class="btn btn-ghost" href="demo-data/reports/requests/export.xlsx${filtersQs}">${icon('sheet')}كشف الطلبات التفصيلي</a>` : ''}
      </div>
    </div>
    <div class="quick" style="padding:0 0 12px" role="tablist">
      ${allowed.map((k) => html`<button role="tab" aria-selected="${k === tab}" aria-pressed="${k === tab}" data-tab="${k}">${TABS[k]}</button>`)}
    </div>
    <section class="panel">
      <form class="filters" id="rf">
        ${tab !== 'inventory' ? html`
        <div><label class="small muted" for="r-e" style="display:block">الفرع</label><select class="select" id="r-e" name="entity_id">${opt('', 'الكل', f.entity_id)}${meta.entities.map((e) => opt(e.id, e.name, f.entity_id))}</select></div>
        <div><label class="small muted" for="r-g" style="display:block">المهندس</label><select class="select" id="r-g" name="engineer_id">${opt('', 'الكل', f.engineer_id)}${(meta.engineers || []).map((e) => opt(e.id, e.full_name, f.engineer_id))}</select></div>
        <div><label class="small muted" for="r-t" style="display:block">نوع الصيانة</label><select class="select" id="r-t" name="type">${opt('', 'الكل', f.type)}${Object.entries(L.types).map(([k, v]) => opt(k, v, f.type))}</select></div>
        <div><label class="small muted" for="r-s" style="display:block">حالة الطلب</label><select class="select" id="r-s" name="status">${opt('', 'الكل', f.status)}${opt('open', 'المفتوحة', f.status)}${Object.entries(L.statuses).map(([k, v]) => opt(k, v, f.status))}</select></div>` : ''}
        <div><label class="small muted" for="r-f" style="display:block">من تاريخ</label><input class="input" type="date" id="r-f" name="from" value="${f.from}"></div>
        <div><label class="small muted" for="r-to" style="display:block">إلى تاريخ</label><input class="input" type="date" id="r-to" name="to" value="${f.to}"></div>
      </form>
      <div class="panel-body" id="rbody"><div class="skeleton" style="height:300px"></div></div>
    </section>
  `);

  el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/reports${qs({ ...f, tab: b.dataset.tab })}`; }));
  el.querySelector('#rf').addEventListener('change', (e) => {
    const p = Object.fromEntries(new FormData(e.currentTarget).entries());
    location.hash = `#/reports${qs({ ...p, tab })}`;
  });

  const data = await api.get(`/api/reports/${tab}${filtersQs}`);
  if (!ctx.isCurrent()) return;
  mount(el.querySelector('#rbody'), renderReport(tab, data, { charts: true }));
  drawCharts(tab, data);
}

export function renderReport(tab, d, { charts = false } = {}) {
  if (tab === 'branches') {
    const t = d.rows.reduce((a, r) => ({ total: a.total + r.total, closed: a.closed + r.closed, open: a.open + r.open, overdue: a.overdue + r.overdue, late: a.late + r.late, cost: a.cost + r.total_cost }), { total: 0, closed: 0, open: 0, overdue: 0, late: 0, cost: 0 });
    return html`<div class="stack">
      <div class="table-wrap"><table class="table">
        <thead><tr><th>الفرع / الجهة</th><th class="t-num">عدد الطلبات</th><th class="t-num">المنجزة</th><th class="t-num">المفتوحة</th><th class="t-num">المتأخرة حاليًا</th><th class="t-num">تأخرت عن موعدها</th><th class="t-num">إجمالي التكاليف</th><th>الأعطال الأكثر تكرارًا</th></tr></thead>
        <tbody>${d.rows.map((r) => html`<tr><td>${r.name}</td><td class="t-num num">${r.total}</td><td class="t-num num">${r.closed}</td><td class="t-num num">${r.open}</td>
          <td class="t-num num" style="${r.overdue ? 'color:var(--danger);font-weight:700' : ''}">${r.overdue}</td><td class="t-num num">${r.late}</td><td class="t-num">${money(r.total_cost)}</td><td class="small">${r.top_faults || '—'}</td></tr>`)}</tbody>
        <tfoot><tr><td>الإجمالي</td><td class="t-num num">${t.total}</td><td class="t-num num">${t.closed}</td><td class="t-num num">${t.open}</td><td class="t-num num">${t.overdue}</td><td class="t-num num">${t.late}</td><td class="t-num">${money(t.cost)}</td><td></td></tr></tfoot>
      </table></div>
      <div class="grid grid-2">
        <div><h3 style="margin-bottom:10px">الأعطال الأكثر تكرارًا</h3>
          ${d.top_faults.length ? html`<table class="table"><thead><tr><th>تصنيف العطل</th><th class="t-num">عدد الطلبات</th></tr></thead><tbody>${d.top_faults.map((x) => html`<tr><td>${x.name}</td><td class="t-num num">${x.count}</td></tr>`)}</tbody></table>` : html`<p class="muted">لا توجد بيانات.</p>`}</div>
        ${charts ? html`<div><h3 style="margin-bottom:10px">الطلبات المنجزة والمفتوحة لكل فرع</h3><div class="chart-box" style="height:320px"><canvas id="rc1" role="img" aria-label="رسم الطلبات لكل فرع"></canvas></div></div>` : ''}
      </div></div>`;
  }
  if (tab === 'engineers') {
    return html`<div class="stack"><div class="table-wrap"><table class="table">
      <thead><tr><th>المهندس</th><th>التخصص</th><th class="t-num">المهام المسندة</th><th class="t-num">المنجزة</th><th class="t-num">قيد المراجعة</th><th class="t-num">المتأخرة حاليًا</th><th class="t-num">تأخرت عن موعدها</th><th class="t-num">متوسط مدة التنفيذ</th><th class="t-num">نسبة الإنجاز</th><th class="t-num">إجمالي تكاليف أعماله</th></tr></thead>
      <tbody>${d.rows.length ? d.rows.map((r) => html`<tr><td>${r.name}</td><td>${r.specialty || '—'}</td><td class="t-num num">${r.assigned}</td><td class="t-num num">${r.closed}</td><td class="t-num num">${r.in_review}</td>
        <td class="t-num num" style="${r.overdue ? 'color:var(--danger);font-weight:700' : ''}">${r.overdue}</td><td class="t-num num">${r.late}</td>
        <td class="t-num">${r.avg_days == null ? '—' : html`<span class="num">${r.avg_days}</span> يوم`}</td><td class="t-num num">${r.completion_rate}%</td><td class="t-num">${money(r.total_cost)}</td></tr>`)
    : html`<tr><td colspan="10">${emptyState('لا يوجد مهندسون', '')}</td></tr>`}</tbody></table></div>
      <p class="small muted">متوسط مدة التنفيذ: من تاريخ الإسناد حتى إرسال الطلب للمراجعة.</p>
      ${charts && d.rows.length ? html`<div><h3 style="margin-bottom:10px">المهام المنجزة والمتأخرة</h3><div class="chart-box" style="height:${Math.max(200, d.rows.length * 44)}px"><canvas id="rc1" role="img" aria-label="رسم مهام المهندسين"></canvas></div></div>` : ''}
    </div>`;
  }
  if (tab === 'costs') {
    const t = d.totals;
    const line = (l, v) => html`<tr><td>${l}</td><td class="t-num">${money(v)}</td><td class="t-num num">${t.total ? Math.round((v / t.total) * 100) : 0}%</td></tr>`;
    return html`<div class="stack">
      <div class="grid grid-2">
        <div><h3 style="margin-bottom:10px">إجمالي مصروفات الصيانة</h3><table class="table">
          <thead><tr><th>البند</th><th class="t-num">القيمة</th><th class="t-num">النسبة</th></tr></thead>
          <tbody>${line('قطع الغيار', t.parts)}${line('المشتريات الخارجية', t.external_purchases)}${line('الورش والإصلاحات الخارجية', t.workshop)}${line('العمالة', t.labor)}${line('مصروفات أخرى', t.other)}</tbody>
          <tfoot><tr><td>الإجمالي (${fmtNum(t.requests)} طلب)</td><td class="t-num">${money(t.total)}</td><td class="t-num">100%</td></tr></tfoot></table>
          <p class="small muted" style="margin-top:8px">إجمالي الفواتير المرفقة: ${money(d.invoices.amount)} (${fmtNum(d.invoices.count)} فاتورة)</p></div>
        <div><h3 style="margin-bottom:10px">حسب نوع الصيانة</h3><table class="table"><thead><tr><th>النوع</th><th class="t-num">الطلبات</th><th class="t-num">التكلفة</th></tr></thead>
          <tbody>${d.by_type.map((x) => html`<tr><td>${x.name}</td><td class="t-num num">${x.requests}</td><td class="t-num">${money(x.total)}</td></tr>`)}</tbody></table></div>
      </div>
      <div class="grid grid-2">
        <div><h3 style="margin-bottom:10px">حسب الفرع</h3><table class="table"><thead><tr><th>الفرع</th><th class="t-num">الطلبات</th><th class="t-num">التكلفة</th></tr></thead>
          <tbody>${d.by_entity.length ? d.by_entity.map((x) => html`<tr><td>${x.name}</td><td class="t-num num">${x.requests}</td><td class="t-num">${money(x.total)}</td></tr>`) : html`<tr><td colspan="3" class="muted">لا توجد بيانات</td></tr>`}</tbody></table></div>
        <div><h3 style="margin-bottom:10px">مقارنة المصروفات بين الأشهر</h3><table class="table"><thead><tr><th>الشهر</th><th class="t-num">الطلبات</th><th class="t-num">قطع الغيار</th><th class="t-num">الإجمالي</th></tr></thead>
          <tbody>${d.monthly.length ? d.monthly.map((x) => html`<tr><td class="num">${x.month}</td><td class="t-num num">${x.requests}</td><td class="t-num">${money(x.parts)}</td><td class="t-num">${money(x.total)}</td></tr>`) : html`<tr><td colspan="4" class="muted">لا توجد بيانات</td></tr>`}</tbody></table></div>
      </div>
      ${charts ? html`<div class="grid grid-2"><div class="chart-box"><canvas id="rc1" role="img" aria-label="رسم المصروفات الشهرية"></canvas></div><div class="chart-box"><canvas id="rc2" role="img" aria-label="رسم تكاليف الفروع"></canvas></div></div>` : ''}
    </div>`;
  }
  // inventory
  const t = d.totals;
  const mv = { opening: 'رصيد افتتاحي', purchase: 'شراء', issue: 'صرف', return: 'إرجاع', adjust: 'تسوية جرد' };
  return html`<div class="stack">
    <div class="kpis"><div class="kpi"><span class="kpi-label">الأصناف المتوفرة</span><span class="kpi-value num">${fmtNum(t.items)}</span></div>
      <div class="kpi ${t.low ? 'is-warn' : ''}"><span class="kpi-label">منخفضة الكمية</span><span class="kpi-value num">${fmtNum(t.low)}</span></div>
      <div class="kpi"><span class="kpi-label">إجمالي قيمة المخزون</span><span class="kpi-value" style="font-size:22px">${money(t.value)}</span></div>
      <div class="kpi"><span class="kpi-label">كميات مضافة / مصروفة في الفترة</span><span class="kpi-value num" style="font-size:22px">${fmtNum(t.added)} / ${fmtNum(t.issued)}</span></div></div>
    <div class="grid grid-2">
      <div><h3 style="margin-bottom:10px">الأصناف منخفضة الكمية</h3>${d.low.length ? html`<table class="table"><thead><tr><th>الصنف</th><th class="t-num">المتوفر</th><th class="t-num">الحد الأدنى</th></tr></thead>
        <tbody>${d.low.map((i) => html`<tr><td>${i.name} <span class="small muted num">${i.sku}</span></td><td class="t-num num" style="color:var(--danger);font-weight:700">${fmtNum(i.qty)}</td><td class="t-num num">${fmtNum(i.min_qty)}</td></tr>`)}</tbody></table>` : html`<p class="muted">لا توجد أصناف منخفضة.</p>`}</div>
      <div><h3 style="margin-bottom:10px">الأصناف الأكثر استهلاكًا</h3>${d.consumed.length ? html`<table class="table"><thead><tr><th>الصنف</th><th class="t-num">الكمية المستهلكة</th><th class="t-num">القيمة</th></tr></thead>
        <tbody>${d.consumed.map((i) => html`<tr><td>${i.name}</td><td class="t-num"><span class="num">${fmtNum(i.consumed)}</span> ${i.unit}</td><td class="t-num">${money(i.value)}</td></tr>`)}</tbody></table>` : html`<p class="muted">لا يوجد استهلاك في الفترة.</p>`}</div>
    </div>
    <div><h3 style="margin-bottom:10px">الأصناف المتوفرة</h3><div class="table-wrap"><table class="table"><thead><tr><th>رقم الصنف</th><th>الصنف</th><th>التصنيف</th><th class="t-num">الكمية</th><th class="t-num">سعر الوحدة</th><th class="t-num">القيمة</th><th>موقع التخزين</th></tr></thead>
      <tbody>${d.items.map((i) => html`<tr><td class="num">${i.sku}</td><td>${i.name}</td><td>${i.category || '—'}</td><td class="t-num"><span class="num">${fmtNum(i.qty)}</span> ${i.unit}</td><td class="t-num">${money(i.unit_price)}</td><td class="t-num">${money(i.value)}</td><td>${i.location || '—'}</td></tr>`)}</tbody>
      <tfoot><tr><td colspan="5">الإجمالي</td><td class="t-num">${money(t.value)}</td><td></td></tr></tfoot></table></div></div>
    <div><h3 style="margin-bottom:10px">حركة الصرف والإضافة</h3><div class="table-wrap"><table class="table"><thead><tr><th>التاريخ</th><th>الحركة</th><th>الصنف</th><th class="t-num">الكمية</th><th class="t-num">الرصيد بعدها</th><th>طلب الصيانة</th><th>المستخدم</th></tr></thead>
      <tbody>${d.movements.slice(0, 200).map((m) => html`<tr><td class="nowrap small num">${m.created_at.slice(0, 10)}</td><td>${mv[m.type]}</td><td>${m.item_name}</td><td class="t-num num">${fmtNum(m.qty)}</td><td class="t-num num">${m.balance_after ?? '—'}</td><td class="num">${m.request_number || '—'}</td><td>${m.user_name || '—'}</td></tr>`)}</tbody></table></div></div>
  </div>`;
}

export function drawCharts(tab, d) {
  if (tab === 'branches') {
    const rows = d.rows.filter((r) => r.total);
    makeChart('rc1', { type: 'bar', data: { labels: rows.map((r) => r.name), datasets: [
      { label: 'منجزة', data: rows.map((r) => r.closed), backgroundColor: '#157347', stack: 's' },
      { label: 'مفتوحة', data: rows.map((r) => r.open), backgroundColor: PALETTE[1], stack: 's' },
    ] }, options: { indexAxis: 'y', scales: { x: { stacked: true, ticks: { precision: 0 } }, y: { stacked: true } } } }, rows.length);
  }
  if (tab === 'engineers') {
    makeChart('rc1', { type: 'bar', data: { labels: d.rows.map((r) => r.name), datasets: [
      { label: 'منجزة', data: d.rows.map((r) => r.closed), backgroundColor: '#157347' },
      { label: 'متأخرة حاليًا', data: d.rows.map((r) => r.overdue), backgroundColor: '#B42318' },
      { label: 'مسندة', data: d.rows.map((r) => r.assigned), backgroundColor: PALETTE[0] },
    ] }, options: { indexAxis: 'y', scales: { x: { ticks: { precision: 0 } } } } }, d.rows.length);
  }
  if (tab === 'costs') {
    makeChart('rc1', { type: 'bar', money: true, data: { labels: d.monthly.map((m) => m.month), datasets: [{ label: 'إجمالي المصروفات', data: d.monthly.map((m) => m.total), backgroundColor: PALETTE[0] }] },
      options: { plugins: { legend: { display: false }, title: { display: true, text: 'المصروفات الشهرية' } } } }, d.monthly.length);
    makeChart('rc2', { type: 'bar', money: true, data: { labels: d.by_entity.map((m) => m.name), datasets: [{ label: 'التكلفة', data: d.by_entity.map((m) => m.total), backgroundColor: PALETTE[1] }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false }, title: { display: true, text: 'تكاليف الفروع' } } } }, d.by_entity.length);
  }
}
