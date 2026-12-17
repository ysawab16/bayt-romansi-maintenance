/* Small UI toolkit: safe HTML templates, icons, formatting, toasts, dialogs. */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));

/** Tagged template: interpolations are escaped unless wrapped in raw() or are html`` results. Arrays are joined. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return raw(out);
}
function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export const icon = (name, cls = '') => raw(`<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="img/icons.svg#${name}"></use></svg>`);

export const LOGO = raw(`<svg class="brand-mark" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="12" fill="#E3A21A"/><path d="M11.5 23.5 24 13l12.5 10.5V35a2.5 2.5 0 0 1-2.5 2.5H14A2.5 2.5 0 0 1 11.5 35z" fill="none" stroke="#3E1F1A" stroke-width="3.2" stroke-linejoin="round"/><path d="m18.5 27.8 4 4 7.2-8.3" fill="none" stroke="#3E1F1A" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`);

/* ---------- formatting (Gregorian, Riyadh time, Latin digits for data) ---------- */
const TZ = 'Asia/Riyadh';
const dtf = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const df = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' });
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const mf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtDateTime = (iso) => (iso ? dtf.format(new Date(iso)) : '—');
export const fmtDate = (iso) => (iso ? df.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)) : '—');
export const fmtNum = (n) => nf.format(Number(n || 0));
export let CURRENCY = 'ر.س';
export const setCurrency = (c) => { CURRENCY = c || CURRENCY; };
export const money = (n) => html`<span class="money"><span class="num">${mf.format(Number(n || 0))}</span> ${CURRENCY}</span>`;
export const todayISO = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

export function relTime(iso) {
  if (!iso) return '';
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat('ar', { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export const fileSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} م.ب` : `${Math.max(1, Math.round(b / 1024))} ك.ب`);

/* ---------- DOM helpers ---------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(el, tpl) { el.innerHTML = String(tpl); return el; }

/** Delegated click handler on elements with data-action. */
export function onAction(root, handlers) {
  const fn = async (e) => {
    const t = e.target.closest('[data-action]');
    if (!t || !root.contains(t)) return;
    const h = handlers[t.dataset.action];
    if (!h) return;
    e.preventDefault();
    await h(t, e);
  };
  root.addEventListener('click', fn);
  return () => root.removeEventListener('click', fn);
}

export async function busy(btn, fn) {
  if (!btn) return fn();
  if (btn.getAttribute('aria-busy') === 'true') return undefined;
  btn.setAttribute('aria-busy', 'true');
  btn.disabled = true;
  try { return await fn(); } finally { btn.removeAttribute('aria-busy'); btn.disabled = false; }
}

/* ---------- toasts ---------- */
export function toast(msg, type = 'info') {
  const box = document.getElementById('toasts');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = String(html`${icon(type === 'error' ? 'circle-alert' : type === 'success' ? 'circle-check' : 'info')}<span>${msg}</span>`);
  box.appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 6000 : 3500);
}

/* ---------- dialogs ---------- */
export function dialog({ title, body, submitLabel = 'حفظ', submitClass = 'btn-primary', wide = false, onSubmit, cancelLabel = 'إلغاء', onOpen }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = `modal${wide ? ' wide' : ''}`;
    d.setAttribute('aria-labelledby', 'dlg-title');
    d.innerHTML = String(html`
      <form method="dialog" novalidate>
        <div class="modal-head"><h2 id="dlg-title" style="font-size:var(--fs-l)">${title}</h2>
          <button type="button" class="btn btn-ghost btn-icon" data-close aria-label="إغلاق">${icon('x')}</button></div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot">
          ${onSubmit ? html`<button type="submit" class="btn ${submitClass}" data-submit>${submitLabel}</button>` : ''}
          <button type="button" class="btn btn-outline" data-close>${onSubmit ? cancelLabel : 'إغلاق'}</button>
        </div>
      </form>`);
    document.body.appendChild(d);
    const form = d.querySelector('form');
    let result;
    const close = () => { d.close(); };
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return close();
      const btn = form.querySelector('[data-submit]');
      clearErrors(form);
      await busy(btn, async () => {
        try {
          const r = await onSubmit(form, d);
          if (r === false) return;
          result = r === undefined ? true : r;
          close();
        } catch (err) {
          showFormError(form, err);
        }
      });
    });
    d.showModal();
    onOpen?.(d, form);
    const first = form.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea');
    if (first) first.focus();
  });
}

export function confirmDialog({ title, message, confirmLabel = 'تأكيد', danger = false, noteLabel, noteRequired = false }) {
  return dialog({
    title,
    submitLabel: confirmLabel,
    submitClass: danger ? 'btn-danger' : 'btn-primary',
    body: html`<p>${message}</p>${noteLabel ? html`
      <div class="field" style="margin-top:14px"><label for="dlg-note" class="${noteRequired ? 'req' : ''}">${noteLabel}</label>
      <textarea class="textarea" id="dlg-note" name="note" ${noteRequired ? raw('required') : ''}></textarea></div>` : ''}`,
    onSubmit(form) {
      const note = form.note?.value.trim() || '';
      if (noteRequired && !note) {
        fieldError(form.note, 'هذا الحقل مطلوب');
        return false;
      }
      return { note };
    },
  });
}

export function fieldError(input, msg) {
  input.setAttribute('aria-invalid', 'true');
  const id = `${input.id || input.name}-err`;
  let e = document.getElementById(id);
  if (!e) {
    e = document.createElement('p');
    e.className = 'field-error';
    e.id = id;
    input.insertAdjacentElement('afterend', e);
  }
  e.textContent = msg;
  input.setAttribute('aria-describedby', id);
  input.focus();
}

export function clearErrors(form) {
  form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  form.querySelectorAll('.field-error, .form-error').forEach((e) => e.remove());
}

export function showFormError(form, err) {
  const box = document.createElement('div');
  box.className = 'callout danger form-error';
  box.setAttribute('role', 'alert');
  box.innerHTML = String(html`${icon('circle-alert')}<span>${err.message || 'تعذر الحفظ'}</span>`);
  const target = form.querySelector('.modal-body') || form;
  target.prepend(box);
  box.scrollIntoView({ block: 'nearest' });
}

/** Collect a form into a plain object (strings). */
export const formData = (form) => Object.fromEntries(new FormData(form).entries());

/* ---------- shared bits ---------- */
export const STATUS_ORDER = ['new', 'under_review', 'assigned', 'in_progress', 'pending_review', 'pending_approval', 'closed'];

export function statusBadge(status, labels) {
  return html`<span class="badge st-${status}">${labels[status] || status}</span>`;
}
export function priorityTag(p, labels) {
  const ic = p === 'urgent' ? 'siren' : p === 'medium' ? 'chevrons-up' : 'minus';
  return html`<span class="pr pr-${p}">${icon(ic, 'icon-s')}${labels[p]}</span>`;
}
export const lateTag = () => html`<span class="tag-late">${icon('clock-alert', 'icon-s')}متأخر</span>`;
export const typeIcon = (t) => ({ building: 'building-2', equipment: 'cog', vehicle: 'truck' }[t] || 'wrench');

export function emptyState(title, text, action = '') {
  return html`<div class="empty">${icon('inbox')}<strong>${title}</strong><p>${text}</p>${action ? html`<div style="margin-top:14px">${action}</div>` : ''}</div>`;
}

export function attachmentThumb(a, { removable = false } = {}) {
  const isImg = a.mime.startsWith('image/') && !/hei[cf]/.test(a.mime);
  return html`<div class="thumb">
    <a href="demo-data/files/${a.id}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">
      ${isImg ? html`<img src="demo-data/files/${a.id}" alt="${a.original_name}" loading="lazy" width="104" height="80">`
    : html`<div class="file-ico">${icon(a.mime === 'application/pdf' ? 'file-text' : 'image')}</div>`}
      <div class="cap" title="${a.original_name}">${a.original_name}</div>
    </a>
    ${removable ? html`<button class="rm" type="button" data-action="rm-attachment" data-id="${a.id}" aria-label="حذف ${a.original_name}">${icon('x', 'icon-s')}</button>` : ''}
  </div>`;
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
