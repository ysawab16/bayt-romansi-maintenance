import { api } from '../api.js';
import { html, icon, mount, emptyState } from '../ui.js';

export async function render(ctx) {
  const { el, can } = ctx;
  const rows = await api.get('/api/engineers');
  if (!ctx.isCurrent()) return;
  const active = rows.filter((r) => r.active);
  mount(el, html`
    <div class="page-head">
      <div><h1>المهندسون</h1><p>مهام كل مهندس الحالية والمتأخرة والمنجزة. اضغط على العدد لعرض الطلبات.</p></div>
      <div class="page-actions">${can('users.manage') ? html`<a class="btn btn-primary" href="#/users?new=engineer">${icon('user-plus')}إضافة مهندس</a>` : ''}</div>
    </div>
    <section class="panel">
      ${rows.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>المهندس</th><th>التخصص</th><th class="t-num">بانتظار البدء</th><th class="t-num">قيد التنفيذ</th>
          <th class="t-num">بانتظار المراجعة والاعتماد</th><th class="t-num">متأخرة</th><th class="t-num">منجزة</th><th class="t-num">الإجمالي</th></tr></thead>
        <tbody>${rows.map((r) => {
          const link = (q, n, style = '') => (n ? html`<a class="num" href="#/requests?engineer_id=${r.id}${q}" style="${style}">${n}</a>` : html`<span class="muted num">0</span>`);
          return html`<tr>
            <td><strong>${r.full_name}</strong>${r.active ? '' : html` <span class="chip">معطّل</span>`}<div class="small muted ltr">${r.username}</div></td>
            <td>${r.specialty || '—'}${r.phone ? html`<div class="small"><a href="tel:${r.phone}" class="num">${r.phone}</a></div>` : ''}</td>
            <td class="t-num">${link('&status=assigned', r.waiting)}</td>
            <td class="t-num">${link('&status=in_progress', r.in_progress)}</td>
            <td class="t-num">${link('&status=waiting_approval', r.in_review)}</td>
            <td class="t-num">${link('&overdue=1', r.overdue, 'color:var(--danger);font-weight:700')}</td>
            <td class="t-num">${link('&status=closed', r.closed)}</td>
            <td class="t-num">${link('', r.total)}</td>
          </tr>`;
        })}</tbody></table></div>`
    : emptyState('لا يوجد مهندسون بعد', 'أنشئ حسابًا لكل مهندس مع تخصصه لتتمكن من توزيع الطلبات.',
      can('users.manage') ? html`<a class="btn btn-primary" href="#/users?new=engineer">${icon('user-plus')}إضافة مهندس</a>` : '')}
    </section>
    ${active.length ? html`<p class="small muted" style="margin-top:12px">لتوجيه طلب إلى مهندس محدد أو إعادة توزيعه: افتح الطلب ثم اختر «إسناد إلى مهندس» أو «إعادة توزيع الطلب».</p>` : ''}
  `);
}
