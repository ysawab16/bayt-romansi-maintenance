import { api } from '../api.js';
import { html, icon, mount, LOGO, busy, clearErrors, showFormError } from '../ui.js';

export function render(root, onDone) {
  document.title = 'تسجيل الدخول — صيانة البيت الرومانسي';
  mount(root, html`
  <div class="auth">
    <section class="auth-art" aria-hidden="false">
      <div class="brand" style="padding:0">${LOGO}<span class="brand-name">البيت الرومانسي<small>إدارة الصيانة</small></span></div>
      <div>
        <h1>كل طلب صيانة، من البلاغ حتى الاعتماد.</h1>
        <p>ارفع طلب صيانة لفرعك، وتابع المهندس المسؤول عنه، واطّلع على حالته حتى يعتمد مدير النظام إغلاقه.</p>
      </div>
      <svg class="roof" viewBox="0 0 48 48" fill="none" stroke-width="1.2" aria-hidden="true"><path d="M4 22 24 5l20 17v20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="m15 28 6 6 12-14"/></svg>
      <p class="small" style="color:#B9A19B;font-size:13px">MaintenanceBaytRomansi.com</p>
    </section>
    <section class="auth-form">
      <form id="login" class="form" novalidate style="max-width:380px;width:100%">
        <div>
          <h2>تسجيل الدخول</h2>
          <p class="muted">استخدم اسم المستخدم وكلمة المرور التي زوّدك بها مدير النظام.</p>
        </div>
        <div class="field">
          <label for="username">اسم المستخدم</label>
          <input class="input" id="username" name="username" autocomplete="username" dir="ltr" required autocapitalize="off" spellcheck="false">
        </div>
        <div class="field">
          <label for="password">كلمة المرور</label>
          <div style="position:relative">
            <input class="input" id="password" name="password" type="password" autocomplete="current-password" required dir="ltr" style="padding-inline-end:48px">
            <button type="button" class="btn btn-ghost btn-icon" id="toggle-pw" aria-label="إظهار كلمة المرور" aria-pressed="false"
              style="position:absolute;inset-inline-end:1px;top:1px;min-height:42px">${icon('eye')}</button>
          </div>
        </div>
        <button class="btn btn-primary" type="submit" style="width:100%">${icon('log-in', 'flip-rtl')}دخول</button>
        <p class="hint">نسيت كلمة المرور؟ اطلب من مدير النظام إعادة تعيينها.</p>
      </form>
    </section>
  </div>`);

  const form = root.querySelector('#login');
  const pw = form.password;
  root.querySelector('#toggle-pw').addEventListener('click', (e) => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    e.currentTarget.setAttribute('aria-pressed', String(show));
    e.currentTarget.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
  });
  form.username.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    if (!form.username.value.trim() || !pw.value) {
      showFormError(form, { message: 'أدخل اسم المستخدم وكلمة المرور' });
      return;
    }
    await busy(form.querySelector('[type=submit]'), async () => {
      try {
        await api.post('/api/auth/login', { username: form.username.value.trim(), password: pw.value });
        onDone();
      } catch (err) {
        showFormError(form, err);
        pw.select();
      }
    });
  });
}
