import { api } from '../api.js';
import { html, icon, mount, dialog, formData, fieldError, toast, onAction, fmtDateTime, fileSize, busy } from '../ui.js';

const KIND = { branch: 'فرع', hq: 'إدارة', maint_mgr: 'جهة داخلية', sys_admin: 'جهة داخلية' };

export async function render(ctx) {
  const { el, meta, can } = ctx;
  const s = meta.settings;
  const backups = can('backup.download') ? await api.get('/api/backups').catch(() => []) : null;
  if (!ctx.isCurrent()) return;

  mount(el, html`
    <div class="page-head"><div><h1>الفروع والإعدادات</h1><p>الجهات المخولة برفع الطلبات، وتصنيفات الأعطال، ومدد الإنجاز، والنسخ الاحتياطي.</p></div></div>
    <div class="grid grid-2" style="align-items:start">
      <section class="panel">
        <div class="panel-head"><h2>الفروع والجهات المخولة (${meta.entities.filter((e) => e.active).length})</h2>
          <button class="btn btn-primary btn-s" data-action="add-entity">${icon('plus', 'icon-s')}إضافة فرع</button></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>الاسم</th><th>النوع</th><th>المدينة</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${meta.entities.map((e, i) => html`<tr style="${e.active ? '' : 'opacity:.55'}"><td class="num">${i + 1}</td><td>${e.name}</td><td>${KIND[e.kind]}</td><td>${e.city || '—'}</td>
            <td>${e.active ? 'نشط' : 'معطّل'}</td><td><button class="btn btn-ghost btn-s" data-action="edit-entity" data-id="${e.id}" aria-label="تعديل ${e.name}">${icon('pencil', 'icon-s')}</button></td></tr>`)}</tbody></table></div>
      </section>

      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>مدد الإنجاز والتنبيهات</h2></div>
          <form class="panel-body form" id="sla">
            <div class="form-row three">
              <div class="field"><label for="s1">عاجل (ساعة)</label><input class="input" type="number" min="1" id="s1" name="sla_urgent_hours" value="${s.sla_urgent_hours}"></div>
              <div class="field"><label for="s2">متوسط (ساعة)</label><input class="input" type="number" min="1" id="s2" name="sla_medium_hours" value="${s.sla_medium_hours}"></div>
              <div class="field"><label for="s3">عادي (ساعة)</label><input class="input" type="number" min="1" id="s3" name="sla_normal_hours" value="${s.sla_normal_hours}"></div>
            </div>
            <p class="hint">يُعتبر الطلب متأخرًا إذا لم يُغلق خلال هذه المدة من تاريخ رفعه (ويمكن لمدير الصيانة تعديل الموعد عند الإسناد).</p>
            <div class="form-row">
              <div class="field"><label for="s4">تنبيه الصيانة الوقائية قبل (يوم)</label><input class="input" type="number" min="1" id="s4" name="pm_alert_days" value="${s.pm_alert_days}"></div>
              <div class="field"><label for="s5">العملة</label><input class="input" id="s5" name="currency" value="${s.currency}"></div>
            </div>
            <div><button class="btn btn-primary" type="submit">حفظ الإعدادات</button></div>
          </form>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>تصنيفات الأعطال</h2><button class="btn btn-outline btn-s" data-action="add-cat">${icon('plus', 'icon-s')}إضافة</button></div>
          <div class="panel-body" style="display:flex;flex-wrap:wrap;gap:8px">${meta.fault_categories.map((c) => html`
            <button class="chip" style="cursor:pointer;min-height:32px;${c.active ? '' : 'text-decoration:line-through;opacity:.6'}" data-action="edit-cat" data-id="${c.id}">${c.name}</button>`)}</div>
        </section>

        ${backups ? html`<section class="panel">
          <div class="panel-head"><h2>النسخ الاحتياطي</h2></div>
          <div class="panel-body stack">
            <p class="small">تُنشأ نسخة تلقائية من قاعدة البيانات يوميًا على الخادم ويُحتفظ بآخر 14 نسخة. لنسخة كاملة تشمل الصور والفواتير، نزّل الملف المضغوط واحفظه خارج الخادم.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <a class="btn btn-primary" href="#/settings" title="غير متاح في نسخة العرض">${icon('download')}تنزيل نسخة كاملة (ZIP)</a>
              <button class="btn btn-outline" data-action="backup">${icon('database-backup')}إنشاء نسخة الآن على الخادم</button>
            </div>
            ${backups.length ? html`<table class="table"><thead><tr><th>النسخة</th><th>التاريخ</th><th class="t-num">الحجم</th></tr></thead>
              <tbody>${backups.slice(0, 8).map((b) => html`<tr><td class="small ltr">${b.name}</td><td class="small nowrap">${fmtDateTime(b.created_at)}</td><td class="t-num small">${fileSize(b.size)}</td></tr>`)}</tbody></table>`
      : html`<p class="muted small">لا توجد نسخ بعد؛ ستُنشأ أول نسخة تلقائية خلال دقيقة من تشغيل الخادم.</p>`}
          </div>
        </section>` : ''}
      </div>
    </div>
  `);

  el.querySelector('#sla').addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      try { await api.put('/api/settings', formData(e.target)); await ctx.refreshMeta(); toast('تم حفظ الإعدادات', 'success'); } catch (err) { toast(err.message, 'error'); }
    });
  });

  const entityForm = (e = {}) => html`<div class="form">
    <div class="field"><label for="e-n" class="req">الاسم</label><input class="input" id="e-n" name="name" value="${e.name || ''}" required placeholder="مثال: فرع المدينة المنورة"></div>
    <div class="field"><label for="e-c">المدينة</label><input class="input" id="e-c" name="city" value="${e.city || ''}"></div>
    ${e.id && e.kind === 'branch' ? html`<label class="check"><input type="checkbox" name="active" ${e.active ? html`checked` : ''}>الفرع نشط (يظهر في رفع الطلبات)</label>` : ''}
  </div>`;

  onAction(el, {
    async 'add-entity'() {
      const r = await dialog({ title: 'إضافة فرع', body: entityForm(),
        async onSubmit(f) { if (!f.name.value.trim()) { fieldError(f.name, 'اكتب اسم الفرع'); return false; } return api.post('/api/entities', formData(f)); } });
      if (r) { toast('تمت إضافة الفرع. أنشئ حسابًا لمسؤول الفرع من صفحة المستخدمين.', 'success'); await ctx.refreshMeta(); ctx.reload(); }
    },
    async 'edit-entity'(b) {
      const e = meta.entities.find((x) => x.id === Number(b.dataset.id));
      const r = await dialog({ title: `تعديل ${e.name}`, body: entityForm(e),
        async onSubmit(f) { const d = formData(f); if (f.active) d.active = f.active.checked; return api.put(`/api/entities/${e.id}`, d); } });
      if (r) { toast('تم الحفظ', 'success'); await ctx.refreshMeta(); ctx.reload(); }
    },
    async 'add-cat'() {
      const r = await dialog({ title: 'إضافة تصنيف عطل', body: html`<div class="field"><label for="c-n" class="req">اسم التصنيف</label><input class="input" id="c-n" name="name" required></div>`,
        async onSubmit(f) { if (!f.name.value.trim()) { fieldError(f.name, 'اكتب اسم التصنيف'); return false; } return api.post('/api/fault-categories', formData(f)); } });
      if (r) { await ctx.refreshMeta(); ctx.reload(); }
    },
    async 'edit-cat'(b) {
      const c = meta.fault_categories.find((x) => x.id === Number(b.dataset.id));
      const r = await dialog({ title: 'تعديل تصنيف العطل', body: html`<div class="form"><div class="field"><label for="c-n" class="req">اسم التصنيف</label><input class="input" id="c-n" name="name" value="${c.name}" required></div>
        <label class="check"><input type="checkbox" name="active" ${c.active ? html`checked` : ''}>التصنيف فعّال</label></div>`,
      async onSubmit(f) { return api.put(`/api/fault-categories/${c.id}`, { name: f.name.value, active: f.active.checked }); } });
      if (r) { await ctx.refreshMeta(); ctx.reload(); }
    },
    async backup(b) {
      await busy(b, async () => { try { await api.post('/api/backups'); toast('تم إنشاء النسخة على الخادم', 'success'); ctx.reload(); } catch (e) { toast(e.message, 'error'); } });
    },
  });
}
