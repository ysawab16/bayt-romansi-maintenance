/* Demo build only: replaces js/api.js on the static GitHub Pages copy.
   GET requests are answered from JSON snapshots recorded from the real server
   (one set per demo account); anything that would change data is refused. */
export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

const USERS = [{"username":"admin","label":"مدير النظام"},{"username":"maint.manager","label":"مدير الصيانة"},{"username":"eng.fahad","label":"مهندس صيانة"},{"username":"tabuk","label":"مسؤول فرع تبوك"},{"username":"hq.office","label":"الإدارة العامة"},{"username":"store","label":"أمين المخزون"}];
const BASE = new URL('demo-data/', document.baseURI);
const READ_ONLY = 'هذه نسخة عرض للاطلاع فقط، فلا يُحفظ فيها أي تعديل. الحفظ والرفع يعملان في النسخة الكاملة على الخادم.';

export async function demoKey(url) {
  const u = new URL(url, 'http://demo');
  const pairs = [...u.searchParams.entries()].filter(([, v]) => v !== '').sort(([a, x], [b, y]) => (a + '=' + x).localeCompare(b + '=' + y));
  const key = u.pathname + (pairs.length ? '?' + pairs.map(([k, v]) => `${k}=${v}`).join('&') : '');
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(key));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

const current = () => sessionStorage.getItem('demo_user');

async function get(url) {
  const user = current();
  if (!user) { onUnauthorized(); throw new ApiError(401, 'سجّل الدخول بأحد الحسابات التجريبية'); }
  const res = await fetch(new URL(`${user}/${await demoKey(url)}.json`, BASE));
  if (!res.ok) throw new ApiError(404, 'هذا العرض أو الفلتر غير متاح في نسخة العرض. جرّب التصفية السريعة أو افتح الصفحة بدون فلاتر.');
  return res.json();
}

async function write(method, url, body) {
  if (url.startsWith('/api/auth/login')) {
    const name = String(body?.username || '').trim().toLowerCase();
    if (!USERS.some((u) => u.username === name)) throw new ApiError(401, 'في نسخة العرض استخدم أحد الحسابات التجريبية الظاهرة أسفل النموذج.');
    sessionStorage.setItem('demo_user', name);
    return { ok: true };
  }
  if (url.startsWith('/api/auth/logout')) { sessionStorage.removeItem('demo_user'); return { ok: true }; }
  if (url.endsWith('/printed')) return { ok: true };
  throw new ApiError(0, READ_ONLY);
}

export const api = {
  get: (u) => get(u),
  post: (u, b) => write('POST', u, b ?? {}),
  put: (u, b) => write('PUT', u, b ?? {}),
  del: (u, b) => write('DELETE', u, b ?? {}),
};

export function qs(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== '' && v !== null && v !== undefined) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/* login screen helper: list the demo accounts and fill the form on click */
const box = document.createElement('aside');
box.className = 'demo-accounts';
box.innerHTML = `<strong>نسخة عرض — اختر حسابًا للدخول</strong>
  <div>${USERS.map((u) => `<button type="button" data-u="${u.username}">${u.label}<small>${u.username}</small></button>`).join('')}</div>
  <p>أي كلمة مرور مقبولة هنا. البيانات تجريبية، والتعديلات لا تُحفظ.</p>`;
box.addEventListener('click', (e) => {
  const b = e.target.closest('[data-u]');
  const f = document.querySelector('#login');
  if (!b || !f) return;
  f.username.value = b.dataset.u;
  f.password.value = 'demo-demo';
  f.requestSubmit();
});
document.body.appendChild(box);
const badge = document.createElement('div');
badge.className = 'demo-badge';
badge.textContent = 'نسخة عرض — للاطلاع فقط';
document.body.appendChild(badge);
