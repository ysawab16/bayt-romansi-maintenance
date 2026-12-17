/* Builds a static, read-only demo of the system for GitHub Pages.

   node tools/build-demo-site.mjs <out-dir>

   It seeds a throwaway database with the demo data, starts the real server,
   opens every page as several demo accounts with Playwright and records each
   API response. The output is plain files: the normal front end plus a
   replacement js/api.js that answers from those recordings.
   Needs Playwright with a Chromium browser available (not a project dependency). */
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'demo-site'));
const PORT = Number(process.env.DEMO_PORT || 3390);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Demo@2026';
const USERS = [
  { username: 'admin', label: 'مدير النظام' },
  { username: 'maint.manager', label: 'مدير الصيانة' },
  { username: 'eng.fahad', label: 'مهندس صيانة' },
  { username: 'tabuk', label: 'مسؤول فرع تبوك' },
  { username: 'hq.office', label: 'الإدارة العامة' },
  { username: 'store', label: 'أمين المخزون' },
];

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

function demoKey(url) {
  const u = new URL(url, 'http://demo');
  const pairs = [...u.searchParams.entries()].filter(([, v]) => v !== '').sort(([a, x], [b, y]) => (a + '=' + x).localeCompare(b + '=' + y));
  const key = u.pathname + (pairs.length ? '?' + pairs.map(([k, v]) => `${k}=${v}`).join('&') : '');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 20);
}
const write = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };

/* 1. fresh demo database */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mbr-demo-'));
const env = { ...process.env, DATA_DIR: dataDir, DEMO_PASSWORD: PASSWORD };
console.log('seeding demo data…');
execFileSync(process.execPath, ['server/scripts/seed-demo.js'], { cwd: ROOT, env, stdio: 'inherit' });

/* 2. real server */
const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: 'ignore' });
const stop = () => { try { server.kill(); } catch { /* already gone */ } };
process.on('exit', stop);
for (let i = 0; i < 40; i++) {
  try { if ((await fetch(`${ORIGIN}/api/health`)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 250));
}

/* 3. static copy of the front end, with absolute paths made relative */
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
fs.cpSync(path.join(ROOT, 'node_modules/chart.js/dist/chart.umd.min.js'), path.join(OUT, 'vendor/chart.js/chart.umd.min.js'));
const fontSrc = path.join(ROOT, 'node_modules/@fontsource/ibm-plex-sans-arabic/files');
for (const f of fs.readdirSync(fontSrc).filter((f) => /-(arabic|latin)-[4-7]00-normal\.woff2$/.test(f))) {
  fs.cpSync(path.join(fontSrc, f), path.join(OUT, 'vendor/fonts', f));
}
const edit = (rel, fn) => { const p = path.join(OUT, rel); fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8'))); };
edit('index.html', (s) => s.replace(/(href|src)="\/(?!\/)/g, '$1="')
  .replace('<meta name="robots" content="noindex">', '<meta name="robots" content="noindex">\n  <link rel="stylesheet" href="css/demo.css">')
  .replace('<title>صيانة البيت الرومانسي</title>', '<title>صيانة البيت الرومانسي — نسخة عرض</title>'));
edit('css/app.css', (s) => s.replaceAll("url('/vendor/", "url('../vendor/"));
for (const f of fs.readdirSync(path.join(OUT, 'js'), { recursive: true }).filter((f) => f.endsWith('.js'))) {
  edit(path.join('js', f), (s) => s
    .replaceAll('/img/icons.svg', 'img/icons.svg')
    .replaceAll('/api/files/', 'demo-data/files/')
    .replaceAll('href="/api/reports/', 'href="demo-data/reports/')
    .replaceAll('location.href = `/api/reports/', 'location.href = `demo-data/reports/')
    .replaceAll('href="/api/backups/full.zip"', 'href="#/settings" title="غير متاح في نسخة العرض"'));
}
fs.writeFileSync(path.join(OUT, 'js/api.js'),
  fs.readFileSync(path.join(ROOT, 'tools/demo/demo-api.js'), 'utf8').replace('__DEMO_USERS__', JSON.stringify(USERS)));
fs.cpSync(path.join(ROOT, 'tools/demo/demo.css'), path.join(OUT, 'css/demo.css'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

/* 4. record every API response each account's pages ask for */
const browser = await chromium.launch();
const files = new Set();
let total = 0;
for (const { username } of USERS) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss());
  await page.addInitScript(() => { window.print = () => {}; });
  const recorded = new Map();
  page.on('response', async (res) => {
    const u = new URL(res.url());
    if (u.origin !== ORIGIN || !u.pathname.startsWith('/api/') || res.request().method() !== 'GET' || !res.ok()) return;
    try {
      if (u.pathname.startsWith('/api/files/')) {
        const id = u.pathname.split('/').pop();
        if (!files.has(id)) { files.add(id); write(path.join(OUT, 'demo-data/files', id), await res.body()); }
      } else if ((res.headers()['content-type'] || '').includes('json')) {
        recorded.set(demoKey(u.pathname + u.search), await res.text());
      }
    } catch { /* page navigated away before the body was read */ }
  });

  await page.goto(ORIGIN + '/');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForSelector('#main h1');
  const meta = await page.evaluate(() => fetch('/api/meta', { headers: { 'X-Requested-With': 'fetch' } }).then((r) => r.json()));
  const listIds = async (apiPath, pick) => page.evaluate(async ([p, k]) => {
    const out = []; let n = 1;
    for (;;) {
      const d = await fetch(`${p}${p.includes('?') ? '&' : '?'}page=${n}`, { headers: { 'X-Requested-With': 'fetch' } }).then((r) => (r.ok ? r.json() : null));
      const rows = d?.[k] || (Array.isArray(d) ? d : []);
      out.push(...rows.map((x) => x.id));
      if (!d?.total || out.length >= d.total || !rows.length) break; n++;
    }
    return out;
  }, [apiPath, pick]);

  const hashes = ['#/', '#/requests', '#/requests/new', '#/engineers', '#/inventory', '#/inventory?tab=pending', '#/inventory?low=1',
    '#/pm', '#/pm?all=1', '#/users', '#/settings', '#/audit', '#/account',
    ...['open', 'new', 'in_progress', 'waiting_approval', 'closed', 'under_review', 'assigned', 'pending_review', 'pending_approval', 'returned'].map((s) => `#/requests?status=${s}`),
    '#/requests?overdue=1', '#/requests?priority=urgent&status=open',
    ...(meta.entities || []).map((e) => `#/requests?entity_id=${e.id}`),
    ...(meta.engineers || []).map((e) => `#/requests?engineer_id=${e.id}`),
    ...['branches', 'engineers', 'costs', 'inventory'].flatMap((t) => [`#/reports?tab=${t}`, `#/print/report/${t}`])];
  for (const id of await listIds('/api/requests', 'rows')) hashes.push(`#/requests/${id}`, `#/print/request/${id}`);
  const inv = await page.evaluate(() => fetch('/api/inventory/items', { headers: { 'X-Requested-With': 'fetch' } }).then((r) => (r.ok ? r.json() : { rows: [] })));
  for (const it of inv.rows || []) hashes.push(`#/inventory/${it.id}`);
  for (const p of await page.evaluate(() => fetch('/api/pm', { headers: { 'X-Requested-With': 'fetch' } }).then((r) => (r.ok ? r.json() : [])))
    .then((d) => (Array.isArray(d) ? d : d.rows || []))) {
    await page.evaluate((id) => fetch(`/api/pm/${id}/log`, { headers: { 'X-Requested-With': 'fetch' } }), p.id);
  }
  // data some dialogs fetch on demand
  for (const u of ['/api/engineers', '/api/inventory/items', '/api/inventory/pending', '/api/backups']) {
    await page.evaluate((x) => fetch(x, { headers: { 'X-Requested-With': 'fetch' } }), u);
  }

  for (const h of hashes) {
    await page.goto(ORIGIN + '/' + h);
    await page.waitForTimeout(450);
    const rid = h.match(/^#\/requests\/(\d+)$/)?.[1];
    if (rid) await page.evaluate((id) => fetch(`/api/requests/${id}/audit`, { headers: { 'X-Requested-With': 'fetch' } }), rid);
  }
  await page.waitForTimeout(300);
  for (const [k, body] of recorded) write(path.join(OUT, 'demo-data', username, `${k}.json`), body);
  console.log(`${username}: ${recorded.size} responses`);
  total += recorded.size;

  if (username === 'admin') {   // Excel files behind the export buttons
    for (const kind of ['branches', 'engineers', 'costs', 'inventory', 'requests']) {
      const buf = await page.evaluate(async (k) => {
        const r = await fetch(`/api/reports/${k}/export.xlsx`, { headers: { 'X-Requested-With': 'fetch' } });
        return r.ok ? [...new Uint8Array(await r.arrayBuffer())] : null;
      }, kind);
      if (buf) write(path.join(OUT, 'demo-data/reports', kind, 'export.xlsx'), Buffer.from(buf));
    }
  }
  await ctx.close();
}
await browser.close();
stop();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`done: ${total} recorded responses, ${files.size} files → ${OUT}`);
process.exit(0);
