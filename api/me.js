const { authenticate, send, handle } = require('../lib/server');
module.exports = handle(async (req, res) => send(res, 200, { user: await authenticate(req) }));
