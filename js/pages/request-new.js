import { api } from '../api.js';
import {
  html, icon, mount, busy, clearErrors, fieldError, showFormError, toast, fileSize, typeIcon,
} from '../ui.js';

export async function render(ctx) {
  const { el, meta, me, can } = ctx;
  const L = meta.labels;
  const anyEntity = can('requests.create_any_entity');
  const entities = meta.entities.filter((e) => e.active);
  const files = [];

  mount(el, html`
    <a class="crumb" href="#/requests">${icon('arrow-right', 'icon-s')}طلبات الصيانة</a>
    <div class="page-head"><div><h1>رفع طلب صيانة</h1>
      <p>سيصل الطلب إلى مدير الصيانة فور إرساله، ويُعطى رقمًا تلقائيًا تتابع به حالته.</p></div></div>

    <form id="new-req" class="panel" novalidate>
      <div class="panel-body form" style="max-width:860px">
        <div class="form-row">
          <div class="field">
            <label for="entity_id" class="req">الفرع أو الجهة</label>
            ${anyEntity ? html`<select class="select" id="entity_id" name="entity_id" required>
                <option value="">اختر الفرع أو الجهة</option>
                ${entities.map((e) => html`<option value="${e.id}" ${e.id === me.entity?.id ? html`selected` : ''}>${e.name}</option>`)}
              </select>`
    : html`<input class="input" id="entity_id" value="${me.entity?.name || '—'}" readonly aria-readonly="true">
              <span class="hint">تُرفع الطلبات باسم الجهة التابع لها حسابك.</span>`}
          </div>
          <div class="field">
            <label for="requester_name" class="req">اسم مقدم الطلب</label>
            <input class="input" id="requester_name" name="requester_name" value="${me.full_name}" required autocomplete="name">
          </div>
        </div>

        <fieldset class="field" style="border:0;padding:0;margin:0">
          <legend class="label req" style="margin-bottom:6px;font-weight:600;font-size:var(--fs-s)">نوع الصيانة</legend>
          <div class="seg" id="type-group">
            ${Object.entries(L.types).map(([k, v]) => html`<input type="radio" name="type" id="t-${k}" value="${k}" required>
              <label for="t-${k}">${icon(typeIcon(k))}${v}</label>`)}
          </div>
        </fieldset>

        <div class="form-row">
          <div class="field">
            <label for="fault_category_id">تصنيف العطل</label>
            <select class="select" id="fault_category_id" name="fault_category_id">
              <option value="">— اختر إن أمكن —</option>
              ${meta.fault_categories.filter((c) => c.active).map((c) => html`<option value="${c.id}">${c.name}</option>`)}
            </select>
            <span class="hint">يساعد في تقارير الأعطال الأكثر تكرارًا.</span>
          </div>
          <div class="field">
            <label for="asset">المعدة أو المركبة أو الموقع</label>
            <input class="input" id="asset" name="asset" placeholder="مثال: ثلاجة العرض رقم 2، سيارة توصيل 4521">
          </div>
        </div>

        <div class="field">
          <label for="description" class="req">وصف المشكلة أو العطل</label>
          <textarea class="textarea" id="description" name="description" required maxlength="4000"
            placeholder="ما الذي حدث؟ متى بدأ؟ هل يؤثر على العمل؟"></textarea>
        </div>

        <fieldset class="field" style="border:0;padding:0;margin:0">
          <legend class="label req" style="margin-bottom:6px;font-weight:600;font-size:var(--fs-s)">درجة الأولوية</legend>
          <div class="seg">
            <input type="radio" name="priority" id="p-normal" value="normal" checked><label for="p-normal">${icon('minus')}عادي</label>
            <input type="radio" name="priority" id="p-medium" value="medium"><label for="p-medium">${icon('chevrons-up')}متوسط</label>
            <input type="radio" name="priority" id="p-urgent" value="urgent"><label for="p-urgent" style="color:var(--danger)">${icon('siren')}عاجل</label>
          </div>
          <span class="hint">مدة الاستجابة المستهدفة: عاجل ${meta.settings.sla_urgent_hours} ساعة، متوسط ${meta.settings.sla_medium_hours} ساعة، عادي ${Math.round(meta.settings.sla_normal_hours / 24)} أيام.</span>
        </fieldset>

        <div class="field">
          <span class="label">صور العطل</span>
          <label class="drop" id="drop">
            <input type="file" id="photos" accept="image/*,application/pdf" multiple capture="environment">
            ${icon('camera')}
            <span><strong>التقط صورة أو اختر من الجهاز</strong><br><span class="hint">حتى 10 ملفات — صور أو PDF</span></span>
          </label>
          <div class="thumbs" id="thumbs"></div>
        </div>

        <div class="field">
          <label for="notes">ملاحظات إضافية</label>
          <textarea class="textarea" id="notes" name="notes" style="min-height:80px" placeholder="أوقات تواجد المسؤول، رقم التواصل، …"></textarea>
        </div>

        <div class="callout info">${icon('clock')}<span>سيُسجَّل تاريخ ووقت تقديم الطلب تلقائيًا عند الإرسال.</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" type="submit">${icon('send', 'flip-rtl')}إرسال الطلب</button>
          <a class="btn btn-outline" href="#/requests">إلغاء</a>
        </div>
      </div>
    </form>
  `);

  const form = el.querySelector('#new-req');
  const input = el.querySelector('#photos');
  const thumbs = el.querySelector('#thumbs');
  const drop = el.querySelector('#drop');

  const renderThumbs = () => {
    mount(thumbs, html`${files.map((f, i) => html`<div class="thumb">
      ${f.type.startsWith('image/') ? html`<img src="${URL.createObjectURL(f)}" alt="${f.name}" width="104" height="80">` : html`<div class="file-ico">${icon('file-text')}</div>`}
      <div class="cap" title="${f.name}">${f.name} · ${fileSize(f.size)}</div>
      <button type="button" class="rm" data-i="${i}" aria-label="إزالة ${f.name}">${icon('x', 'icon-s')}</button></div>`)}`);
    thumbs.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => { files.splice(Number(b.dataset.i), 1); renderThumbs(); }));
  };
  const addFiles = (list) => {
    for (const f of list) {
      if (files.length >= 10) { toast('الحد الأقصى 10 ملفات', 'error'); break; }
      if (!/^image\/|^application\/pdf$/.test(f.type)) { toast(`الملف ${f.name} غير مدعوم`, 'error'); continue; }
      files.push(f);
    }
    renderThumbs();
  };
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('is-over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const errs = [];
    if (anyEntity && !form.entity_id.value) errs.push([form.entity_id, 'اختر الفرع أو الجهة']);
    if (!form.requester_name.value.trim()) errs.push([form.requester_name, 'اكتب اسم مقدم الطلب']);
    if (!form.type.value) errs.push([form.querySelector('#t-building'), 'اختر نوع الصيانة']);
    if (!form.description.value.trim()) errs.push([form.description, 'اكتب وصفًا للمشكلة']);
    if (errs.length) {
      errs.slice().reverse().forEach(([i, m]) => fieldError(i.id === 't-building' ? el.querySelector('#type-group') : i, m));
      errs[0][0].focus();
      return;
    }
    const fd = new FormData();
    for (const k of ['requester_name', 'fault_category_id', 'asset', 'description', 'notes']) fd.append(k, form[k].value);
    if (anyEntity) fd.append('entity_id', form.entity_id.value);
    fd.append('type', form.type.value);
    fd.append('priority', form.priority.value);
    files.forEach((f) => fd.append('photos', f, f.name));
    await busy(form.querySelector('[type=submit]'), async () => {
      try {
        const r = await api.post('/api/requests', fd);
        toast(`تم رفع الطلب ${r.number}`, 'success');
        location.hash = `#/requests/${r.id}`;
      } catch (err) {
        showFormError(form.querySelector('.panel-body'), err);
      }
    });
  });
}
