// Real-time push over WebSocket. It remembers which sockets belong to which
// user, so a message only ever reaches its owner.
const config = require('../config/env');
const sessionService = require('./sessionService');
const userRepository = require('../repositories/userRepository');
const websocket = require('../utils/websocket');

const connections = new Map(); // userId -> Set of { socket, sessionId }

// Reads one cookie from the raw Cookie header.
function readCookie(header = '', name) {
  const pair = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : null;
}

function originAllowed(req) {
  const { origin, host } = req.headers;
  if (!origin) return true; // not a browser
  return config.corsOrigins.includes(origin) || origin.replace(/^https?:\/\//, '') === host;
}

// Handles ws:// and wss:// connections on /ws. Only logged-in users get in.
async function handleUpgrade(req, socket) {
  try {
    if (req.url !== '/ws' || !req.headers['sec-websocket-key']) return websocket.reject(socket, '404 Not Found');
    if (!originAllowed(req)) return websocket.reject(socket, '403 Forbidden');

    const token = readCookie(req.headers.cookie, config.session.cookieName);
    const { session } = await sessionService.check(token);
    if (!session || !(await userRepository.findActiveById(session.userId))) {
      return websocket.reject(socket, '401 Unauthorized');
    }

    websocket.accept(req, socket);
    const entry = { socket, sessionId: session.id };
    if (!connections.has(session.userId)) connections.set(session.userId, new Set());
    connections.get(session.userId).add(entry);
    socket.on('close', () => connections.get(session.userId)?.delete(entry));
  } catch (err) {
    console.error('WebSocket error:', err.message);
    socket.destroy();
  }
  return undefined;
}

function attach(server) {
  server.on('upgrade', handleUpgrade);
}

function notifyUser(userId, event, data) {
  const message = JSON.stringify({ event, data });
  for (const { socket } of connections.get(userId) || []) websocket.sendText(socket, message);
}

// Closes the sockets of a session that has just logged out.
function disconnectSession(userId, sessionId) {
  for (const entry of connections.get(userId) || []) {
    if (entry.sessionId === sessionId) entry.socket.destroy();
  }
}

function disconnectUser(userId, keepSessionId) {
  for (const entry of connections.get(userId) || []) {
    if (entry.sessionId !== keepSessionId) entry.socket.destroy();
  }
}

function closeAll() {
  for (const set of connections.values()) for (const { socket } of set) socket.destroy();
  connections.clear();
}

module.exports = { attach, notifyUser, disconnectSession, disconnectUser, closeAll };
