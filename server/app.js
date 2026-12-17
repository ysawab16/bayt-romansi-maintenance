import express from 'express';
import path from 'node:path';
import multer from 'multer';
import { ROOT, config } from './config.js';
import { migrate } from './db.js';
import { seedBase } from './seed.js';
import { sessionMiddleware, requireAuth, requirePerm, purgeExpiredSessions } from './auth.js';
import { HttpError, h, audit } from './util.js';
import authRoutes from './routes/auth.js';
import requestRoutes, { files } from './routes/requests.js';
import { requestFinance, invoices } from './routes/finance.js';
import inventoryRoutes from './routes/inventory.js';
import adminRoutes from './routes/admin.js';
import reportRoutes, { dashboard } from './routes/reports.js';
import pmRoutes from './routes/pm.js';
import { listBackups, backupDatabase, streamFullBackup } from './backup.js';

export function createApp() {
  migrate();
  seedBase();
  purgeExpiredSessions();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=()');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
      + "font-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(sessionMiddleware);

  /* CSRF: state-changing API calls must come from our own scripts (custom header + same origin). */
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-Requested-With') !== 'fetch') return res.status(403).json({ error: 'طلب غير مسموح' });
    const origin = req.get('origin');
    if (origin && new URL(origin).host !== req.get('host')) return res.status(403).json({ error: 'طلب غير مسموح' });
    next();
  });

  app.use('/api/auth', authRoutes);
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.use('/api', requireAuth);
  app.use('/api/dashboard', dashboard);
  app.use('/api/requests', requestRoutes);
  app.use('/api/requests/:id', requestFinance);
  app.use('/api/invoices', invoices);
  app.use('/api/files', files);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/pm', pmRoutes);
  app.use('/api', adminRoutes);

  app.get('/api/backups', requirePerm('backup.download'), (_req, res) => res.json(listBackups()));
  app.post('/api/backups', requirePerm('backup.download'), h(async (req, res) => {
    const file = await backupDatabase('manual');
    audit(req, 'backup.create', 'backup', null, { file: path.basename(file) });
    res.status(201).json({ ok: true });
  }));
  app.get('/api/backups/full.zip', requirePerm('backup.download'), h(async (req, res) => {
    audit(req, 'backup.download', 'backup', null, { kind: 'full' });
    await streamFullBackup(res);
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار غير موجود' }));

  /* static front-end */
  const pub = path.join(ROOT, 'public');
  app.use('/vendor/chart.js', express.static(path.join(ROOT, 'node_modules/chart.js/dist'), { maxAge: '7d' }));
  app.use('/vendor/fonts', express.static(path.join(ROOT, 'node_modules/@fontsource/ibm-plex-sans-arabic/files'), { maxAge: '30d' }));
  app.use(express.static(pub, { index: 'index.html', maxAge: 0 }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(pub, 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `حجم الملف أكبر من ${config.maxUploadMb} ميجابايت`
        : err.code === 'LIMIT_FILE_COUNT' ? 'عدد الملفات أكبر من المسموح' : 'تعذر رفع الملف';
      return res.status(400).json({ error: msg });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'بيانات غير صالحة' });
    console.error(err);
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم' });
  });

  return app;
}
