import { api } from '../api.js';
import { html, icon, mount, busy, clearErrors, fieldError, showFormError, toast } from '../ui.js';

export async function render(ctx) {
  const { el, me } = ctx;
  const forced = me.must_change_password;
  mount(el, html`
    <div class="page-head"><div><h1>${forced ? 'اختر كلمة مرور جديدة' : 'حسابي'}</h1>
      <p>${forced ? 'لحماية حسابك، غيّر كلمة المرور المؤقتة قبل استخدام البرنامج.' : `${me.full_name} — ${me.role_label}`}</p></div></div>
    <div class="grid grid-2" style="align-items:start">
      <section class="panel">
        <div class="panel-head"><h2>تغيير كلمة المرور</h2></div>
        <form class="panel-body form" id="pw" novalidate>
          <div class="field"><label for="cur" class="req">كلمة المرور الحالية</label><input class="input" type="password" id="cur" name="current_password" autocomplete="current-password" dir="ltr" required></div>
          <div class="field"><label for="n1" class="req">كلمة المرور الجديدة</label><input class="input" type="password" id="n1" name="new_password" autocomplete="new-password" dir="ltr" required aria-describedby="n1-hint">
            <span class="hint" id="n1-hint">8 أحرف على الأقل، وتحتوي أرقامًا وحروفًا.</span></div>
          <div class="field"><label for="n2" class="req">تأكيد كلمة المرور الجديدة</label><input class="input" type="password" id="n2" name="confirm" autocomplete="new-password" dir="ltr" required></div>
          <div><button class="btn btn-primary" type="submit">${icon('key-round')}حفظ كلمة المرور</button></div>
        </form>
      </section>
      ${forced ? '' : html`<section class="panel"><div class="panel-head"><h2>بيانات الحساب</h2></div>
        <div class="panel-body"><dl class="dl">
          <dt>اسم المستخدم</dt><dd class="ltr">${me.username}</dd>
          <dt>نوع الحساب</dt><dd>${me.role_label}</dd>
          ${me.entity ? html`<dt>الجهة</dt><dd>${me.entity.name}</dd>` : ''}
          ${me.specialty ? html`<dt>التخصص</dt><dd>${me.specialty}</dd>` : ''}
        </dl><p class="hint" style="margin-top:12px">لتعديل بياناتك تواصل مع مدير النظام.</p></div></section>`}
    </div>`);

  const form = el.querySelector('#pw');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const n = form.new_password.value;
    if (!form.current_password.value) return fieldError(form.current_password, 'أدخل كلمة المرور الحالية');
    if (n.length < 8 || !/\d/.test(n) || !/\D/.test(n)) return fieldError(form.new_password, 'كلمة المرور: 8 أحرف على الأقل وتحتوي أرقامًا وحروفًا');
    if (n !== form.confirm.value) return fieldError(form.confirm, 'كلمتا المرور غير متطابقتين');
    await busy(form.querySelector('[type=submit]'), async () => {
      try {
        await api.post('/api/auth/change-password', { current_password: form.current_password.value, new_password: n });
        toast('تم تغيير كلمة المرور', 'success');
        if (forced) { const app = await import('../app.js'); await app.afterPasswordChange(); } else form.reset();
      } catch (err) { showFormError(form, err); }
    });
    return undefined;
  });
}
