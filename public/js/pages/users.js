import { api } from '../api.js';
import { html, icon, mount, fmtDateTime, dialog, formData, fieldError, toast, onAction, raw } from '../ui.js';

const ROLE_HELP = {
  system_admin: 'إدارة البرنامج بالكامل، واعتماد الإغلاق النهائي.',
  maint_manager: 'رفع الطلبات، والاطلاع على كل الفروع، وتوزيع المهام، ومراجعة الأعمال، وإحالتها للاعتماد، وإدارة المخزون والتكاليف.',
  engineer: 'الطلبات المسندة إليه فقط: تحديث الحالة، والتقرير، والصور، والفواتير، وتسجيل قطع الغيار.',
  branch_officer: 'رفع طلبات فرعه فقط ومتابعتها والاطلاع على نتائجها.',
  hq_officer: 'رفع طلبات الإدارة العامة ومتابعتها.',
  inventory_officer: 'إدارة المخزون، واعتماد صرف قطع الغيار، وتقارير المخزون.',
};

export async function render(ctx) {
  const { el, meta } = ctx;
  const L = meta.labels;
  const users = await api.get('/api/users');
  if (!ctx.isCurrent()) return;
  const branches = meta.entities.filter((e) => e.kind === 'branch' && e.active);
  const roleFilter = ctx.query.role || '';
  const shown = roleFilter ? users.filter((u) => u.role === roleFilter) : users;

  mount(el, html`
    <div class="page-head">
      <div><h1>المستخدمون والصلاحيات</h1><p>أنشئ حسابًا مستقلًا لكل مستخدم وحدد نوعه. كل حساب يرى ما يخصه فقط.</p></div>
      <div class="page-actions"><button class="btn btn-primary" data-action="add">${icon('user-plus')}إضافة مستخدم</button></div>
    </div>
    <div class="quick" style="padding:0 0 12px">
      <a class="btn btn-s ${!roleFilter ? 'btn-primary' : 'btn-outline'}" href="#/users">الكل (${users.length})</a>
      ${Object.entries(L.roles).map(([k, v]) => html`<a class="btn btn-s ${roleFilter === k ? 'btn-primary' : 'btn-outline'}" href="#/users?role=${k}">${v} (${users.filter((u) => u.role === k).length})</a>`)}
    </div>
    <section class="panel"><div class="table-wrap"><table class="table">
      <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>نوع الحساب</th><th>الجهة / التخصص</th><th>صلاحيات خاصة</th><th>آخر دخول</th><th>الحالة</th><th></th></tr></thead>
      <tbody>${shown.map((u) => html`<tr style="${u.active ? '' : 'opacity:.6'}">
        <td><strong>${u.full_name}</strong>${u.phone ? html`<div class="small muted num">${u.phone}</div>` : ''}</td>
        <td class="ltr">${u.username}</td>
        <td>${L.roles[u.role]}</td>
        <td>${u.role === 'engineer' ? (u.specialty || '—') : (u.entity_name || '—')}</td>
        <td>${u.role === 'system_admin' ? html`<span class="small muted">كل الصلاحيات</span>` : u.extra_perms.length ? u.extra_perms.map((p) => html`<span class="chip" style="margin:2px">${L.special_perms[p]}</span>`) : html`<span class="muted">—</span>`}</td>
        <td class="small nowrap">${u.last_login_at ? fmtDateTime(u.last_login_at) : html`<span class="muted">لم يدخل بعد</span>`}</td>
        <td>${u.active ? html`<span class="badge st-closed">نشط</span>` : html`<span class="badge st-returned">معطّل</span>`}${u.must_change_password && u.active ? html`<div class="small muted">بانتظار تغيير كلمة المرور</div>` : ''}</td>
        <td><button class="btn btn-ghost btn-s" data-action="edit" data-id="${u.id}">${icon('pencil', 'icon-s')}تعديل</button></td>
      </tr>`)}</tbody></table></div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-head"><h2>ما يستطيعه كل نوع حساب</h2></div>
      <div class="panel-body"><dl class="dl">${Object.entries(L.roles).map(([k, v]) => html`<dt>${v}</dt><dd>${ROLE_HELP[k]}</dd>`)}</dl></div></section>
  `);

  const form = (u = {}) => html`<div class="form">
    <div class="form-row">
      <div class="field"><label for="u-n" class="req">الاسم الكامل</label><input class="input" id="u-n" name="full_name" value="${u.full_name || ''}" required></div>
      <div class="field"><label for="u-u" class="req">اسم المستخدم</label>
        <input class="input" id="u-u" name="username" value="${u.username || ''}" dir="ltr" ${u.id ? raw('readonly aria-readonly="true"') : raw('required autocapitalize="off" spellcheck="false"')}>
        ${u.id ? '' : html`<span class="hint">حروف إنجليزية وأرقام، مثل: tabuk.branch</span>`}</div>
      <div class="field"><label for="u-r" class="req">نوع الحساب</label><select class="select" id="u-r" name="role">
        ${Object.entries(L.roles).map(([k, v]) => html`<option value="${k}" ${(u.role || ctx.query.new || 'branch_officer') === k ? html`selected` : ''}>${v}</option>`)}</select></div>
      <div class="field" data-show="branch_officer"><label for="u-e" class="req">الفرع</label><select class="select" id="u-e" name="entity_id"><option value="">اختر الفرع</option>
        ${branches.map((e) => html`<option value="${e.id}" ${u.entity_id === e.id ? html`selected` : ''}>${e.name}</option>`)}</select></div>
      <div class="field" data-show="engineer"><label for="u-s">التخصص</label><input class="input" id="u-s" name="specialty" value="${u.specialty || ''}" placeholder="كهرباء، تكييف، ميكانيكا…"></div>
      <div class="field"><label for="u-p">الجوال</label><input class="input" type="tel" id="u-p" name="phone" value="${u.phone || ''}" dir="ltr" autocomplete="off"></div>
      <div class="field"><label for="u-pw" class="${u.id ? '' : 'req'}">${u.id ? 'كلمة مرور جديدة' : 'كلمة المرور المؤقتة'}</label>
        <input class="input" id="u-pw" name="password" type="text" dir="ltr" autocomplete="new-password" ${u.id ? '' : raw('required')}>
        <span class="hint">${u.id ? 'اتركها فارغة لإبقاء الحالية. ' : ''}8 أحرف على الأقل تحتوي أرقامًا وحروفًا. سيُطلب تغييرها عند الدخول.</span></div>
    </div>
    <p class="small muted" id="role-help"></p>
    <fieldset style="border:1px solid var(--line);border-radius:var(--radius);padding:10px 14px" data-hide="system_admin">
      <legend class="small" style="font-weight:600;padding:0 6px">صلاحيات خاصة إضافية</legend>
      ${Object.entries(L.special_perms).map(([k, v]) => html`<label class="check"><input type="checkbox" name="perm" value="${k}" ${(u.extra_perms || []).includes(k) ? html`checked` : ''}>${v}</label>`)}
    </fieldset>
    ${u.id ? html`<label class="check"><input type="checkbox" name="active" ${u.active ? html`checked` : ''}>الحساب نشط</label>` : ''}
  </div>`;

  const wire = (d, f) => {
    const sync = () => {
      d.querySelectorAll('[data-show]').forEach((x) => { x.hidden = x.dataset.show !== f.role.value; });
      d.querySelectorAll('[data-hide]').forEach((x) => { x.hidden = x.dataset.hide === f.role.value; });
      d.querySelector('#role-help').textContent = ROLE_HELP[f.role.value];
    };
    f.role.addEventListener('change', sync);
    sync();
  };
  const payload = (f) => {
    const d = formData(f);
    d.extra_perms = [...f.querySelectorAll('[name=perm]:checked')].map((x) => x.value);
    delete d.perm;
    if (f.active) d.active = f.active.checked;
    if (!d.password) delete d.password;
    return d;
  };
  const validate = (f, isNew) => {
    if (!f.full_name.value.trim()) { fieldError(f.full_name, 'اكتب الاسم الكامل'); return false; }
    if (isNew && !/^[a-zA-Z0-9._-]{3,40}$/.test(f.username.value)) { fieldError(f.username, 'استخدم حروفًا إنجليزية وأرقامًا (3 أحرف على الأقل)'); return false; }
    if (f.role.value === 'branch_officer' && !f.entity_id.value) { fieldError(f.entity_id, 'اختر الفرع'); return false; }
    if ((isNew || f.password.value) && !(f.password.value.length >= 8 && /\d/.test(f.password.value) && /\D/.test(f.password.value))) {
      fieldError(f.password, 'كلمة المرور: 8 أحرف على الأقل وتحتوي أرقامًا وحروفًا'); return false;
    }
    return true;
  };

  const add = async () => {
    const r = await dialog({ title: 'إضافة مستخدم', wide: true, body: form(), onOpen: wire, submitLabel: 'إنشاء الحساب',
      async onSubmit(f) { if (!validate(f, true)) return false; return api.post('/api/users', payload(f)); } });
    if (r) { toast('تم إنشاء الحساب. أعطِ المستخدم اسم الدخول وكلمة المرور المؤقتة.', 'success'); await ctx.refreshMeta(); history.replaceState(null, '', '#/users'); ctx.reload(); }
  };

  onAction(el, {
    add,
    async edit(b) {
      const u = users.find((x) => x.id === Number(b.dataset.id));
      const r = await dialog({ title: `تعديل حساب ${u.full_name}`, wide: true, body: form(u), onOpen: wire,
        async onSubmit(f) { if (!validate(f, false)) return false; return api.put(`/api/users/${u.id}`, payload(f)); } });
      if (r) { toast('تم حفظ التعديلات', 'success'); await ctx.refreshMeta(); ctx.reload(); }
    },
  });
  if (ctx.query.new) add();
}
