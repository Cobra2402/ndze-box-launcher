const fs = require('fs');
const path = require('path');

// Pure Node.js Uncompressed Minecraft Java Edition NBT Reader & Writer for servers.dat
const TAG = {
  END: 0,
  BYTE: 1,
  SHORT: 2,
  INT: 3,
  LONG: 4,
  FLOAT: 5,
  DOUBLE: 6,
  BYTE_ARRAY: 7,
  STRING: 8,
  LIST: 9,
  COMPOUND: 10,
  INT_ARRAY: 11,
  LONG_ARRAY: 12
};

// ==================== NBT READER ====================
class NbtReader {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }
  readByte() { const v = this.buf.readInt8(this.pos); this.pos += 1; return v; }
  readUByte() { const v = this.buf.readUInt8(this.pos); this.pos += 1; return v; }
  readShort() { const v = this.buf.readInt16BE(this.pos); this.pos += 2; return v; }
  readUShort() { const v = this.buf.readUInt16BE(this.pos); this.pos += 2; return v; }
  readInt() { const v = this.buf.readInt32BE(this.pos); this.pos += 4; return v; }
  readString() {
    const len = this.readUShort();
    const s = this.buf.subarray(this.pos, this.pos + len).toString('utf8');
    this.pos += len;
    return s;
  }
  readPayload(type) {
    switch (type) {
      case TAG.BYTE: return { type, value: this.readByte() };
      case TAG.SHORT: return { type, value: this.readShort() };
      case TAG.INT: return { type, value: this.readInt() };
      case TAG.LONG: { const v = this.buf.subarray(this.pos, this.pos + 8); this.pos += 8; return { type, value: Buffer.from(v) }; }
      case TAG.FLOAT: { const v = this.buf.readFloatBE(this.pos); this.pos += 4; return { type, value: v }; }
      case TAG.DOUBLE: { const v = this.buf.readDoubleBE(this.pos); this.pos += 8; return { type, value: v }; }
      case TAG.BYTE_ARRAY: { const n = this.readInt(); const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return { type, value: Buffer.from(v) }; }
      case TAG.STRING: return { type, value: this.readString() };
      case TAG.LIST: {
        const elemType = this.readUByte();
        const count = this.readInt();
        const items = [];
        for (let i = 0; i < count; i++) items.push(this.readPayload(elemType));
        return { type, elemType, value: items };
      }
      case TAG.COMPOUND: {
        const map = {};
        while (this.pos < this.buf.length) {
          const t = this.readUByte();
          if (t === TAG.END) break;
          const name = this.readString();
          map[name] = this.readPayload(t);
        }
        return { type, value: map };
      }
      case TAG.INT_ARRAY: { const n = this.readInt(); const v = this.buf.subarray(this.pos, this.pos + n * 4); this.pos += n * 4; return { type, value: Buffer.from(v) }; }
      case TAG.LONG_ARRAY: { const n = this.readInt(); const v = this.buf.subarray(this.pos, this.pos + n * 8); this.pos += n * 8; return { type, value: Buffer.from(v) }; }
      default: throw new Error(`Unknown NBT tag ${type}`);
    }
  }
  readRoot() {
    const t = this.readUByte();
    if (t !== TAG.COMPOUND) throw new Error('Root NBT tag must be COMPOUND');
    const name = this.readString();
    const payload = this.readPayload(TAG.COMPOUND);
    return { name, payload };
  }
}

// ==================== NBT WRITER ====================
class NbtWriter {
  constructor() { this.chunks = []; }
  writeUByte(v) { const b = Buffer.alloc(1); b.writeUInt8(v & 0xff, 0); this.chunks.push(b); }
  writeByte(v) { const b = Buffer.alloc(1); b.writeInt8(v, 0); this.chunks.push(b); }
  writeShort(v) { const b = Buffer.alloc(2); b.writeInt16BE(v, 0); this.chunks.push(b); }
  writeInt(v) { const b = Buffer.alloc(4); b.writeInt32BE(v, 0); this.chunks.push(b); }
  writeString(s) {
    const strBuf = Buffer.from(String(s || ''), 'utf8');
    const lenBuf = Buffer.alloc(2);
    lenBuf.writeUInt16BE(strBuf.length, 0);
    this.chunks.push(lenBuf, strBuf);
  }
  writePayload(node) {
    switch (node.type) {
      case TAG.BYTE: this.writeByte(node.value); break;
      case TAG.SHORT: this.writeShort(node.value); break;
      case TAG.INT: this.writeInt(node.value); break;
      case TAG.LONG: this.chunks.push(node.value); break;
      case TAG.FLOAT: { const b = Buffer.alloc(4); b.writeFloatBE(node.value, 0); this.chunks.push(b); break; }
      case TAG.DOUBLE: { const b = Buffer.alloc(8); b.writeDoubleBE(node.value, 0); this.chunks.push(b); break; }
      case TAG.BYTE_ARRAY: this.writeInt(node.value.length); this.chunks.push(node.value); break;
      case TAG.STRING: this.writeString(node.value); break;
      case TAG.LIST: {
        const items = node.value || [];
        this.writeUByte(items.length === 0 ? TAG.END : (node.elemType ?? TAG.COMPOUND));
        this.writeInt(items.length);
        for (const it of items) this.writePayload(it);
        break;
      }
      case TAG.COMPOUND: {
        for (const [k, v] of Object.entries(node.value || {})) {
          this.writeUByte(v.type);
          this.writeString(k);
          this.writePayload(v);
        }
        this.writeUByte(TAG.END);
        break;
      }
      case TAG.INT_ARRAY: this.writeInt(node.value.length / 4); this.chunks.push(node.value); break;
      case TAG.LONG_ARRAY: this.writeInt(node.value.length / 8); this.chunks.push(node.value); break;
      default: throw new Error(`Unsupported NBT write tag ${node.type}`);
    }
  }
  writeRoot(name, compoundPayload) {
    this.writeUByte(TAG.COMPOUND);
    this.writeString(name);
    this.writePayload(compoundPayload);
    return Buffer.concat(this.chunks);
  }
}

function loadServerIconBase64() {
  const iconPath = path.join(__dirname, '..', 'assets', 'server-icon.png');
  if (!fs.existsSync(iconPath)) return null;
  // Minecraft servers.dat requires pure Base64 of a 64x64 PNG without newlines or data URI prefix
  return fs.readFileSync(iconPath).toString('base64').replace(/[\r\n\s]/g, '');
}

function makeServerEntry({ name, ip, iconBase64 }) {
  const fields = {
    name: { type: TAG.STRING, value: name },
    ip: { type: TAG.STRING, value: ip },
    acceptTextures: { type: TAG.BYTE, value: 1 },
    hidden: { type: TAG.BYTE, value: 0 }
  };
  if (iconBase64) {
    fields.icon = { type: TAG.STRING, value: iconBase64 };
  }
  return { type: TAG.COMPOUND, value: fields };
}

function readServersList(serversDatPath) {
  if (!fs.existsSync(serversDatPath)) return [];
  try {
    const buf = fs.readFileSync(serversDatPath);
    if (buf.length < 4) return [];
    const root = new NbtReader(buf).readRoot();
    const listNode = root.payload?.value?.servers;
    if (!listNode || listNode.type !== TAG.LIST || !Array.isArray(listNode.value)) return [];
    return listNode.value;
  } catch {
    return [];
  }
}

/**
 * Ensures NDZE BOX (mc.ndze.com) with its 64x64 logo is pinned at slot #1 in Minecraft's servers.dat
 * while preserving all other servers added by the player!
 */
function ensureNdzeServerPinned(gameDir, serverHost = 'mc.ndze.com', serverPort = 25565) {
  fs.mkdirSync(gameDir, { recursive: true });
  const datPath = path.join(gameDir, 'servers.dat');
  const ipStr = Number(serverPort) && Number(serverPort) !== 25565
    ? `${serverHost}:${serverPort}`
    : serverHost;

  const existing = readServersList(datPath);
  const targetLower = ipStr.toLowerCase();

  // Keep player's own other servers untouched, remove any old duplicate of mc.ndze.com
  const others = existing.filter(entry => {
    const ipVal = String(entry?.value?.ip?.value || '').trim().toLowerCase();
    return ipVal && ipVal !== targetLower && ipVal !== `${targetLower}:25565`;
  });

  const ndzeEntry = makeServerEntry({
    name: '\u00A7a\u00A7lNDZE \u00A78\u2022 \u00A7fmc.ndze.com',
    ip: ipStr,
    iconBase64: loadServerIconBase64()
  });

  const combined = [ndzeEntry, ...others];
  const rootCompound = {
    type: TAG.COMPOUND,
    value: {
      servers: {
        type: TAG.LIST,
        elemType: TAG.COMPOUND,
        value: combined
      }
    }
  };

  const binary = new NbtWriter().writeRoot('', rootCompound);
  fs.writeFileSync(datPath, binary);
  return { datPath, count: combined.length, hasIcon: Boolean(ndzeEntry.value.icon) };
}

module.exports = {
  readServersList,
  ensureNdzeServerPinned
};
