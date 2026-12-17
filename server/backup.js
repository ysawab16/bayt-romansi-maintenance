import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { db } from './db.js';
import { config } from './config.js';

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

/** Consistent snapshot of the live database (safe while the app is running). */
export async function backupDatabase(label = 'auto') {
  const file = path.join(config.backupsDir, `db-${label}-${stamp()}.sqlite`);
  await db.backup(file);
  pruneBackups();
  return file;
}

export function pruneBackups() {
  const files = fs.readdirSync(config.backupsDir)
    .filter((f) => f.startsWith('db-auto-') && f.endsWith('.sqlite'))
    .sort();
  while (files.length > config.backupKeep) {
    fs.rmSync(path.join(config.backupsDir, files.shift()), { force: true });
  }
}

export function listBackups() {
  return fs.readdirSync(config.backupsDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => {
      const st = fs.statSync(path.join(config.backupsDir, f));
      return { name: f, size: st.size, created_at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Streams a zip with a fresh DB snapshot and every uploaded attachment. */
export async function streamFullBackup(res) {
  const dbFile = await backupDatabase('manual');
  const zip = archiver('zip', { zlib: { level: 6 } });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="maintenance-backup-${stamp()}.zip"`);
  zip.pipe(res);
  zip.file(dbFile, { name: 'maintenance.db' });
  zip.directory(config.uploadsDir, 'uploads');
  zip.append(
    'نسخة احتياطية كاملة لنظام إدارة الصيانة\n'
    + 'للاستعادة: أوقف البرنامج، ثم ضع maintenance.db ومجلد uploads داخل مجلد data، ثم شغّل البرنامج.\n',
    { name: 'README.txt' },
  );
  await zip.finalize();
}

export function scheduleBackups() {
  const every = Math.max(1, config.backupHours) * 3600e3;
  const run = () => backupDatabase('auto').catch((e) => console.error('[backup] failed', e));
  setTimeout(run, 60e3).unref();
  setInterval(run, every).unref();
}
