import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, now } from './db.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';

export const ENTITIES = [
  ['فرع السلي', 'branch', 'الرياض'],
  ['فرع الشبيليا', 'branch', 'الرياض'],
  ['فرع الفلاح', 'branch', 'الرياض'],
  ['فرع الدار البيضاء', 'branch', 'الرياض'],
  ['فرع العزيزية', 'branch', 'الرياض'],
  ['فرع لبن', 'branch', 'الرياض'],
  ['فرع طريق القصيم', 'branch', 'الرياض'],
  ['فرع تبوك', 'branch', 'تبوك'],
  ['فرع جيزان', 'branch', 'جيزان'],
  ['فرع خميس مشيط', 'branch', 'خميس مشيط'],
  ['الإدارة العامة', 'hq', null],
  ['مدير الصيانة', 'maint_mgr', null],
  ['مدير النظام', 'sys_admin', null],
];

const FAULT_CATEGORIES = [
  'كهرباء', 'سباكة', 'تكييف وتبريد', 'نجارة وأبواب', 'دهانات وتشطيبات',
  'أجهزة ومعدات مطبخ', 'معدات تشغيل', 'محرك ومكينة', 'إطارات وفرامل', 'كهرباء مركبة',
  'أنظمة أمن وسلامة', 'أخرى',
];

const DEFAULT_SETTINGS = {
  // Response time targets in hours by priority; a request past its due time is "late".
  sla_urgent_hours: '24',
  sla_medium_hours: '72',
  sla_normal_hours: '168',
  pm_alert_days: '7',
  currency: 'ر.س',
  org_name: 'البيت الرومانسي',
};

export function seedBase() {
  const t = now();
  const insEntity = db.prepare('INSERT OR IGNORE INTO entities (name, kind, city, sort, created_at) VALUES (?, ?, ?, ?, ?)');
  ENTITIES.forEach(([name, kind, city], i) => insEntity.run(name, kind, city, i + 1, t));

  const insCat = db.prepare('INSERT OR IGNORE INTO fault_categories (name) VALUES (?)');
  FAULT_CATEGORIES.forEach((n) => insCat.run(n));

  const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

  const hasAdmin = db.prepare("SELECT 1 FROM users WHERE role = 'system_admin' LIMIT 1").get();
  if (!hasAdmin) {
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    const entity = db.prepare("SELECT id FROM entities WHERE kind = 'sys_admin'").get();
    db.prepare(`INSERT INTO users (username, full_name, password_hash, role, entity_id, must_change_password, created_at)
                VALUES ('admin', 'مدير النظام', ?, 'system_admin', ?, 1, ?)`)
      .run(hashPassword(password), entity.id, t);
    const note = path.join(config.dataDir, 'initial-admin-password.txt');
    fs.writeFileSync(note,
      `اسم المستخدم: admin\nكلمة المرور المؤقتة: ${password}\nسيُطلب تغييرها عند أول دخول. احذف هذا الملف بعد ذلك.\n`,
      { mode: 0o600 });
    console.log('\n==============================================');
    console.log(' تم إنشاء حساب مدير النظام الأول');
    console.log(' اسم المستخدم: admin');
    console.log(` كلمة المرور المؤقتة: ${password}`);
    console.log(` (محفوظة أيضًا في ${note})`);
    console.log('==============================================\n');
  }
}

export function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
