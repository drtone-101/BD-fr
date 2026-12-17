const { authenticate, runOp, send, handle, HttpError } = require('../lib/server');
module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') throw new HttpError(405, { error: 'method_not_allowed' });
  const actor = await authenticate(req); // role comes from the database, never from the client
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const out = await runOp(actor, String(body.op || ''), body.args);
  send(res, 200, { user: actor, ...out });
});
