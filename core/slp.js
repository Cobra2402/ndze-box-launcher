const net = require('net');

function writeVarInt(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf, offset) {
  let numRead = 0;
  let result = 0;
  while (true) {
    if (offset + numRead >= buf.length) return null;
    const read = buf[offset + numRead];
    result |= (read & 0x7f) << (7 * numRead);
    numRead++;
    if (numRead > 5) throw new Error('VarInt too big');
    if ((read & 0x80) === 0) return { value: result, length: numRead };
  }
}

function packPacket(packetId, payload) {
  const idBuf = writeVarInt(packetId);
  const body = Buffer.concat([idBuf, payload]);
  return Buffer.concat([writeVarInt(body.length), body]);
}

function flattenMotd(desc) {
  if (!desc) return '';
  if (typeof desc === 'string') return desc.replace(/§[0-9a-fk-or]/gi, '').trim();
  let out = desc.text || '';
  if (Array.isArray(desc.extra)) {
    for (const part of desc.extra) out += flattenMotd(part);
  }
  return out.replace(/§[0-9a-fk-or]/gi, '').trim();
}

function pingServer(host, port = 25565, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let finished = false;
    let recv = Buffer.alloc(0);

    const done = (result) => {
      if (finished) return;
      finished = true;
      try { socket.destroy(); } catch {}
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => done({ online: false, error: 'timeout' }));
    socket.on('error', (err) => done({ online: false, error: err.code || err.message }));

    socket.on('connect', () => {
      const hostBuf = Buffer.from(host, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port, 0);
      const handshakePayload = Buffer.concat([
        writeVarInt(769), // 1.21.4 protocol
        writeVarInt(hostBuf.length),
        hostBuf,
        portBuf,
        writeVarInt(1) // next state: status
      ]);
      const handshake = packPacket(0x00, handshakePayload);
      const statusRequest = packPacket(0x00, Buffer.alloc(0));
      socket.write(Buffer.concat([handshake, statusRequest]));
    });

    socket.on('data', (chunk) => {
      recv = Buffer.concat([recv, chunk]);
      try {
        const pktLen = readVarInt(recv, 0);
        if (!pktLen) return;
        const totalNeeded = pktLen.length + pktLen.value;
        if (recv.length < totalNeeded) return;

        let pos = pktLen.length;
        const pktId = readVarInt(recv, pos);
        if (!pktId || pktId.value !== 0x00) {
          return done({ online: false, error: 'invalid_packet' });
        }
        pos += pktId.length;
        const strLen = readVarInt(recv, pos);
        if (!strLen) return;
        pos += strLen.length;

        const jsonStr = recv.subarray(pos, pos + strLen.value).toString('utf8');
        const data = JSON.parse(jsonStr);
        const pingMs = Math.max(1, Date.now() - started);

        done({
          online: true,
          pingMs,
          playersOnline: data.players?.online ?? 0,
          playersMax: data.players?.max ?? 0,
          versionName: data.version?.name || '1.21.4',
          motd: flattenMotd(data.description)
        });
      } catch (err) {
        done({ online: false, error: err.message });
      }
    });
  });
}

module.exports = { pingServer };
