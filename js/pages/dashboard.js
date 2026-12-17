import { api } from '../api.js';
import {
  html, icon, mount, fmtNum, money, statusBadge, priorityTag, lateTag, fmtDate, emptyState, CURRENCY,
} from '../ui.js';
import { makeChart, PALETTE } from '../charts.js';

export async function render(ctx) {
  const { el, me, meta, can } = ctx;
  const d = await api.get('/api/dashboard');
  if (!ctx.isCurrent()) return;
  const L = meta.labels;
  const c = d.counts;

  const kpi = (label, value, href, cls = '', dot = '') => html`
    <a class="kpi ${cls}" href="${href}">
      <span class="kpi-label">${dot ? html`<span class="dot" style="background:${dot}"></span>` : ''}${label}</span>
      <span class="kpi-value num">${value}</span>
    </a>`;

  const scope = me.role === 'engineer' ? 'المهام المسندة إليك'
    : (can('requests.view_all') ? 'جميع الفروع والجهات' : `طلبات ${me.entity?.name || ''}`);

  const maxEntity = Math.max(1, ...d.by_entity.map((x) => x.total));

  mount(el, html`
    <div class="page-head">
      <div><h1>مرحبًا، ${me.full_name}</h1><p>${me.role_label} — ${scope}</p></div>
      <div class="page-actions">
        ${can('requests.create') ? html`<a class="btn btn-primary" href="#/requests/new">${icon('circle-plus')}رفع طلب صيانة</a>` : ''}
        ${can('reports.view') ? html`<a class="btn btn-outline" href="#/reports">${icon('chart-column')}التقارير</a>` : ''}
      </div>
    </div>

    <section class="stack">
      <h2 class="sr-only">ملخص الطلبات</h2>
      <div class="kpis">
        ${kpi('إجمالي الطلبات', fmtNum(c.total), '#/requests')}
        ${kpi('طلبات جديدة', fmtNum(c.new), '#/requests?status=new', '', '#1D5BBF')}
        ${kpi('قيد التنفيذ', fmtNum(c.in_progress), '#/requests?status=in_progress', '', '#174EA6')}
        ${kpi('بانتظار المراجعة والاعتماد', fmtNum(c.waiting_approval), '#/requests?status=waiting_approval', c.waiting_approval ? 'is-warn' : '', '#8A5A00')}
        ${kpi('مغلقة ومعتمدة', fmtNum(c.closed), '#/requests?status=closed', '', '#157347')}
        ${kpi('متأخرة', fmtNum(c.overdue), '#/requests?overdue=1', c.overdue ? 'is-alert' : '', '#B42318')}
        ${kpi('عاجلة مفتوحة', fmtNum(c.urgent), '#/requests?priority=urgent&status=open', c.urgent ? 'is-alert' : '', '#B42318')}
      </div>
      ${d.costs || d.inventory ? html`<div class="kpis kpis-secondary">
        ${d.costs ? kpi(`إجمالي تكاليف الصيانة (${CURRENCY})`, fmtNum(Math.round(d.costs.totals.total)), '#/reports?tab=costs') : ''}
        ${d.inventory ? kpi('أصناف منخفضة المخزون', fmtNum(d.inventory.low), '#/inventory?low=1', d.inventory.low ? 'is-warn' : '') : ''}
      </div>` : ''}

      <div class="grid grid-2">
        <section class="panel">
          <div class="panel-head"><h2>${me.role === 'engineer' ? 'مهامك الحالية' : can('requests.assign') || can('requests.approve') ? 'بحاجة إلى إجرائك' : 'آخر التحديثات'}</h2>
            <a class="btn btn-ghost btn-s" href="#/requests">عرض الكل</a></div>
          ${d.my_queue.length ? html`<ul class="queue">${d.my_queue.map((r) => html`
            <li><a href="#/requests/${r.id}">
              <span class="req-num">${r.number}</span>
              <span class="small muted">${r.entity_name}</span>
              <span style="display:flex;gap:8px;align-items:center">${r.overdue ? lateTag() : priorityTag(r.priority, L.priorities)}${statusBadge(r.status, L.statuses)}</span>
              <span class="desc">${r.description}</span>
            </a></li>`)}</ul>`
    : emptyState('لا توجد طلبات تنتظرك', 'كل شيء محدّث الآن.')}
        </section>

        <section class="panel">
          <div class="panel-head"><h2>الطلبات حسب الفرع</h2></div>
          <div class="panel-body">
            ${d.by_entity.length ? html`<div class="bars">${d.by_entity.map((x) => html`
              <a class="bar-row" href="#/requests?entity_id=${x.id}" style="color:inherit;text-decoration:none">
                <span>${x.name}</span>
                <span class="bar-track" role="img" aria-label="${x.total} طلب"><span class="bar-fill" style="width:${(x.total / maxEntity) * 100}%"></span></span>
                <span class="num small">${x.total} <span class="muted">(${x.open || 0} مفتوح)</span></span>
              </a>`)}</div>` : emptyState('لا توجد طلبات بعد', 'ستظهر هنا أعداد الطلبات لكل فرع.')}
          </div>
        </section>
      </div>

      ${d.engineers ? html`
      <section class="panel">
        <div class="panel-head"><h2>مهام المهندسين وأداؤهم</h2><a class="btn btn-ghost btn-s" href="#/engineers">إدارة المهندسين</a></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>المهندس</th><th class="t-num">مهام مفتوحة</th><th class="t-num">متأخرة</th><th class="t-num">منجزة</th><th>نسبة الإنجاز</th></tr></thead>
          <tbody>${d.engineers.length ? d.engineers.map((x) => html`<tr>
            <td><a href="#/requests?engineer_id=${x.id}">${x.name}</a></td>
            <td class="t-num num">${x.open}</td>
            <td class="t-num num" style="${x.overdue ? 'color:var(--danger);font-weight:700' : ''}">${x.overdue}</td>
            <td class="t-num num">${x.closed}</td>
            <td style="min-width:160px"><div style="display:flex;gap:8px;align-items:center"><span class="bar-track" style="flex:1"><span class="bar-fill" style="width:${x.completion_rate}%;background:var(--ok)"></span></span><span class="num small">${x.completion_rate}%</span></div></td>
          </tr>`) : html`<tr><td colspan="5">${emptyState('لا يوجد مهندسون', 'أضف حسابات المهندسين من صفحة المستخدمين.')}</td></tr>`}</tbody>
        </table></div>
      </section>` : ''}

      ${d.costs ? html`
      <div class="grid grid-2">
        <section class="panel"><div class="panel-head"><h2>تكاليف الصيانة الشهرية</h2></div>
          <div class="panel-body"><div class="chart-box"><canvas id="ch-monthly" role="img" aria-label="رسم بياني لتكاليف الصيانة حسب الشهر"></canvas></div></div></section>
        <section class="panel"><div class="panel-head"><h2>مقارنة تكاليف الفروع</h2></div>
          <div class="panel-body"><div class="chart-box"><canvas id="ch-branches" role="img" aria-label="رسم بياني لمقارنة تكاليف الفروع"></canvas></div></div></section>
        <section class="panel"><div class="panel-head"><h2>توزيع الطلبات حسب النوع</h2></div>
          <div class="panel-body"><div class="chart-box"><canvas id="ch-types" role="img" aria-label="رسم بياني لتوزيع الطلبات حسب نوع الصيانة"></canvas></div></div></section>
        <section class="panel"><div class="panel-head"><h2>أكثر الأعطال تكرارًا</h2></div>
          <div class="panel-body"><div class="chart-box"><canvas id="ch-faults" role="img" aria-label="رسم بياني لأكثر الأعطال تكرارًا"></canvas></div></div></section>
      </div>
      ${d.engineers?.length ? html`<section class="panel"><div class="panel-head"><h2>نسبة إنجاز المهندسين</h2></div>
        <div class="panel-body"><div class="chart-box" style="height:${Math.max(160, d.engineers.length * 38)}px"><canvas id="ch-eng" role="img" aria-label="رسم بياني لنسبة إنجاز المهندسين"></canvas></div></div></section>` : ''}
      ` : html`
      <section class="panel"><div class="panel-head"><h2>توزيع الطلبات حسب النوع</h2></div>
        <div class="panel-body">${d.by_type.length ? html`<div class="bars">${d.by_type.map((x) => html`<div class="bar-row"><span>${x.name}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${(x.total / Math.max(1, c.total)) * 100}%"></span></span><span class="num small">${x.total}</span></div>`)}</div>`
    : emptyState('لا توجد طلبات بعد', '')}</div></section>`}

      <div class="grid grid-2">
        ${d.inventory ? html`
        <section class="panel">
          <div class="panel-head"><h2>حالة المخزون</h2><a class="btn btn-ghost btn-s" href="#/inventory">المخزون</a></div>
          <div class="panel-body stack">
            <dl class="dl">
              <dt>عدد الأصناف</dt><dd class="num">${fmtNum(d.inventory.items)}</dd>
              <dt>قيمة المخزون</dt><dd>${money(d.inventory.value)}</dd>
              ${d.inventory.pending !== undefined ? html`<dt>صرف بانتظار الاعتماد</dt><dd><a href="#/inventory?tab=pending" class="num">${d.inventory.pending}</a></dd>` : ''}
            </dl>
            ${d.inventory.low_items.length ? html`<div class="callout warn">${icon('triangle-alert')}<div><strong>أصناف وصلت للحد الأدنى:</strong>
              ${d.inventory.low_items.map((i, n) => html`${n ? '، ' : ' '}<a href="#/inventory/${i.id}">${i.name}</a> (<span class="num">${fmtNum(i.qty)}</span> ${i.unit})`)}</div></div>`
      : html`<div class="callout ok">${icon('circle-check')}<span>جميع الأصناف فوق الحد الأدنى.</span></div>`}
          </div>
        </section>` : ''}
        ${d.pm_due ? html`
        <section class="panel">
          <div class="panel-head"><h2>صيانة وقائية مستحقة قريبًا</h2><a class="btn btn-ghost btn-s" href="#/pm">الجدول</a></div>
          ${d.pm_due.length ? html`<ul class="queue">${d.pm_due.map((p) => html`<li><a href="#/pm">
            <strong>${p.asset_name}</strong><span class="small muted">${p.engineer_name || 'بدون مسؤول'}</span>
            <span class="small ${p.next_date < new Date().toISOString().slice(0, 10) ? '' : 'muted'}" style="${p.next_date < new Date().toISOString().slice(0, 10) ? 'color:var(--danger);font-weight:700' : ''}">${fmtDate(p.next_date)}</span>
            <span class="desc">${p.task}</span></a></li>`)}</ul>` : emptyState('لا توجد مواعيد قريبة', 'ستظهر هنا الصيانة الدورية المستحقة.')}
        </section>` : ''}
      </div>
    </section>
  `);

  if (d.costs) {
    const monthName = (m) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { month: 'short', year: '2-digit' }).format(new Date(`${m}-15T12:00:00Z`));
    makeChart('ch-monthly', {
      type: 'bar',
      data: { labels: d.costs.monthly.map((m) => monthName(m.month)), datasets: [
        { label: 'قطع الغيار', data: d.costs.monthly.map((m) => m.parts), backgroundColor: PALETTE[1], stack: 's' },
        { label: 'بنود أخرى', data: d.costs.monthly.map((m) => Math.max(0, m.total - m.parts)), backgroundColor: PALETTE[0], stack: 's' },
      ] },
      options: { scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } },
      money: true,
    }, d.costs.monthly.length);
    const ent = d.costs.by_entity.filter((x) => x.total > 0);
    makeChart('ch-branches', {
      type: 'bar',
      data: { labels: ent.map((x) => x.name), datasets: [{ label: 'إجمالي التكلفة', data: ent.map((x) => x.total), backgroundColor: PALETTE[0] }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false } } },
      money: true,
    }, ent.length);
    makeChart('ch-types', {
      type: 'doughnut',
      data: { labels: d.by_type.map((x) => x.name), datasets: [{ data: d.by_type.map((x) => x.total), backgroundColor: [PALETTE[0], PALETTE[1], PALETTE[2]], borderWidth: 2, borderColor: '#fff' }] },
      options: { cutout: '62%', plugins: { legend: { position: 'bottom' } } },
    }, d.by_type.length);
    makeChart('ch-faults', {
      type: 'bar',
      data: { labels: d.top_faults.map((x) => x.name), datasets: [{ label: 'عدد الطلبات', data: d.top_faults.map((x) => x.count), backgroundColor: PALETTE[2] }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { precision: 0 } } } },
    }, d.top_faults.length);
    if (d.engineers?.length) {
      makeChart('ch-eng', {
        type: 'bar',
        data: { labels: d.engineers.map((x) => x.name), datasets: [{ label: 'نسبة الإنجاز %', data: d.engineers.map((x) => x.completion_rate), backgroundColor: '#157347' }] },
        options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } } },
      }, d.engineers.length);
    }
  }
}
