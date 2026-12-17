// Same-origin proxy to Neon Auth, so session cookies are first-party (works in Safari too).
'use strict';
const BASE = process.env.NEON_AUTH_BASE_URL;
const PASS_REQ = ['content-type', 'cookie', 'authorization', 'user-agent', 'accept', 'accept-language'];
const PASS_RES = ['content-type', 'set-auth-jwt', 'set-auth-token', 'cache-control'];

module.exports = async (req, res) => {
  // vercel.json rewrites /api/auth/<path> to /api/auth-proxy?p=<path> (plain Vercel functions have no multi-segment catch-all).
  const u = new URL(String(req.url || '/'), 'http://x');
  const p = u.searchParams.get('p') || '';
  u.searchParams.delete('p');
  const qs = u.searchParams.toString();
  const sub = '/' + p.replace(/^\/+/, '') + (qs ? '?' + qs : '');
  if (!BASE || !/^\/[A-Za-z0-9\-_/.?=&%]*$/.test(sub)) { res.statusCode = 400; return res.end('bad request'); }
  const headers = {};
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  headers.origin = req.headers.origin || `https://${host}`;
  if (req.headers['x-forwarded-for']) headers['x-forwarded-for'] = req.headers['x-forwarded-for'];
  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = req.body == null ? undefined : (typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body));
  }
  const r = await fetch(BASE + sub, { method: req.method, headers, body, redirect: 'manual' });
  res.statusCode = r.status;
  for (const h of PASS_RES) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
  const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map(c => c.replace(/;\s*Domain=[^;]*/i, ''));
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.setHeader('cache-control', 'no-store');
  res.end(Buffer.from(await r.arrayBuffer()));
};
