// يدويًا: npm run backup — ينشئ نسخة من قاعدة البيانات في data/backups
import { migrate } from '../db.js';
import { backupDatabase } from '../backup.js';

migrate();
const file = await backupDatabase('manual');
console.log('تم إنشاء النسخة الاحتياطية:', file);
