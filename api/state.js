const { authenticate, loadState, send, handle } = require('../lib/server');
module.exports = handle(async (req, res) => {
  const user = await authenticate(req);
  send(res, 200, { user, state: await loadState() });
});
