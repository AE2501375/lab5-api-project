const fs = require('fs');
const http = require('http');
const https = require('https');
const config = require('./config/env');
const app = require('./app');
const { db } = require('./config/db');
const notifier = require('./services/notifier');

function createServer() {
  const server = config.tls.enabled
    ? https.createServer({
      key: fs.readFileSync(config.tls.keyPath),
      cert: fs.readFileSync(config.tls.certPath),
      minVersion: 'TLSv1.2',
    }, app)
    : http.createServer(app);
  notifier.attach(server);
  return server;
}

async function start() {
  await db.query('SELECT 1');
  createServer().listen(config.port, config.host, () => {
    const scheme = config.tls.enabled ? 'https' : 'http';
    console.log(`FixMyUnit listening on ${scheme}://${config.host}:${config.port}`);
    if (config.frontendDir) console.log(`Serving the website from ${config.frontendDir}`);
    if (!config.session.cookieSecure) console.warn('Cookie Secure flag is OFF (plain HTTP).');
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start:', err.message);
    process.exit(1);
  });
}

module.exports = { createServer };
