import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: DATA_DIR,
  dbFile: path.join(DATA_DIR, 'maintenance.db'),
  uploadsDir: path.join(DATA_DIR, 'uploads'),
  backupsDir: path.join(DATA_DIR, 'backups'),
  // Set COOKIE_SECURE=1 when the site is served over HTTPS (production).
  cookieSecure: process.env.COOKIE_SECURE === '1',
  sessionDays: Number(process.env.SESSION_DAYS || 7),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 15),
  backupKeep: Number(process.env.BACKUP_KEEP || 14),
  backupHours: Number(process.env.BACKUP_EVERY_HOURS || 24),
  timezone: process.env.APP_TZ || 'Asia/Riyadh',
  trustProxy: process.env.TRUST_PROXY === '1',
};

for (const dir of [config.dataDir, config.uploadsDir, config.backupsDir]) {
  fs.mkdirSync(dir, { recursive: true });
}
