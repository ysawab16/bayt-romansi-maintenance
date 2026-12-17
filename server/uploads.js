import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { bad } from './util.js';

const ALLOWED = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/pdf': '.pdf',
};

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    const d = new Date();
    const dir = path.join(config.uploadsDir, String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(_req, file, cb) {
    cb(null, crypto.randomBytes(16).toString('hex') + ALLOWED[file.mimetype]);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 12 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED[file.mimetype]) return cb(bad('نوع الملف غير مدعوم. المسموح: صور (JPG, PNG, WEBP, HEIC) أو PDF'));
    cb(null, true);
  },
});

/** Path stored in the DB is relative to the uploads dir, e.g. 2026/12/abc.jpg */
export function relStored(file) {
  return path.relative(config.uploadsDir, file.path).split(path.sep).join('/');
}

export function absStored(stored) {
  const abs = path.resolve(config.uploadsDir, stored);
  if (!abs.startsWith(path.resolve(config.uploadsDir) + path.sep)) throw bad('مسار غير صالح');
  return abs;
}

/** Multer stores names as latin1; restore UTF-8 so Arabic file names survive. */
export function originalName(file) {
  try { return Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200); } catch { return 'file'; }
}

export function removeFiles(files = []) {
  for (const f of files) fs.rm(f.path, { force: true }, () => {});
}
