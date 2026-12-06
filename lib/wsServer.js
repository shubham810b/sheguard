const crypto = require('crypto');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

/**
 * Pure Node.js WebSocket server attached to an HTTP server for real-time
 * GPS location, route deviation, and SOS broadcasts.
 */
function attachWebSocketServer(httpServer) {
  const clients = new Set();

  httpServer.on('upgrade', (req, socket) => {
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    const wsKey = req.headers['sec-websocket-key'];
    if (upgrade !== 'websocket' || !wsKey) {
      socket.destroy();
      return;
    }

    const acceptKey = crypto
      .createHash('sha1')
      .update(`${wsKey}${WS_GUID}`)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));

    const url = new URL(req.url || '/', 'http://localhost');
    const client = {
      socket,
      userId: url.searchParams.get('userId') || null,
      role: url.searchParams.get('role') || 'user',
    };
    clients.add(client);

    const welcome = JSON.stringify({
      type: 'ws_connected',
      timestamp: new Date().toISOString(),
    });
    socket.write(encodeTextFrame(welcome));

    socket.on('data', (buf) => {
      // Respond to WebSocket close frames (opcode 0x8) or ping frames (opcode 0x9)
      if (!buf || buf.length < 2) return;
      const opcode = buf[0] & 0x0f;
      if (opcode === 0x8) {
        clients.delete(client);
        socket.end();
      } else if (opcode === 0x9) {
        const pong = Buffer.from([0x8a, 0x00]);
        socket.write(pong);
      }
    });

    const cleanup = () => clients.delete(client);
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  function broadcastEvent(event, targetUserIds = null) {
    const frame = encodeTextFrame(JSON.stringify(event));
    for (const client of clients) {
      if (client.socket.destroyed) {
        clients.delete(client);
        continue;
      }
      if (Array.isArray(targetUserIds) && targetUserIds.length > 0) {
        if (!client.userId || !targetUserIds.includes(client.userId)) {
          continue;
        }
      }
      try {
        client.socket.write(frame);
      } catch {
        clients.delete(client);
      }
    }
  }

  return { broadcastEvent, getClientCount: () => clients.size };
}

module.exports = { attachWebSocketServer };
