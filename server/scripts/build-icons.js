// Builds public/img/icons.svg with only the Lucide icons used by the front-end (run after adding icons).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';

const sprite = fs.readFileSync(path.join(ROOT, 'node_modules/lucide-static/sprite.svg'), 'utf8');
const used = new Set();
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) walk(p);
  else if (p.endsWith('.js')) {
    const src = fs.readFileSync(p, 'utf8');
    for (const m of src.matchAll(/icon(?:\(|: )'([a-z0-9-]+)'/g)) used.add(m[1]);
    for (const m of src.matchAll(/'(building-2|cog|truck|wrench|siren|chevrons-up|minus|circle-alert|circle-check|info)'/g)) used.add(m[1]);
  }
});
walk(path.join(ROOT, 'public/js'));
const out = [];
const missing = [];
for (const name of [...used].sort()) {
  const m = sprite.match(new RegExp(`<symbol id="${name}"[\\s\\S]*?</symbol>`));
  if (m) out.push(m[0].replace(/\n\s*/g, '')); else missing.push(name);
}
fs.writeFileSync(path.join(ROOT, 'public/img/icons.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide icons, ISC license --><defs>${out.join('')}</defs></svg>\n`);
console.log(`icons: ${out.length} written${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
