// User management for BD heads: create login (username + password), reset password, (de)activate.
// Auth accounts are created through Neon Auth's admin API using the head's own session cookie.
const { db, authenticate, emailOf, USERNAME_RE, send, handle, HttpError } = require('../lib/server');
const BASE = process.env.NEON_AUTH_BASE_URL;

async function authAdmin(req, path, body) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: req.headers.cookie || '', origin: req.headers.origin || `https://${host}` },
    body: JSON.stringify(body)
  });
  let data = null; try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw new HttpError(r.status === 403 || r.status === 401 ? 403 : 400, { error: 'auth_admin', message: (data && (data.message || data.code)) || ('HTTP ' + r.status) });
  return data;
}
const ROLES = ['BD', 'MKT', 'CS'];
function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(422, { error: 'validation', errors: { password: 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร' } });
}

module.exports = handle(async (req, res) => {
  const me = await authenticate(req);
  if (!(me.role === 'BD' && me.is_head)) throw new HttpError(403, { error: 'forbidden', action: 'manage_users' });
  const sql = db();
  if (req.method === 'GET') {
    const users = await sql`select user_id, display_name, role, is_head, username, is_active, (auth_user_id is not null) as has_login, created_at from app_user where user_id not like 'u_demo_%' order by is_active desc, role, display_name`;
    return send(res, 200, { users });
  }
  if (req.method !== 'POST') throw new HttpError(405, { error: 'method_not_allowed' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const action = String(b.action || '');

  if (action === 'create') {
    const username = String(b.username || '').trim().toLowerCase();
    const display_name = String(b.display_name || '').trim().slice(0, 80);
    const role = String(b.role || '');
    const errors = {};
    if (!USERNAME_RE.test(username) || username.startsWith('demo')) errors.username = 'ใช้ a-z, 0-9, จุด, ขีด 3–30 ตัว ขึ้นต้นด้วยตัวอักษรหรือตัวเลข (ห้ามขึ้นต้นด้วย demo)';
    if (!display_name) errors.display_name = 'กรุณากรอกชื่อ';
    if (!ROLES.includes(role)) errors.role = 'เลือกบทบาท';
    if (Object.keys(errors).length) throw new HttpError(422, { error: 'validation', errors });
    checkPassword(b.password);
    if ((await sql`select 1 from app_user where username = ${username}`).length) throw new HttpError(422, { error: 'validation', errors: { username: 'username นี้มีอยู่แล้ว' } });
    const is_head = role === 'BD' && !!b.is_head;
    const created = await authAdmin(req, '/admin/create-user', { email: emailOf(username), password: b.password, name: display_name, role: is_head ? 'admin' : 'user' });
    const authId = created && (created.user ? created.user.id : created.id);
    if (!authId) throw new HttpError(502, { error: 'auth_admin', message: 'no user id' });
    await sql`insert into app_user (user_id, display_name, role, is_head, username, email, auth_user_id) values (${'u_' + username}, ${display_name}, ${role}, ${is_head}, ${username}, ${emailOf(username)}, ${authId})`;
    return send(res, 200, { ok: true });
  }

  const rows = await sql`select * from app_user where user_id = ${String(b.user_id || '')}`;
  if (!rows.length) throw new HttpError(404, { error: 'not_found' });
  const u = rows[0];
  if (action === 'reset_password') {
    checkPassword(b.password);
    if (!u.auth_user_id) throw new HttpError(400, { error: 'no_login' });
    await authAdmin(req, '/admin/set-user-password', { userId: u.auth_user_id, newPassword: b.password });
    return send(res, 200, { ok: true });
  }
  if (action === 'set_active') {
    const active = !!b.active;
    if (u.user_id === me.user_id && !active) throw new HttpError(400, { error: 'cannot_deactivate_self' });
    if (u.auth_user_id) await authAdmin(req, active ? '/admin/unban-user' : '/admin/ban-user', { userId: u.auth_user_id });
    await sql`update app_user set is_active = ${active} where user_id = ${u.user_id}`;
    return send(res, 200, { ok: true });
  }
  if (action === 'update') {
    const role = String(b.role || u.role);
    if (!ROLES.includes(role)) throw new HttpError(422, { error: 'validation', errors: { role: 'เลือกบทบาท' } });
    const is_head = role === 'BD' && !!b.is_head;
    if (u.user_id === me.user_id && !is_head) throw new HttpError(400, { error: 'cannot_demote_self' });
    const display_name = String(b.display_name || u.display_name).trim().slice(0, 80);
    if (u.auth_user_id && is_head !== !!u.is_head) await authAdmin(req, '/admin/set-role', { userId: u.auth_user_id, role: is_head ? 'admin' : 'user' });
    await sql`update app_user set display_name = ${display_name}, role = ${role}, is_head = ${is_head} where user_id = ${u.user_id}`;
    return send(res, 200, { ok: true });
  }
  throw new HttpError(400, { error: 'unknown_action' });
});
