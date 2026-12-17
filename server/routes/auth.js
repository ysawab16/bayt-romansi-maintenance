import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, now } from '../db.js';
import {
  verifyPassword, hashPassword, validatePasswordStrength, createSession, destroySession, destroyUserSessions,
  loginThrottle, loginFailed, loginOk, permsFor, ROLES,
} from '../auth.js';
import { h, audit, bad, str } from '../util.js';
import { config } from '../config.js';

const r = Router();

r.post('/login', h((req, res) => {
  const username = str(req.body?.username, { required: true, max: 60, label: 'اسم المستخدم' });
  const password = String(req.body?.password || '');
  const key = `${req.ip}|${username.toLowerCase()}`;
  const wait = loginThrottle(key);
  if (wait) return res.status(429).json({ error: `محاولات كثيرة. حاول مرة أخرى بعد ${Math.ceil(wait / 60)} دقيقة` });
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u || !u.active || !verifyPassword(password, u.password_hash)) {
    loginFailed(key);
    db.prepare(`INSERT INTO audit_log (user_id, user_name, action, details, ip, created_at) VALUES (?, ?, 'auth.login_failed', ?, ?, ?)`)
      .run(u?.id ?? null, u?.full_name ?? null, JSON.stringify({ username }), req.ip, now());
    throw bad('اسم المستخدم أو كلمة المرور غير صحيحة');
  }
  loginOk(key);
  createSession(res, u.id, req);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), u.id);
  req.user = u;
  audit(req, 'auth.login', 'user', u.id);
  res.json({ ok: true, must_change_password: Boolean(u.must_change_password) });
}));

r.post('/logout', h((req, res) => {
  if (req.user) audit(req, 'auth.logout', 'user', req.user.id);
  destroySession(req, res);
  res.json({ ok: true });
}));

r.get('/me', h((req, res) => {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول' });
  const u = req.user;
  const entity = u.entity_id ? db.prepare('SELECT id, name, kind FROM entities WHERE id = ?').get(u.entity_id) : null;
  res.json({
    id: u.id, username: u.username, full_name: u.full_name, role: u.role, role_label: ROLES[u.role],
    entity, specialty: u.specialty, must_change_password: Boolean(u.must_change_password),
    perms: [...permsFor(u)],
  });
}));

r.post('/change-password', h((req, res) => {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول' });
  const { current_password: cur, new_password: next } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(String(cur || ''), u.password_hash)) throw bad('كلمة المرور الحالية غير صحيحة');
  const err = validatePasswordStrength(next);
  if (err) throw bad(err);
  if (next === cur) throw bad('اختر كلمة مرور مختلفة عن الحالية');
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), u.id);
  destroyUserSessions(u.id, req);
  audit(req, 'auth.password_changed', 'user', u.id);
  if (u.role === 'system_admin') fs.rm(path.join(config.dataDir, 'initial-admin-password.txt'), { force: true }, () => {});
  res.json({ ok: true });
}));

export default r;
