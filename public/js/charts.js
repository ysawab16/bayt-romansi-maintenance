/* Chart.js wrapper with the brand defaults (RTL tooltips/legends, Arabic font, empty state). */
import { CURRENCY } from './ui.js';

export const PALETTE = ['#57302A', '#E3A21A', '#0F6E6E', '#1D5BBF', '#9A6B5E', '#5B3DB5'];
const mf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

let configured = false;
function configure() {
  if (configured || !window.Chart) return;
  const C = window.Chart;
  C.defaults.font.family = "'Plex Arabic', 'Segoe UI', Tahoma, sans-serif";
  C.defaults.font.size = 12.5;
  C.defaults.color = '#4A4644';
  C.defaults.borderColor = '#ECEDF0';
  C.defaults.maintainAspectRatio = false;
  C.defaults.plugins.legend.rtl = true;
  C.defaults.plugins.legend.labels.boxWidth = 12;
  C.defaults.plugins.tooltip.rtl = true;
  C.defaults.plugins.tooltip.textDirection = 'rtl';
  C.defaults.datasets.bar.borderRadius = 4;
  C.defaults.datasets.bar.maxBarThickness = 34;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) C.defaults.animation = false;
  configured = true;
}

export function makeChart(id, cfg, count = 1) {
  const canvas = document.getElementById(id);
  if (!canvas) return null;
  if (!count) {
    canvas.parentElement.innerHTML = '<div class="empty"><strong>لا توجد بيانات كافية بعد</strong><p>سيظهر الرسم عند تسجيل طلبات وتكاليف.</p></div>';
    return null;
  }
  if (!window.Chart) {
    canvas.parentElement.innerHTML = '<p class="muted">تعذر تحميل مكتبة الرسوم البيانية.</p>';
    return null;
  }
  configure();
  const options = cfg.options || {};
  if (cfg.type === 'bar' || cfg.type === 'line') {
    // Right-to-left reading order: categories run from the right, value axis sits on the right.
    options.scales ||= {};
    const cat = options.indexAxis === 'y' ? 'y' : 'x';
    const val = cat === 'y' ? 'x' : 'y';
    options.scales[val] = { ...(options.scales[val] || {}), position: cat === 'y' ? 'bottom' : 'right' };
    if (cat === 'y') { options.scales.x.reverse = true; options.scales.y = { ...(options.scales.y || {}), position: 'right' }; }
    else options.scales.x = { ...(options.scales.x || {}), reverse: true };
  }
  if (cfg.money) {
    const axis = options.indexAxis === 'y' ? 'x' : 'y';
    options.scales ||= {};
    options.scales[axis] = { ...(options.scales[axis] || {}), ticks: { ...(options.scales[axis]?.ticks || {}), callback: (v) => mf.format(v) } };
    options.plugins ||= {};
    options.plugins.tooltip = {
      callbacks: { label: (c) => `${c.dataset.label || ''}: ${mf.format(c.raw)} ${CURRENCY}` },
    };
  }
  return new window.Chart(canvas, { type: cfg.type, data: cfg.data, options });
}
