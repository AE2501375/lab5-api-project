const crypto = require('crypto');

const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OPCODE = { TEXT: 0x1, CLOSE: 0x8, PING: 0x9, PONG: 0xa };

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + MAGIC).digest('base64');
}

function encodeFrame(opcode, text = '') {
  const payload = Buffer.from(text);
  const first = 0x80 | opcode;
  let header;
  if (payload.length < 126) {
    header = Buffer.from([first, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = first;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

function accept(req, socket) {
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}`,
    '\r\n',
  ].join('\r\n'));

  socket.on('data', (data) => {
    const opcode = data[0] & 0x0f;

    if (data.length > 1024 || opcode === OPCODE.CLOSE) socket.end(encodeFrame(OPCODE.CLOSE));
    else if (opcode === OPCODE.PING) socket.write(encodeFrame(OPCODE.PONG));
  });
  socket.on('error', () => socket.destroy());
}

function reject(socket, status) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

function sendText(socket, text) {
  if (socket.writable) socket.write(encodeFrame(OPCODE.TEXT, text));
}

module.exports = { accept, reject, sendText, acceptKey, encodeFrame, OPCODE };
