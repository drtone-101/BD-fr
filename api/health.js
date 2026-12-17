// Tells the browser it runs against the server, and whether the first admin still has to be set up.
const { db } = require('../lib/server');
module.exports = async (req, res) => {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  let needsBootstrap = false;
  try { needsBootstrap = (await db()`select 1 from app_user where auth_user_id is not null limit 1`).length === 0; } catch { /* report configured only */ }
  res.end(JSON.stringify({ mode: 'server', configured: !!(process.env.DATABASE_URL && process.env.NEON_AUTH_BASE_URL), needsBootstrap }));
};
