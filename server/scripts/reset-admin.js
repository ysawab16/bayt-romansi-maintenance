// استعادة الدخول لحساب admin إذا نُسيت كلمة المرور: npm run reset-admin -- "NewPass123"
import crypto from 'node:crypto';
import { db, migrate, now } from '../db.js';
import { hashPassword } from '../auth.js';
import { seedBase } from '../seed.js';

migrate();
seedBase();
const pw = process.argv[2] || crypto.randomBytes(9).toString('base64url');
const u = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
db.prepare("UPDATE users SET password_hash = ?, must_change_password = 1, active = 1, role = 'system_admin' WHERE id = ?").run(hashPassword(pw), u.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
db.prepare("INSERT INTO audit_log (user_name, action, target_type, target_id, created_at) VALUES ('سطر الأوامر', 'user.admin_reset', 'user', ?, ?)").run(u.id, now());
console.log('تمت إعادة تعيين كلمة مرور admin إلى:', pw);
