import { api } from '../api.js';
import { ACTIONS } from './audit.js';
import {
  html, icon, mount, raw, fmtDateTime, fmtDate, money, statusBadge, priorityTag, lateTag, attachmentThumb, onAction,
  dialog, confirmDialog, toast, busy, formData, fieldError, STATUS_ORDER, typeIcon, todayISO, fmtNum, esc,
} from '../ui.js';

const STEP_LABELS = ['طلب جديد', 'قيد المراجعة', 'تم الإسناد', 'قيد التنفيذ', 'بانتظار المراجعة', 'بانتظار الاعتماد', 'مغلق ومعتمد'];
const MOVE = { issue: 'صرف', return: 'إرجاع' };
const MOVE_STATUS = { pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض' };
const INV_KIND = { purchase: 'فاتورة مشتريات', receipt: 'إيصال', workshop: 'فاتورة ورشة', other: 'أخرى' };

export async function render(ctx) {
  const { el, params, meta, can } = ctx;
  const L = meta.labels;
  const r = await api.get(`/api/requests/${params.id}`);
  if (!ctx.isCurrent()) return;
  const A = r.actions;

  const byKind = (k) => r.attachments.filter((a) => a.kind === k);
  const stepIndex = r.status === 'returned' ? 3 : STATUS_ORDER.indexOf(r.status);
  const lastReturn = [...r.history].reverse().find((h) => h.to_status === 'returned');
  const invoiceTotal = (r.invoices || []).reduce((s, i) => s + i.amount, 0);

  /* ---------- next action panel ---------- */
  const actionBtns = [];
  if (A.start_review) actionBtns.push(html`<button class="btn btn-outline" data-action="start_review">${icon('eye')}بدء المراجعة</button>`);
  if (A.assign) actionBtns.push(html`<button class="btn btn-primary" data-action="assign">${icon('user-check')}${r.engineer ? 'إعادة توزيع الطلب' : 'إسناد إلى مهندس'}</button>`);
  if (A.start_work) actionBtns.push(html`<button class="btn btn-primary" data-action="start_work">${icon('play', 'flip-rtl')}${r.status === 'returned' ? 'استئناف العمل' : 'بدء التنفيذ'}</button>`);
  if (A.submit) actionBtns.push(html`<button class="btn btn-primary" data-action="submit">${icon('send', 'flip-rtl')}إرسال للمراجعة</button>`);
  if (A.forward) actionBtns.push(html`<button class="btn btn-primary" data-action="forward">${icon('arrow-up-left')}إحالة لمدير النظام للاعتماد</button>`);
  if (A.approve) actionBtns.push(html`<button class="btn btn-ok" data-action="approve">${icon('badge-check')}اعتماد الإغلاق النهائي</button>`);
  if (A.return) actionBtns.push(html`<button class="btn btn-outline" data-action="return" style="color:var(--danger)">${icon('undo-2')}إعادة للمهندس لاستكمال العمل</button>`);

  const nextHint = {
    new: 'بانتظار مراجعة مدير الصيانة وإسناده لمهندس.',
    under_review: 'يراجعه مدير الصيانة الآن تمهيدًا لإسناده.',
    assigned: `أُسند إلى ${r.engineer?.full_name || 'مهندس'} وبانتظار بدء التنفيذ.`,
    in_progress: 'المهندس يعمل على الطلب. عند الانتهاء يكتب التقرير ويرفق صورة بعد الصيانة ثم يرسله للمراجعة.',
    pending_review: 'أنهى المهندس العمل. يراجع مدير الصيانة الأعمال والمرفقات ثم يحيله لمدير النظام أو يعيده.',
    pending_approval: 'بانتظار اعتماد مدير النظام للإغلاق النهائي.',
    returned: 'أُعيد للمهندس لاستكمال النواقص.',
    closed: 'تم اعتماد الإغلاق النهائي.',
  }[r.status];

  mount(el, html`
    <a class="crumb" href="#/requests">${icon('arrow-right', 'icon-s')}طلبات الصيانة</a>
    <div class="page-head">
      <div>
        <h1 style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span class="num">${r.number}</span>${statusBadge(r.status, L.statuses)}</h1>
        <p style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
          <span>${r.entity.name}</span><span style="display:inline-flex;gap:6px;align-items:center">${icon(typeIcon(r.type), 'icon-s')}${r.labels.type}</span>
          ${priorityTag(r.priority, L.priorities)}${r.overdue ? lateTag() : ''}
        </p>
      </div>
      <div class="page-actions">
        <a class="btn btn-outline" href="#/print/request/${r.id}" target="_blank" rel="noopener">${icon('printer')}طباعة الطلب</a>
        ${A.delete ? html`<button class="btn btn-ghost" data-action="delete" style="color:var(--danger)">${icon('trash-2')}حذف</button>` : ''}
      </div>
    </div>

    <section class="panel" style="margin-bottom:16px" aria-label="مراحل الطلب">
      <ol class="track ${r.status === 'closed' ? 'is-closed' : ''} ${r.status === 'returned' ? 'is-returned' : ''}">
        ${STEP_LABELS.map((label, i) => html`<li class="${i < stepIndex || r.status === 'closed' ? 'done' : ''} ${i === stepIndex && r.status !== 'closed' ? 'current' : ''}"
          ${i === stepIndex ? raw('aria-current="step"') : ''}>${i === 3 && r.status === 'returned' ? 'معاد للمهندس' : label}</li>`)}
      </ol>
      ${r.status === 'closed' ? html`<div class="seal">
        <span class="seal-ring">${icon('badge-check')}</span>
        <div><strong>مغلق ومعتمد نهائيًا</strong><br><span class="small">اعتمده ${r.approved_by_name} — ${fmtDateTime(r.approved_at)}</span></div></div>`
    : r.status === 'returned' && lastReturn ? html`<div class="returned-note"><strong>سبب الإعادة:</strong> ${lastReturn.note || '—'} <span class="muted">(${lastReturn.user_name}، ${fmtDateTime(lastReturn.created_at)})</span></div>` : ''}
    </section>

    <div class="detail-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>بيانات الطلب</h2></div>
          <div class="panel-body stack">
            <dl class="dl">
              <dt>الفرع / الجهة</dt><dd>${r.entity.name}</dd>
              <dt>مقدم الطلب</dt><dd>${r.requester_name}</dd>
              <dt>نوع الصيانة</dt><dd>${r.labels.type}</dd>
              <dt>تصنيف العطل</dt><dd>${r.category?.name || '—'}</dd>
              <dt>المعدة / الموقع</dt><dd>${r.asset || '—'}</dd>
              <dt>تاريخ ووقت الطلب</dt><dd>${fmtDateTime(r.created_at)}</dd>
              <dt>موعد الإنجاز المستهدف</dt><dd>${fmtDateTime(r.due_at)} ${r.overdue ? lateTag() : ''}</dd>
            </dl>
            <div><h3 class="small muted" style="margin-bottom:6px;font-weight:600">وصف المشكلة</h3><p class="report-text">${r.description}</p></div>
            ${r.notes ? html`<div><h3 class="small muted" style="margin-bottom:6px;font-weight:600">ملاحظات إضافية</h3><p>${r.notes}</p></div>` : ''}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>صور العطل</h2>
            ${A.upload_fault ? html`<button class="btn btn-outline btn-s" data-action="upload" data-kind="fault">${icon('image-plus', 'icon-s')}إضافة صور</button>` : ''}</div>
          <div class="panel-body">${byKind('fault').length ? html`<div class="thumbs">${byKind('fault').map((a) => attachmentThumb(a, { removable: canRemove(a) }))}</div>`
    : html`<p class="muted">لم تُرفق صور للعطل.</p>`}</div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>تنفيذ الصيانة</h2></div>
          <div class="panel-body stack">
            <div>
              <h3 class="small muted" style="margin-bottom:6px;font-weight:600">تقرير الأعمال المنفذة</h3>
              ${A.write_report ? html`
                <textarea class="textarea" id="work_report" aria-label="تقرير الأعمال المنفذة" placeholder="ما الذي تم فحصه وإصلاحه؟ وما القطع المستبدلة؟">${r.work_report || ''}</textarea>
                <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-outline btn-s" data-action="save_report">${icon('save', 'icon-s')}حفظ مسودة التقرير</button></div>`
    : r.work_report ? html`<p class="report-text">${r.work_report}</p>` : html`<p class="muted">لم يُكتب التقرير بعد.</p>`}
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <h3 class="small muted" style="font-weight:600">صور ما بعد الصيانة</h3>
                ${A.upload_after ? html`<button class="btn btn-outline btn-s" data-action="upload" data-kind="after">${icon('camera', 'icon-s')}إرفاق صورة</button>` : ''}
              </div>
              ${byKind('after').length ? html`<div class="thumbs">${byKind('after').map((a) => attachmentThumb(a, { removable: canRemove(a) }))}</div>` : html`<p class="muted">لا توجد صور بعد.</p>`}
            </div>
            ${byKind('receipt').length || byKind('other').length || byKind('invoice').length ? html`<div>
              <h3 class="small muted" style="margin-bottom:8px;font-weight:600">مرفقات أخرى وفواتير</h3>
              <div class="thumbs">${[...byKind('invoice'), ...byKind('receipt'), ...byKind('other')].map((a) => attachmentThumb(a, { removable: a.kind !== 'invoice' && canRemove(a) }))}</div></div>` : ''}
            ${A.upload_after || A.manage_invoices ? html`<div><button class="btn btn-ghost btn-s" data-action="upload" data-kind="other">${icon('paperclip', 'icon-s')}إرفاق ملف آخر</button></div>` : ''}
          </div>
        </section>

        ${r.parts ? html`
        <section class="panel">
          <div class="panel-head"><h2>قطع الغيار المستخدمة</h2>
            ${A.record_parts ? html`<span style="display:flex;gap:6px">
              <button class="btn btn-outline btn-s" data-action="parts" data-type="issue">${icon('package-minus', 'icon-s')}صرف قطعة</button>
              ${r.parts.some((p) => p.type === 'issue' && p.status === 'approved') ? html`<button class="btn btn-ghost btn-s" data-action="parts" data-type="return">${icon('package-plus', 'icon-s')}إرجاع للمخزون</button>` : ''}
            </span>` : ''}</div>
          ${r.parts.length ? html`<div class="table-wrap"><table class="table">
            <thead><tr><th>القطعة</th><th>الحركة</th><th class="t-num">الكمية</th><th class="t-num">سعر الوحدة</th><th class="t-num">الإجمالي</th><th>الحالة</th>${can('inventory.approve_issue') ? html`<th></th>` : ''}</tr></thead>
            <tbody>${r.parts.map((p) => html`<tr>
              <td><strong>${p.item_name}</strong><div class="small muted num">${p.sku}</div></td>
              <td>${MOVE[p.type]}</td>
              <td class="t-num"><span class="num">${fmtNum(p.qty)}</span> ${p.unit}</td>
              <td class="t-num">${money(p.unit_price)}</td>
              <td class="t-num">${money((p.type === 'return' ? -1 : 1) * p.qty * p.unit_price)}</td>
              <td><span class="badge ${p.status === 'approved' ? 'st-closed' : p.status === 'pending' ? 'st-pending_review' : 'st-returned'}">${MOVE_STATUS[p.status]}</span>
                <div class="small muted">${p.created_by_name}${p.decided_by_name ? ` ← ${p.decided_by_name}` : ''}</div></td>
              ${can('inventory.approve_issue') ? html`<td class="nowrap">${p.status === 'pending' ? html`
                <button class="btn btn-ok btn-s" data-action="decide" data-id="${p.id}" data-decision="approve">اعتماد الصرف</button>
                <button class="btn btn-ghost btn-s" data-action="decide" data-id="${p.id}" data-decision="reject">رفض</button>` : ''}</td>` : ''}
            </tr>`)}</tbody></table></div>
            <p class="small muted" style="padding:10px 18px">تُخصم الكمية من المخزون تلقائيًا عند اعتماد الصرف، وتدخل قيمتها في تكلفة الطلب.</p>`
      : html`<div class="panel-body"><p class="muted">لم تُسجل قطع غيار لهذا الطلب.</p></div>`}
        </section>

        <section class="panel">
          <div class="panel-head"><h2>الفواتير والإيصالات</h2>
            ${A.manage_invoices ? html`<button class="btn btn-outline btn-s" data-action="invoice">${icon('receipt', 'icon-s')}إضافة فاتورة</button>` : ''}</div>
          ${r.invoices.length ? html`<div class="table-wrap"><table class="table">
            <thead><tr><th>رقم الفاتورة</th><th>النوع</th><th>المورد</th><th>التاريخ</th><th class="t-num">القيمة</th><th>الملف</th>${A.manage_invoices ? html`<th></th>` : ''}</tr></thead>
            <tbody>${r.invoices.map((i) => html`<tr>
              <td class="num">${i.number || '—'}</td><td>${INV_KIND[i.kind]}</td><td>${i.supplier || '—'}</td>
              <td class="nowrap">${fmtDate(i.invoice_date)}</td><td class="t-num">${money(i.amount)}</td>
              <td>${i.attachment_id ? html`<a href="demo-data/files/${i.attachment_id}" target="_blank" rel="noopener">${icon('file-text', 'icon-s')} عرض</a>` : html`<span class="muted">—</span>`}</td>
              ${A.manage_invoices ? html`<td class="nowrap"><button class="btn btn-ghost btn-s" data-action="invoice" data-id="${i.id}" aria-label="تعديل الفاتورة">${icon('pencil', 'icon-s')}</button>
                <button class="btn btn-ghost btn-s" data-action="del-invoice" data-id="${i.id}" aria-label="حذف الفاتورة" style="color:var(--danger)">${icon('trash-2', 'icon-s')}</button></td>` : ''}
            </tr>`)}</tbody>
            <tfoot><tr><td colspan="4">إجمالي الفواتير</td><td class="t-num">${money(invoiceTotal)}</td><td colspan="${A.manage_invoices ? 2 : 1}"></td></tr></tfoot>
          </table></div>` : html`<div class="panel-body"><p class="muted">لا توجد فواتير مرفقة.</p></div>`}
          ${r.status === 'closed' ? html`<p class="small muted" style="padding:10px 18px">${icon('lock', 'icon-s')} الطلب معتمد؛ تعديل الفواتير والتكاليف يتطلب صلاحية خاصة ويُسجَّل في سجل العمليات.</p>` : ''}
        </section>` : ''}
      </div>

      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>الإجراء التالي</h2></div>
          <div class="panel-body stack">
            <p class="small">${nextHint}</p>
            ${actionBtns.length ? html`<div style="display:flex;flex-direction:column;gap:8px">${actionBtns}</div>` : ''}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>المهندس المسؤول</h2></div>
          <div class="panel-body">${r.engineer ? html`<dl class="dl">
              <dt>الاسم</dt><dd>${r.engineer.full_name}</dd>
              <dt>التخصص</dt><dd>${r.engineer.specialty || '—'}</dd>
              ${r.engineer.phone ? html`<dt>الجوال</dt><dd><a href="tel:${r.engineer.phone}" class="num">${r.engineer.phone}</a></dd>` : ''}
              <dt>تاريخ الإسناد</dt><dd>${fmtDateTime(r.assigned_at)}</dd>
              ${r.started_at ? html`<dt>بدء التنفيذ</dt><dd>${fmtDateTime(r.started_at)}</dd>` : ''}
              ${r.submitted_at ? html`<dt>إرسال للمراجعة</dt><dd>${fmtDateTime(r.submitted_at)}</dd>` : ''}
            </dl>` : html`<p class="muted">لم يُسند بعد.</p>`}</div>
        </section>

        ${r.costs ? html`
        <section class="panel">
          <div class="panel-head"><h2>تكاليف الصيانة</h2>
            ${A.edit_costs ? html`<button class="btn btn-ghost btn-s" data-action="costs">${icon('pencil', 'icon-s')}تعديل</button>` : ''}</div>
          <div class="panel-body">
            <div class="cost-lines">
              <div class="row"><span>قطع الغيار <span class="muted small">(تلقائي)</span></span>${money(r.costs.parts)}</div>
              <div class="row"><span>المشتريات الخارجية</span>${money(r.costs.external_purchases)}</div>
              <div class="row"><span>الورش والإصلاحات الخارجية</span>${money(r.costs.workshop)}</div>
              <div class="row"><span>العمالة</span>${money(r.costs.labor)}</div>
              <div class="row"><span>مصروفات أخرى</span>${money(r.costs.other)}</div>
              <div class="row total"><span>إجمالي التكلفة</span>${money(r.costs.total)}</div>
            </div>
            ${r.costs.notes ? html`<p class="small muted" style="margin-top:10px">${r.costs.notes}</p>` : ''}
            <div style="margin-top:12px">${r.costs.approved_at
      ? html`<div class="callout ok">${icon('circle-check')}<span>المصروفات معتمدة — ${fmtDateTime(r.costs.approved_at)}</span></div>`
      : A.approve_costs && r.costs.total > 0 ? html`<button class="btn btn-outline btn-s" data-action="approve-costs">${icon('check', 'icon-s')}اعتماد المصروفات</button>` : ''}</div>
          </div>
        </section>` : ''}

        <section class="panel">
          <div class="panel-head"><h2>بيانات الاعتماد</h2></div>
          <div class="panel-body"><dl class="dl">
            <dt>مراجعة مدير الصيانة</dt><dd>${r.mgr_reviewed_by_name ? html`${r.mgr_reviewed_by_name}<br><span class="small muted">${fmtDateTime(r.mgr_reviewed_at)}</span>` : '—'}</dd>
            <dt>الاعتماد النهائي</dt><dd>${r.approved_by_name ? html`${r.approved_by_name}<br><span class="small muted">${fmtDateTime(r.approved_at)}</span>` : html`<span class="muted">لم يُعتمد بعد</span>`}</dd>
          </dl></div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>سجل الحالة</h2>${can('audit.view') ? html`<button class="btn btn-ghost btn-s" data-action="audit">${icon('history', 'icon-s')}كل العمليات</button>` : ''}</div>
          <div class="panel-body"><ol class="timeline">${[...r.history].reverse().map((h) => html`<li>
            <div>${statusBadge(h.to_status, L.statuses)}</div>
            <div style="margin-top:4px">${h.user_name || ''}${h.note ? html` — <span class="muted">${h.note}</span>` : ''}</div>
            <div class="when">${fmtDateTime(h.created_at)}</div></li>`)}</ol></div>
        </section>
      </aside>
    </div>
  `);

  function canRemove(a) {
    if (['pending_approval', 'closed'].includes(r.status) && !can('records.edit_locked')) return false;
    return a.uploaded_by === ctx.me.id || can('requests.assign');
  }

  const act = async (action, body = {}) => {
    await api.post(`/api/requests/${r.id}/action`, { action, ...body });
  };
  // keep an unsaved work report across the reload that follows an action (e.g. uploading after-photos)
  const keepDraft = async () => {
    const t = el.querySelector('#work_report');
    if (t && t.value !== (r.work_report || '')) await api.put(`/api/requests/${r.id}/report`, { work_report: t.value }).catch(() => {});
  };
  const done = async (msg) => { await keepDraft(); toast(msg, 'success'); ctx.reload(); };

  onAction(el, {
    start_review: (b) => busy(b, async () => { try { await act('start_review'); done('بدأت مراجعة الطلب'); } catch (e) { toast(e.message, 'error'); } }),
    start_work: (b) => busy(b, async () => { try { await act('start_work'); done('بدأ التنفيذ'); } catch (e) { toast(e.message, 'error'); } }),

    async assign() {
      const engineers = (meta.engineers || []).filter((e) => e.active);
      const load = await api.get('/api/engineers').catch(() => []);
      const openOf = Object.fromEntries(load.map((x) => [x.id, x.waiting + x.in_progress]));
      const res = await dialog({
        title: r.engineer ? 'إعادة توزيع الطلب' : 'إسناد الطلب إلى مهندس',
        submitLabel: r.engineer ? 'إعادة التوزيع' : 'إسناد',
        body: html`<div class="form">
          <div class="field"><label for="eng" class="req">المهندس</label>
            <select class="select" id="eng" name="engineer_id" required>
              <option value="">اختر مهندسًا</option>
              ${engineers.map((e) => html`<option value="${e.id}" ${e.id === r.engineer?.id ? html`disabled` : ''}>${e.full_name}${e.specialty ? ` — ${e.specialty}` : ''} (${openOf[e.id] ?? 0} مهام مفتوحة)</option>`)}
            </select>
            ${engineers.length ? '' : html`<span class="field-error">لا يوجد مهندسون نشطون. أضفهم من صفحة المستخدمين.</span>`}</div>
          <div class="field"><label for="due">موعد الإنجاز المطلوب</label>
            <input class="input" type="date" id="due" name="due_date" min="${todayISO()}" value="${r.due_at ? new Date(new Date(r.due_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10) : ''}">
            <span class="hint">يُحسب تلقائيًا من درجة الأولوية، ويمكنك تعديله.</span></div>
          <div class="field"><label for="note">ملاحظة للمهندس</label><textarea class="textarea" id="note" name="note" style="min-height:80px"></textarea></div>
        </div>`,
        async onSubmit(form) {
          if (!form.engineer_id.value) { fieldError(form.engineer_id, 'اختر المهندس'); return false; }
          await act('assign', formData(form));
          return true;
        },
      });
      if (res) done('تم إسناد الطلب');
    },

    async submit(b) {
      const report = el.querySelector('#work_report')?.value.trim() || '';
      if (!report) { const t = el.querySelector('#work_report'); fieldError(t, 'اكتب تقريرًا مختصرًا عن الأعمال المنفذة'); t.scrollIntoView({ block: 'center' }); return; }
      if (!byKind('after').length) { toast('أرفق صورة واحدة على الأقل توضح الحالة بعد الصيانة', 'error'); return; }
      const ok = await confirmDialog({ title: 'إرسال الطلب للمراجعة', message: 'سيُرسل التقرير والمرفقات إلى مدير الصيانة للمراجعة. لن تتمكن من التعديل إلا إذا أُعيد إليك.', confirmLabel: 'إرسال' });
      if (!ok) return;
      await busy(b, async () => { try { await act('submit', { work_report: report }); done('أُرسل الطلب للمراجعة'); } catch (e) { toast(e.message, 'error'); } });
    },

    async save_report(b) {
      await busy(b, async () => {
        try { await api.put(`/api/requests/${r.id}/report`, { work_report: el.querySelector('#work_report').value }); toast('تم حفظ المسودة', 'success'); } catch (e) { toast(e.message, 'error'); }
      });
    },

    async forward() {
      const res = await confirmDialog({ title: 'إحالة الطلب لمدير النظام', message: 'راجعت الأعمال المنفذة والمرفقات، وسيُحال الطلب لمدير النظام لاعتماد الإغلاق النهائي.', confirmLabel: 'إحالة للاعتماد', noteLabel: 'ملاحظات المراجعة (اختياري)' });
      if (!res) return;
      try { await act('forward', res); done('أُحيل الطلب لمدير النظام'); } catch (e) { toast(e.message, 'error'); }
    },

    async return() {
      const res = await confirmDialog({ title: 'إعادة الطلب للمهندس', message: 'سيعود الطلب للمهندس لاستكمال العمل. اكتب النواقص المطلوبة بوضوح.', confirmLabel: 'إعادة للمهندس', danger: true, noteLabel: 'سبب الإعادة والنواقص', noteRequired: true });
      if (!res) return;
      try { await act('return', res); done('أُعيد الطلب للمهندس'); } catch (e) { toast(e.message, 'error'); }
    },

    async approve() {
      const res = await confirmDialog({
        title: 'اعتماد الإغلاق النهائي',
        message: raw(`سيُغلق الطلب <strong>${esc(r.number)}</strong> نهائيًا ويُسجَّل اسمك وتاريخ ووقت الاعتماد. بعد ذلك لا يمكن تعديل الفواتير أو التكاليف إلا بصلاحية خاصة.`),
        confirmLabel: 'اعتماد الإغلاق', noteLabel: 'ملاحظة الاعتماد (اختياري)',
      });
      if (!res) return;
      try { await act('approve', res); done('تم اعتماد الإغلاق النهائي'); } catch (e) { toast(e.message, 'error'); }
    },

    async delete() {
      const res = await confirmDialog({ title: 'حذف طلب الصيانة', message: 'سيُخفى الطلب من جميع القوائم ويبقى مسجلًا في سجل العمليات. هذا الإجراء متاح لأصحاب الصلاحية الخاصة فقط.', confirmLabel: 'حذف الطلب', danger: true, noteLabel: 'سبب الحذف', noteRequired: true });
      if (!res) return;
      try { await api.del(`/api/requests/${r.id}`, { reason: res.note }); toast('تم حذف الطلب', 'success'); location.hash = '#/requests'; } catch (e) { toast(e.message, 'error'); }
    },

    async upload(b) {
      const kind = b.dataset.kind;
      const titles = { fault: 'إضافة صور العطل', after: 'إرفاق صور ما بعد الصيانة', other: 'إرفاق ملف' };
      const res = await dialog({
        title: titles[kind],
        submitLabel: 'رفع',
        body: html`<div class="form">
          <label class="drop"><input type="file" name="files" multiple accept="image/*,application/pdf" ${kind !== 'other' ? raw('capture="environment"') : ''}>
            ${icon('upload')}<span><strong>اختر الملفات</strong><br><span class="hint">صور أو PDF، حتى 10 ملفات</span></span></label>
          <div class="thumbs" id="pick"></div>
          ${kind === 'other' ? html`<div class="field"><label for="k">نوع المرفق</label><select class="select" id="k" name="kind"><option value="receipt">إيصال</option><option value="other">مرفق آخر</option></select></div>` : ''}
        </div>`,
        onOpen(d) {
          const inp = d.querySelector('input[type=file]');
          inp.addEventListener('change', () => {
            mount(d.querySelector('#pick'), html`${[...inp.files].map((f) => html`<span class="chip">${f.name}</span>`)}`);
          });
        },
        async onSubmit(form) {
          const inp = form.querySelector('input[type=file]');
          if (!inp.files.length) { fieldError(inp.closest('.drop'), 'اختر ملفًا واحدًا على الأقل'); return false; }
          const fd = new FormData();
          fd.append('kind', kind === 'other' ? form.kind.value : kind);
          [...inp.files].forEach((f) => fd.append('files', f, f.name));
          await api.post(`/api/requests/${r.id}/attachments`, fd);
          return true;
        },
      });
      if (res) done('تم رفع الملفات');
    },

    async 'rm-attachment'(b) {
      const ok = await confirmDialog({ title: 'حذف المرفق', message: 'هل تريد حذف هذا المرفق من الطلب؟ سيُسجَّل الحذف في سجل العمليات.', confirmLabel: 'حذف', danger: true });
      if (!ok) return;
      try { await api.del(`/api/requests/${r.id}/attachments/${b.dataset.id}`); done('تم حذف المرفق'); } catch (e) { toast(e.message, 'error'); }
    },

    async parts(b) {
      const type = b.dataset.type;
      const { rows } = await api.get('/api/inventory/items');
      let items = rows;
      if (type === 'return') {
        const issued = {};
        r.parts.filter((p) => p.status === 'approved').forEach((p) => { issued[p.item_id] = (issued[p.item_id] || 0) + (p.type === 'issue' ? p.qty : -p.qty); });
        items = rows.filter((i) => issued[i.id] > 0).map((i) => ({ ...i, max: issued[i.id] }));
      }
      const autoApprove = can('inventory.approve_issue');
      const res = await dialog({
        title: type === 'issue' ? 'صرف قطعة غيار لهذا الطلب' : 'إرجاع قطعة غير مستخدمة للمخزون',
        submitLabel: type === 'issue' ? (autoApprove ? 'صرف واعتماد' : 'طلب صرف') : 'تسجيل الإرجاع',
        body: html`<div class="form">
          <div class="field"><label for="item" class="req">القطعة</label>
            <select class="select" id="item" name="item_id" required><option value="">اختر القطعة</option>
            ${items.map((i) => html`<option value="${i.id}" data-price="${i.unit_price}" data-unit="${i.unit}" data-qty="${i.max ?? i.qty}">${i.name} — ${i.sku} (${type === 'issue' ? 'المتوفر' : 'المصروف'}: ${fmtNum(i.max ?? i.qty)} ${i.unit})</option>`)}
            </select>${items.length ? '' : html`<span class="hint">${type === 'issue' ? 'لا توجد أصناف في المخزون بعد.' : 'لا توجد قطع مصروفة يمكن إرجاعها.'}</span>`}</div>
          <div class="form-row">
            <div class="field"><label for="qty" class="req">الكمية</label><input class="input" type="number" id="qty" name="qty" min="0.01" step="any" required inputmode="decimal"></div>
            <div class="field"><span class="label">الإجمالي التقديري</span><output id="est" class="input" style="background:var(--surface-2)">—</output></div>
          </div>
          <div class="field"><label for="pn">ملاحظات</label><input class="input" id="pn" name="notes"></div>
          ${type === 'issue' && !autoApprove ? html`<div class="callout info">${icon('info')}<span>سيُرسل طلب الصرف لمسؤول المخزون، وتُخصم الكمية عند اعتماده.</span></div>` : ''}
        </div>`,
        onOpen(d, form) {
          const upd = () => {
            const o = form.item_id.selectedOptions[0];
            const v = Number(form.qty.value) * Number(o?.dataset.price || 0);
            d.querySelector('#est').textContent = o?.value && v ? `${fmtNum(v)} ${meta.settings.currency}` : '—';
          };
          form.item_id.addEventListener('change', upd);
          form.qty.addEventListener('input', upd);
        },
        async onSubmit(form) {
          if (!form.item_id.value) { fieldError(form.item_id, 'اختر القطعة'); return false; }
          const q = Number(form.qty.value);
          const max = Number(form.item_id.selectedOptions[0].dataset.qty);
          if (!(q > 0)) { fieldError(form.qty, 'أدخل كمية صحيحة'); return false; }
          if (q > max) { fieldError(form.qty, `الكمية أكبر من ${type === 'issue' ? 'المتوفر' : 'المصروف'} (${fmtNum(max)})`); return false; }
          return api.post(`/api/requests/${r.id}/parts`, { type, item_id: Number(form.item_id.value), qty: q, notes: form.notes.value });
        },
      });
      if (res) { done(res.status === 'approved' ? 'تم تسجيل الحركة وتحديث المخزون' : 'أُرسل طلب الصرف للاعتماد'); ctx.refreshCounts(); }
    },

    async decide(b) {
      await busy(b, async () => {
        try {
          await api.post(`/api/inventory/movements/${b.dataset.id}/decision`, { decision: b.dataset.decision });
          ctx.refreshCounts();
          done(b.dataset.decision === 'approve' ? 'تم اعتماد الصرف وخصم الكمية' : 'تم رفض طلب الصرف');
        } catch (e) { toast(e.message, 'error'); }
      });
    },

    async costs() {
      const c = r.costs;
      const res = await dialog({
        title: 'تكاليف الصيانة',
        body: html`<div class="form">
          ${r.status === 'closed' ? html`<div class="callout warn">${icon('lock')}<span>الطلب معتمد. سيُسجَّل هذا التعديل في سجل العمليات باسمك.</span></div>` : ''}
          <div class="form-row">
            <div class="field"><label for="c1">تكلفة المشتريات الخارجية</label><input class="input" type="number" min="0" step="0.01" id="c1" name="external_purchases" value="${c.external_purchases}" inputmode="decimal"></div>
            <div class="field"><label for="c2">تكلفة الورش والإصلاحات الخارجية</label><input class="input" type="number" min="0" step="0.01" id="c2" name="workshop" value="${c.workshop}" inputmode="decimal"></div>
            <div class="field"><label for="c3">تكلفة العمالة</label><input class="input" type="number" min="0" step="0.01" id="c3" name="labor" value="${c.labor}" inputmode="decimal"></div>
            <div class="field"><label for="c4">مصروفات أخرى</label><input class="input" type="number" min="0" step="0.01" id="c4" name="other" value="${c.other}" inputmode="decimal"></div>
          </div>
          <div class="field"><label for="c5">ملاحظات</label><input class="input" id="c5" name="notes" value="${c.notes || ''}"></div>
          <div class="cost-lines" style="background:var(--surface-2);padding:12px;border-radius:var(--radius)">
            <div class="row"><span>قطع الغيار (تلقائي من المخزون)</span>${money(c.parts)}</div>
            <div class="row total"><span>الإجمالي</span><output id="ctotal"></output></div>
          </div>
        </div>`,
        onOpen(d, form) {
          const upd = () => {
            const t = c.parts + ['external_purchases', 'workshop', 'labor', 'other'].reduce((s, k) => s + (Number(form[k].value) || 0), 0);
            d.querySelector('#ctotal').innerHTML = String(money(t));
          };
          form.addEventListener('input', upd);
          upd();
        },
        async onSubmit(form) { await api.put(`/api/requests/${r.id}/costs`, formData(form)); return true; },
      });
      if (res) done('تم حفظ التكاليف');
    },

    async 'approve-costs'(b) {
      await busy(b, async () => { try { await api.post(`/api/requests/${r.id}/costs/approve`); done('تم اعتماد المصروفات'); } catch (e) { toast(e.message, 'error'); } });
    },

    async invoice(b) {
      const inv = b.dataset.id ? r.invoices.find((i) => i.id === Number(b.dataset.id)) : null;
      const res = await dialog({
        title: inv ? 'تعديل الفاتورة' : 'إضافة فاتورة أو إيصال',
        body: html`<div class="form">
          ${r.status === 'closed' ? html`<div class="callout warn">${icon('lock')}<span>الطلب معتمد. سيُسجَّل هذا التعديل في سجل العمليات باسمك.</span></div>` : ''}
          <div class="form-row">
            <div class="field"><label for="i1">رقم الفاتورة</label><input class="input" id="i1" name="number" value="${inv?.number || ''}" dir="ltr"></div>
            <div class="field"><label for="i2" class="req">نوع المستند</label><select class="select" id="i2" name="kind">
              ${Object.entries(INV_KIND).map(([k, v]) => html`<option value="${k}" ${inv?.kind === k ? html`selected` : ''}>${v}</option>`)}</select></div>
            <div class="field"><label for="i3" class="req">القيمة</label><input class="input" type="number" min="0" step="0.01" id="i3" name="amount" value="${inv?.amount ?? ''}" required inputmode="decimal"></div>
            <div class="field"><label for="i4" class="req">تاريخ الفاتورة</label><input class="input" type="date" id="i4" name="invoice_date" value="${inv?.invoice_date || todayISO()}" required></div>
          </div>
          <div class="field"><label for="i5">المورد</label><input class="input" id="i5" name="supplier" value="${inv?.supplier || ''}"></div>
          ${inv ? '' : html`<div class="field"><span class="label">صورة أو ملف الفاتورة</span>
            <label class="drop"><input type="file" name="file" accept="image/*,application/pdf">${icon('upload')}<span><strong>اختر ملفًا</strong><br><span class="hint">PDF أو صورة</span></span></label>
            <span class="hint" id="fname"></span></div>`}
          <div class="field"><label for="i6">ملاحظات</label><input class="input" id="i6" name="notes" value="${inv?.notes || ''}"></div>
        </div>`,
        onOpen(d) {
          const f = d.querySelector('input[type=file]');
          f?.addEventListener('change', () => { d.querySelector('#fname').textContent = f.files[0]?.name || ''; });
        },
        async onSubmit(form) {
          if (!form.amount.value) { fieldError(form.amount, 'أدخل قيمة الفاتورة'); return false; }
          if (!form.invoice_date.value) { fieldError(form.invoice_date, 'أدخل تاريخ الفاتورة'); return false; }
          if (inv) {
            await api.put(`/api/invoices/${inv.id}`, formData(form));
          } else {
            const fd = new FormData(form);
            if (!form.file.files.length) fd.delete('file');
            await api.post(`/api/requests/${r.id}/invoices`, fd);
          }
          return true;
        },
      });
      if (res) done(inv ? 'تم تعديل الفاتورة' : 'تمت إضافة الفاتورة');
    },

    async 'del-invoice'(b) {
      const ok = await confirmDialog({ title: 'حذف الفاتورة', message: 'ستُحذف الفاتورة وملفها من هذا الطلب، ويُسجَّل الحذف في سجل العمليات.', confirmLabel: 'حذف', danger: true });
      if (!ok) return;
      try { await api.del(`/api/invoices/${b.dataset.id}`); done('تم حذف الفاتورة'); } catch (e) { toast(e.message, 'error'); }
    },

    async audit() {
      const rows = await api.get(`/api/requests/${r.id}/audit`);
      await dialog({
        title: `سجل العمليات — ${r.number}`, wide: true,
        body: html`<div class="table-wrap"><table class="table"><thead><tr><th>التاريخ والوقت</th><th>المستخدم</th><th>العملية</th></tr></thead>
          <tbody>${rows.map((x) => html`<tr><td class="nowrap small">${fmtDateTime(x.created_at)}</td><td>${x.user_name || '—'}</td><td>${ACTIONS[x.action] || x.action}</td></tr>`)}</tbody></table></div>`,
      });
    },
  });
}
