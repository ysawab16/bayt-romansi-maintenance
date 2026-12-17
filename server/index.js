import { createApp } from './app.js';
import { config } from './config.js';
import { scheduleBackups } from './backup.js';
import { purgeExpiredSessions } from './auth.js';

const app = createApp();
scheduleBackups();
setInterval(purgeExpiredSessions, 6 * 3600e3).unref();

app.listen(config.port, config.host, () => {
  console.log(`نظام إدارة الصيانة يعمل على: http://localhost:${config.port}`);
  console.log(`مجلد البيانات: ${config.dataDir}`);
});
