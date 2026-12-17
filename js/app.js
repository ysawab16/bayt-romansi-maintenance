import { api, setUnauthorizedHandler } from './api.js';
import { html, icon, mount, LOGO, $, setCurrency, toast } from './ui.js';

const state = { me: null, meta: null };
const can = (p) => !!state.me && (state.me.perms.includes('*') || state.me.perms.includes(p));

/* ---------- routes ---------- */
const routes = [
  { path: /^\/?$/, page: 'dashboard' },
  { path: /^\/requests$/, page: 'requests' },
  { path: /^\/requests\/new$/, page: 'request-new', perm: 'requests.create' },
  { path: /^\/requests\/(\d+)$/, page: 'request-detail', keys: ['id'] },
  { path: /^\/print\/request\/(\d+)$/, page: 'print-request', keys: ['id'], bare: true },
  { path: /^\/print\/report\/(\w+)$/, page: 'print-report', keys: ['kind'], bare: true },
  { path: /^\/engineers$/, page: 'engineers', perm: ['engineers.view', 'requests.assign'] },
  { path: /^\/inventory$/, page: 'inventory', perm: 'inventory.view' },
  { path: /^\/inventory\/(\d+)$/, page: 'inventory-item', keys: ['id'], perm: 'inventory.view' },
  { path: /^\/pm$/, page: 'pm', perm: ['pm.view', 'pm.manage'] },
  { path: /^\/reports$/, page: 'reports', perm: ['reports.view', 'reports.inventory'] },
  { path: /^\/users$/, page: 'users', perm: 'users.manage' },
  { path: /^\/settings$/, page: 'settings', perm: 'settings.manage' },
  { path: /^\/audit$/, page: 'audit', perm: 'audit.view' },
  { path: /^\/account$/, page: 'account' },
];

function navItems() {
  const items = [
    { href: '#/', label: 'لوحة التحكم', icon: 'layout-dashboard', match: /^\/?$/ },
    { href: '#/requests', label: 'طلبات الصيانة', icon: 'clipboard-list', match: /^\/requests(?!\/new)/ },
  ];
  if (can('requests.create')) items.push({ href: '#/requests/new', label: 'رفع طلب صيانة', icon: 'circle-plus', match: /^\/requests\/new/ });
  if (can('engineers.view') || can('requests.assign')) items.push({ href: '#/engineers', label: 'المهندسون', icon: 'hard-hat', match: /^\/engineers/ });
  const ops = [];
  if (can('inventory.view')) ops.push({ href: '#/inventory', label: 'المخزون وقطع الغيار', icon: 'boxes', match: /^\/inventory/, count: 'pendingStock' });
  if (can('pm.view') || can('pm.manage')) ops.push({ href: '#/pm', label: 'الصيانة الوقائية', icon: 'calendar-clock', match: /^\/pm/ });
  if (can('reports.view') || can('reports.inventory')) ops.push({ href: '#/reports', label: 'التقارير', icon: 'chart-column', match: /^\/reports/ });
  const admin = [];
  if (can('users.manage')) admin.push({ href: '#/users', label: 'المستخدمون والصلاحيات', icon: 'users', match: /^\/users/ });
  if (can('settings.manage')) admin.push({ href: '#/settings', label: 'الفروع والإعدادات', icon: 'settings', match: /^\/settings/ });
  if (can('audit.view')) admin.push({ href: '#/audit', label: 'سجل العمليات', icon: 'history', match: /^\/audit/ });
  return { main: items, ops, admin };
}

function layout() {
  const { main, ops, admin } = navItems();
  const link = (i) => html`<a href="${i.href}" data-match="${i.match.source}">${icon(i.icon)}<span>${i.label}</span>${i.count ? html`<span class="count" data-count="${i.count}" hidden></span>` : ''}</a>`;
  const initials = state.me.full_name.replace(/^(م\.|أ\.|د\.)\s*/, '').trim().charAt(0);
  return html`
  <a class="skip" href="#main">تخطَّ إلى المحتوى</a>
  <div class="app" id="app">
    <aside class="sidebar" id="sidebar" aria-label="القائمة الرئيسية">
      <a class="brand" href="#/">${LOGO}<span class="brand-name">صيانة البيت الرومانسي<small>نظام إدارة الصيانة</small></span></a>
      <nav class="nav" aria-label="الأقسام">
        ${main.map(link)}
        ${ops.length ? html`<div class="nav-group">التشغيل</div>${ops.map(link)}` : ''}
        ${admin.length ? html`<div class="nav-group">الإدارة</div>${admin.map(link)}` : ''}
      </nav>
      <div class="sidebar-foot">
        <a class="me" href="#/account" style="color:inherit;text-decoration:none">
          <span class="avatar" aria-hidden="true">${initials}</span>
          <span><span class="me-name">${state.me.full_name}</span><br><span class="me-role">${state.me.role_label}${state.me.entity && state.me.role === 'branch_officer' ? ` — ${state.me.entity.name}` : ''}</span></span>
        </a>
        <button class="btn btn-ghost" data-logout>${icon('log-out', 'flip-rtl')}تسجيل الخروج</button>
      </div>
    </aside>
    <div class="scrim" data-close-nav></div>
    <div class="main">
      <header class="topbar">
        <button class="btn btn-ghost btn-icon" data-open-nav aria-label="فتح القائمة" aria-controls="sidebar" aria-expanded="false">${icon('menu')}</button>
        <a class="brand" href="#/">${LOGO}<span class="brand-name" style="font-size:15px">صيانة البيت الرومانسي</span></a>
        <span class="spacer"></span>
        ${can('requests.create') ? html`<a class="btn btn-accent btn-s" href="#/requests/new">${icon('plus', 'icon-s')}طلب جديد</a>` : ''}
      </header>
      <main class="content" id="main" tabindex="-1"></main>
    </div>
  </div>`;
}

function setActiveNav(path) {
  document.querySelectorAll('.nav a').forEach((a) => {
    const re = new RegExp(a.dataset.match);
    if (re.test(path)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

export async function refreshCounts() {
  if (!can('inventory.approve_issue')) return;
  try {
    const pending = await api.get('/api/inventory/pending');
    const el = document.querySelector('[data-count="pendingStock"]');
    if (el) { el.textContent = pending.length; el.hidden = !pending.length; el.setAttribute('aria-label', `${pending.length} حركات بانتظار الاعتماد`); }
  } catch { /* ignore */ }
}

/* ---------- router ---------- */
const pageCache = {};
let current = 0;

async function route() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = hash.split('?');
  if (!state.me) return;
  if (state.me.must_change_password && path !== '/account') { location.hash = '#/account'; return; }

  let match = null;
  let params = {};
  for (const r of routes) {
    const m = path.match(r.path);
    if (m) { match = r; (r.keys || []).forEach((k, i) => { params[k] = m[i + 1]; }); break; }
  }
  const root = document.getElementById('root');
  if (match?.bare) {
    document.body.classList.add('bare');
    if (!root.querySelector('#bare')) mount(root, '<main id="bare" class="content" style="max-width:960px;margin:0 auto"></main>');
  } else {
    document.body.classList.remove('bare');
    if (!document.getElementById('app')) { mount(root, layout()); bindShell(); refreshCounts(); }
  }
  // fresh container per render: drops every listener a previous page attached to it
  const oldEl = document.getElementById('main') || document.getElementById('bare');
  const el = oldEl.cloneNode(false);
  oldEl.replaceWith(el);
  document.getElementById('app')?.classList.remove('nav-open');
  setActiveNav(path);

  if (!match) { mount(el, notFound()); return; }
  const perms = [].concat(match.perm || []);
  if (perms.length && !perms.some(can)) {
    mount(el, html`<div class="panel"><div class="empty">${icon('lock')}<strong>لا تملك صلاحية الوصول لهذه الصفحة</strong><p>تواصل مع مدير النظام إذا كنت تحتاجها.</p></div></div>`);
    return;
  }
  const token = ++current;
  mount(el, html`<div class="skeleton" style="height:42px;width:260px;margin-bottom:24px"></div><div class="skeleton" style="height:320px"></div>`);
  try {
    pageCache[match.page] ||= await import(`./pages/${match.page}.js`);
    if (token !== current) return;
    const ctx = {
      el, params, query: Object.fromEntries(new URLSearchParams(query)), me: state.me, meta: state.meta, can,
      isCurrent: () => token === current, reload: route, refreshMeta, refreshCounts,
    };
    await pageCache[match.page].render(ctx);
    if (token === current && !match.bare) {
      const h1 = el.querySelector('h1');
      document.title = `${h1 ? h1.textContent.trim() + ' — ' : ''}صيانة البيت الرومانسي`;
      if (document.activeElement === document.body || document.activeElement?.closest('.nav')) el.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  } catch (err) {
    if (token !== current) return;
    console.error(err);
    mount(el, html`<div class="panel"><div class="empty">${icon('circle-alert')}<strong>تعذر تحميل الصفحة</strong>
      <p>${err.message}</p><div style="margin-top:14px"><button class="btn btn-outline" data-retry>إعادة المحاولة</button></div></div></div>`);
    el.querySelector('[data-retry]')?.addEventListener('click', route);
  }
}

const notFound = () => html`<div class="panel"><div class="empty">${icon('map-pin-off')}<strong>الصفحة غير موجودة</strong><p><a href="#/">العودة إلى لوحة التحكم</a></p></div></div>`;

function bindShell() {
  const app = $('#app');
  const btn = $('[data-open-nav]');
  btn?.addEventListener('click', () => { app.classList.add('nav-open'); btn.setAttribute('aria-expanded', 'true'); $('#sidebar a')?.focus(); });
  $('[data-close-nav]')?.addEventListener('click', () => { app.classList.remove('nav-open'); btn?.setAttribute('aria-expanded', 'false'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && app.classList.contains('nav-open')) { app.classList.remove('nav-open'); btn?.focus(); } });
  $('[data-logout]').addEventListener('click', async () => {
    await api.post('/api/auth/logout').catch(() => {});
    state.me = null;
    location.hash = '#/';
    boot();
  });
}

async function refreshMeta() {
  state.meta = await api.get('/api/meta');
  setCurrency(state.meta.settings.currency);
  return state.meta;
}

/* ---------- boot ---------- */
async function boot() {
  const root = document.getElementById('root');
  try {
    state.me = await api.get('/api/auth/me');
  } catch {
    state.me = null;
  }
  if (!state.me) {
    const login = await import('./pages/login.js');
    login.render(root, () => boot());
    return;
  }
  if (!state.me.must_change_password) {
    try { await refreshMeta(); } catch (e) { toast(e.message, 'error'); }
  } else {
    state.meta = { entities: [], fault_categories: [], labels: { types: {}, priorities: {}, statuses: {}, roles: {} }, settings: {} };
  }
  mount(root, '');
  route();
}

export async function afterPasswordChange() {
  state.me = await api.get('/api/auth/me');
  await refreshMeta();
  mount(document.getElementById('root'), '');
  location.hash = '#/';
  route();
}

setUnauthorizedHandler(() => { if (state.me) { state.me = null; toast('انتهت الجلسة، سجّل الدخول مرة أخرى', 'error'); boot(); } });
window.addEventListener('hashchange', route);
boot();
