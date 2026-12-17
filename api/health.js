// Tells the browser it runs against the server (no auth needed, no data returned).
module.exports = (req, res) => {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify({ mode: 'server', configured: !!(process.env.DATABASE_URL && process.env.NEON_AUTH_BASE_URL) }));
};
