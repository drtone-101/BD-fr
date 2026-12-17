// One-time: the first signed-in account becomes the BD head. Refused once any bound user exists.
const { db, verifyToken, usernameOf, send, handle, HttpError } = require('../lib/server');
module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') throw new HttpError(405, { error: 'method_not_allowed' });
  const payload = await verifyToken(req);
  const username = usernameOf(payload.email);
  if (!username || username.startsWith('demo')) throw new HttpError(400, { error: 'bad_username' });
  const sql = db();
  const name = String((req.body && req.body.display_name) || payload.name || username).slice(0, 80);
  const rows = await sql`insert into app_user (user_id, display_name, role, is_head, username, email, auth_user_id)
    select ${'u_' + username}, ${name}, 'BD', true, ${username}, ${payload.email}, ${String(payload.sub)}
    where not exists (select 1 from app_user where auth_user_id is not null)
    returning user_id`;
  if (!rows.length) throw new HttpError(409, { error: 'already_bootstrapped' });
  send(res, 200, { ok: true });
});
