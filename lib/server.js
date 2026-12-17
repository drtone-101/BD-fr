// Server side: auth (Neon Auth JWT), Postgres load/save, and op execution with the SAME core rules as the browser.
'use strict';
const path = require('node:path');
const { neon } = require('@neondatabase/serverless');

require(path.join(__dirname, '..', 'public', 'core.js')); // defines globalThis.WAG
const WAG = globalThis.WAG;

const AUTH_BASE = process.env.NEON_AUTH_BASE_URL;
const AUTH_ORIGIN = AUTH_BASE ? new URL(AUTH_BASE).origin : null;
let _jose, _jwks;
async function jose() { // jose is ESM-only: load it lazily
  if (!_jose) { _jose = await import('jose'); _jwks = _jose.createRemoteJWKSet(new URL(AUTH_BASE + '/.well-known/jwks.json')); }
  return { jwtVerify: _jose.jwtVerify, JWKS: _jwks };
}
let _sql;
const db = () => (_sql ||= neon(process.env.DATABASE_URL));

// Login is by username; Neon Auth needs an email, so each username maps to a never-deliverable address.
const LOGIN_DOMAIN = 'bd-fr.invalid';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const emailOf = username => `${String(username).toLowerCase()}@${LOGIN_DOMAIN}`;
const usernameOf = email => String(email || '').toLowerCase().endsWith('@' + LOGIN_DOMAIN) ? String(email).split('@')[0] : null;

class HttpError extends Error { constructor(status, body) { super(body.error || 'http_error'); this.status = status; this.body = body; } }

/** Verify the bearer JWT and map it to an active app_user (bound by auth_user_id only). */
async function verifyToken(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) throw new HttpError(401, { error: 'unauthenticated' });
  let payload;
  try {
    const { jwtVerify, JWKS } = await jose();
    ({ payload } = await jwtVerify(token, JWKS, { algorithms: ['EdDSA'], issuer: AUTH_ORIGIN, audience: AUTH_ORIGIN }));
  } catch { throw new HttpError(401, { error: 'invalid_token' }); }
  return payload;
}
async function authenticate(req) {
  const payload = await verifyToken(req);
  const sub = String(payload.sub);
  const sql = db();
  const rows = await sql`select * from app_user where auth_user_id = ${sub} and is_active`;
  if (!rows.length) throw new HttpError(403, { error: 'no_role', username: usernameOf(payload.email) });
  const u = rows[0];
  return { user_id: u.user_id, role: u.role, display_name: u.display_name, username: u.username, is_head: !!u.is_head, auth_user_id: sub };
}

const iso = v => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const ACC = WAG.ACCOUNT_FIELDS, ACT = WAG.ACTIVITY_FIELDS;
const TS_ACC = ['interested_at', 'next_followup_at', 'first_contacted_at', 'created_at', 'updated_at'];

async function loadState() {
  const sql = db();
  const [users, accounts, activities, meta] = await Promise.all([
    sql`select user_id, display_name, role, is_head from app_user where is_active order by role, display_name`,
    sql`select * from franchise_account`,
    sql`select * from activity order by created_at`,
    sql`select key, value from app_meta`
  ]);
  const m = Object.fromEntries(meta.map(r => [r.key, r.value]));
  return {
    schema_version: WAG.SCHEMA_VERSION,
    users: users.map(u => ({ user_id: u.user_id, display_name: u.display_name, role: u.role, is_head: !!u.is_head })),
    accounts: accounts.map(r => { const o = {}; for (const f of ACC) o[f] = TS_ACC.includes(f) ? iso(r[f]) : (r[f] ?? null); o.is_deleted = !!r.is_deleted; return o; }),
    activities: activities.map(r => { const o = {}; for (const f of ACT) o[f] = f === 'created_at' ? iso(r[f]) : (r[f] ?? null); return o; }),
    meta: { first_used_at: m.first_used_at || null, last_export_at: m.last_export_at || null }
  };
}

/** Write only what changed between two states, in one transaction. */
async function saveDiff(before, after) {
  const sql = db();
  const q = [];
  const bAcc = new Map(before.accounts.map(a => [a.account_id, JSON.stringify(a)]));
  const aIds = new Set(after.accounts.map(a => a.account_id));
  const bUsers = new Map(before.users.map(u => [u.user_id, JSON.stringify(u)]));
  for (const u of after.users) {
    if (bUsers.get(u.user_id) === JSON.stringify(u)) continue;
    q.push(sql`insert into app_user (user_id, display_name, role, is_head) values (${u.user_id}, ${u.display_name}, ${u.role}, ${!!u.is_head})
      on conflict (user_id) do update set display_name = excluded.display_name, role = excluded.role, is_head = excluded.is_head`);
  }
  for (const a of after.accounts) {
    if (bAcc.get(a.account_id) === JSON.stringify(a)) continue;
    q.push(sql`insert into franchise_account (${sql.unsafe(ACC.join(','))}) values (${a.account_id}, ${a.full_name}, ${a.phone}, ${a.line_id}, ${a.email}, ${a.source},
      ${a.interested_at}, ${a.province}, ${a.site_model}, ${a.has_site}, ${a.budget_range}, ${a.readiness_note}, ${a.status}, ${a.owner_user_id},
      ${a.next_followup_at}, ${a.first_contacted_at}, ${a.lost_reason}, ${!!a.is_deleted}, ${a.created_at}, ${a.updated_at})
      on conflict (account_id) do update set ${sql.unsafe(ACC.filter(f => f !== 'account_id').map(f => `${f} = excluded.${f}`).join(', '))}`);
  }
  // Hard deletes only happen for demo data (clearDemo); everything else is soft-delete.
  for (const id of bAcc.keys()) if (!aIds.has(id)) {
    if (!String(id).startsWith('demo_')) throw new Error('refusing_hard_delete:' + id);
    q.push(sql`delete from franchise_account where account_id = ${id}`);
  }
  const bActs = new Set(before.activities.map(x => x.activity_id));
  for (const x of after.activities) {
    if (bActs.has(x.activity_id)) continue;
    q.push(sql`insert into activity (${sql.unsafe(ACT.join(','))}) values (${x.activity_id}, ${x.account_id}, ${x.type}, ${x.body || ''}, ${x.from_status}, ${x.to_status},
      ${x.author_user_id}, ${x.author_role}, ${x.created_at}) on conflict (activity_id) do nothing`);
  }
  const aUserIds = new Set(after.users.map(u => u.user_id));
  for (const id of bUsers.keys()) if (!aUserIds.has(id) && String(id).startsWith('u_demo_')) q.push(sql`delete from app_user where user_id = ${id}`);
  for (const k of ['first_used_at', 'last_export_at']) {
    if ((before.meta[k] || null) !== (after.meta[k] || null)) {
      q.push(sql`insert into app_meta (key, value) values (${k}, ${JSON.stringify(after.meta[k])}::jsonb) on conflict (key) do update set value = excluded.value`);
    }
  }
  if (q.length) await sql.transaction(q);
}

const BD_ONLY = new Set(['seedDemo', 'clearDemo', 'importJSON', 'importCSV']);
const OPS = {
  createAccount: (s, a, [input, opts]) => s.createAccount(input || {}, a, { allowDuplicate: !!(opts && opts.allowDuplicate) }),
  updateAccount: (s, a, [id, patch, opts]) => s.updateAccount(String(id), patch || {}, a, { allowDuplicate: !!(opts && opts.allowDuplicate) }),
  changeStatus: (s, a, [id, to, opts]) => s.changeStatus(String(id), String(to), pick(opts, ['note', 'lost_reason', 'next_followup_at']), a),
  addEntry: (s, a, [id, body, opts]) => s.addEntry(String(id), body, a, pick(opts, ['next_followup_at'])),
  softDelete: (s, a, [id]) => s.softDelete(String(id), a),
  restore: (s, a, [id]) => s.restore(String(id), a),
  markExported: (s) => s.markExported(),
  seedDemo: (s) => s.seedDemo(),
  clearDemo: (s) => s.clearDemo(),
  importJSON: (s, a, [obj]) => { const p = s.planImportJSON(obj); if (p.fatal) throw new HttpError(400, { error: 'import', message: p.fatal }); return s.applyImport(p, a); },
  importCSV: (s, a, [text]) => { const p = s.planImportCSV(String(text || '')); if (p.fatal) throw new HttpError(400, { error: 'import', message: p.fatal }); return s.applyImport(p, a); }
};
function pick(o, keys) { const r = {}; if (o && typeof o === 'object') for (const k of keys) if (k in o) r[k] = o[k]; return r; }

/** Run one op for an authenticated actor. Pure except for loadState/saveDiff (injectable for tests). */
async function runOp(actor, op, args, io = { loadState, saveDiff }) {
  if (!Object.prototype.hasOwnProperty.call(OPS, op)) throw new HttpError(400, { error: 'unknown_op' });
  if (BD_ONLY.has(op) && !WAG.Rules.can(actor.role, 'create')) throw new HttpError(403, { error: 'forbidden' });
  const before = await io.loadState();
  const mem = { wag: JSON.stringify(before) };
  const store = WAG.createDataStore({ getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } }, { key: 'wag' });
  let result;
  try { result = OPS[op](store, actor, Array.isArray(args) ? args : []); }
  catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof WAG.ValidationError) throw new HttpError(422, { error: 'validation', errors: e.errors });
    if (e instanceof WAG.DuplicateError) throw new HttpError(409, { error: 'duplicate', existing: e.existing });
    if (e instanceof WAG.PermissionError) throw new HttpError(403, { error: 'forbidden', action: e.action });
    if (/^not_found|^deleted/.test(e.message)) throw new HttpError(404, { error: e.message });
    throw e;
  }
  const after = JSON.parse(mem.wag);
  await io.saveDiff(before, after);
  return { result: result === undefined ? null : result, state: after };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
function handle(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof HttpError) return send(res, e.status, e.body);
      console.error(e);
      send(res, 500, { error: 'server_error' });
    }
  };
}

module.exports = { WAG, db, LOGIN_DOMAIN, USERNAME_RE, emailOf, usernameOf, verifyToken, HttpError, authenticate, loadState, saveDiff, runOp, send, handle };
