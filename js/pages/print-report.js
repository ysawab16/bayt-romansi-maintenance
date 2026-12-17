import { api, qs } from '../api.js';
import { html, icon, mount, LOGO, fmtDateTime, fmtDate } from '../ui.js';
import { renderReport, TABS } from './reports.js';

export async function render(ctx) {
  const { el, params, query, meta } = ctx;
  const kind = params.kind;
  if (!TABS[kind]) throw new Error('تقرير غير معروف');
  const data = await api.get(`/api/reports/${kind}${qs(query)}`);
  document.title = TABS[kind];
  const L = meta.labels;
  const filt = [];
  if (query.entity_id) filt.push(`الفرع: ${meta.entities.find((e) => String(e.id) === query.entity_id)?.name}`);
  if (query.engineer_id) filt.push(`المهندس: ${(meta.engineers || []).find((e) => String(e.id) === query.engineer_id)?.full_name}`);
  if (query.type) filt.push(`النوع: ${L.types[query.type]}`);
  if (query.status) filt.push(`الحالة: ${query.status === 'open' ? 'المفتوحة' : L.statuses[query.status]}`);
  if (query.from || query.to) filt.push(`الفترة: ${query.from ? fmtDate(query.from) : 'البداية'} — ${query.to ? fmtDate(query.to) : 'اليوم'}`);

  mount(el, html`
    <div class="no-print" style="display:flex;gap:8px;margin-bottom:16px">
      <button class="btn btn-primary" id="do-print">${icon('printer')}طباعة / حفظ PDF</button>
      <a class="btn btn-outline" href="#/reports${qs({ ...query, tab: kind })}">${icon('arrow-right', 'icon-s')}العودة للتقارير</a>
      <span class="small muted" style="align-self:center">لحفظ PDF: اختر «حفظ بتنسيق PDF» في نافذة الطباعة.</span>
    </div>
    <header class="print-head">
      <div class="brand">${LOGO}<span class="brand-name">البيت الرومانسي<small>إدارة الصيانة</small></span></div>
      <div style="text-align:left"><div style="font-size:18px;font-weight:700">${TABS[kind]}</div><div class="small">${filt.join(' · ') || 'كل البيانات'}</div></div>
    </header>
    ${renderReport(kind, data)}
    <p class="small muted" style="margin-top:14px">استُخرج في ${fmtDateTime(new Date().toISOString())} بواسطة ${ctx.me.full_name}</p>`);
  el.querySelector('#do-print').addEventListener('click', () => window.print());
  api.post(`/api/reports/${kind}/printed`, { filters: query }).catch(() => {});
  setTimeout(() => window.print(), 400);
}
