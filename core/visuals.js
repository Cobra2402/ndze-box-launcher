const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ==================== PURE NODE MINIMAL PNG ENCODER ====================
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function createCanvas(w, h) {
  const data = Buffer.alloc(w * h * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  };
  const fillRect = (x0, y0, rw, rh, r, g, b, a = 255) => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) setPx(x, y, r, g, b, a);
    }
  };
  return { w, h, data, setPx, fillRect, toPng: () => encodePngRgba(w, h, data) };
}

// ==================== PURE NODE ZIP WRITER (STORE) ====================
function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ==================== MINIMALIST PVP TEXTURE GENERATORS ====================
const THEME_RGB = {
  'cyber-gold': [245, 179, 1],
  'neon-cyan': [0, 216, 245],
  'crimson-pvp': [255, 59, 92],
  'emerald-matrix': [16, 185, 129],
  'amethyst-void': [168, 85, 247],
  'sakura-pink': [244, 114, 182],
  'arctic-ice': [125, 211, 252],
  'inferno-lava': [249, 115, 22],
  'netherite-dark': [212, 163, 115],
  'stealth-mono': [241, 245, 249],
  'tokyo-neon': [255, 42, 133],
  'cyber-lime': [163, 230, 53],
  'discord-blurple': [88, 101, 242],
  'royal-violet': [139, 92, 246],
  'sunset-coral': [251, 113, 133],
  'ocean-deep': [14, 165, 233],
  'gold-obsidian': [234, 179, 8],
  'mint-frost': [52, 211, 153],
  'blood-moon': [220, 38, 38],
  'cyber-amber': [245, 158, 11],
  'plasma-blue': [59, 130, 246],
  'venom-green': [34, 197, 94],
  'rose-gold': [244, 63, 94],
  'midnight-indigo': [99, 102, 241]
};

function makeCrosshairPng(style) {
  const c = createCanvas(15, 15);
  if (style === 'dot') {
    c.fillRect(6, 6, 3, 3, 255, 255, 255, 255);
  } else if (style === 'plus') {
    for (let d = -3; d <= 3; d++) {
      c.setPx(7 + d, 7, 255, 255, 255, 255);
      c.setPx(7, 7 + d, 255, 255, 255, 255);
    }
  } else {
    // Minimalist thin gap crosshair (pro PvP style)
    for (const d of [-5, -4, -3, 3, 4, 5]) {
      c.setPx(7 + d, 7, 255, 255, 255, 255);
      c.setPx(7, 7 + d, 255, 255, 255, 255);
    }
    c.setPx(7, 7, 255, 255, 255, 220);
  }
  return c.toPng();
}

function makeMinimalHotbarPng() {
  const c = createCanvas(182, 22);
  // Translucent dark obsidian fill
  c.fillRect(1, 1, 180, 20, 10, 13, 20, 175);
  // Subtle crisp 1px outer border
  c.fillRect(0, 0, 182, 1, 60, 72, 95, 210);
  c.fillRect(0, 21, 182, 1, 60, 72, 95, 210);
  c.fillRect(0, 0, 1, 22, 60, 72, 95, 210);
  c.fillRect(181, 0, 1, 22, 60, 72, 95, 210);
  // Slot dividers
  for (let s = 1; s < 9; s++) {
    c.fillRect(s * 20, 2, 1, 18, 45, 55, 74, 140);
  }
  return c.toPng();
}

function makeHotbarSelectionPng(rgb) {
  const [r, g, b] = rgb;
  const c = createCanvas(24, 24);
  // Clean 2px accent frame with soft inner tint
  c.fillRect(2, 2, 20, 20, r, g, b, 34);
  c.fillRect(0, 0, 24, 2, r, g, b, 245);
  c.fillRect(0, 22, 24, 2, r, g, b, 245);
  c.fillRect(0, 0, 2, 24, r, g, b, 245);
  c.fillRect(22, 0, 2, 24, r, g, b, 245);
  return c.toPng();
}

function makeLowFirePng(rgb) {
  // 16x16 low flame sitting cleanly in the bottom 5px so it never blocks PvP vision
  const [ar, ag, ab] = rgb;
  const c = createCanvas(16, 16);
  for (let x = 0; x < 16; x++) {
    const h = 3 + ((x * 7 + 3) % 4); // 3..6px tall only
    for (let dy = 0; dy < h; dy++) {
      const y = 15 - dy;
      const ratio = dy / Math.max(1, h);
      const r = Math.min(255, Math.round(ar + (255 - ar) * (1 - ratio) * 0.5));
      const g = Math.min(255, Math.round(ag * (1 - ratio * 0.35)));
      const b = Math.min(255, Math.round(ab * (1 - ratio * 0.5)));
      const a = Math.round(220 * (1 - ratio * 0.45));
      c.setPx(x, y, r, g, b, a);
    }
  }
  return c.toPng();
}

function makeTransparentPng() {
  return createCanvas(16, 16).toPng();
}

const PACK_NAME = 'NDZE-Minimal-Visuals.zip';

function ensureMinimalVisualsPack(gameDir, settings) {
  const visuals = settings.visuals || {};
  const enabled = visuals.enabled !== false;
  const rpDir = path.join(gameDir, 'resourcepacks');
  fs.mkdirSync(rpDir, { recursive: true });
  const zipPath = path.join(rpDir, PACK_NAME);

  if (!enabled) {
    try { if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch {}
    syncOptionsResourcePack(gameDir, false, visuals, Boolean(settings.potatoMode));
    return { enabled: false, path: zipPath };
  }

  const rgb = THEME_RGB[settings.accentTheme] || THEME_RGB['cyber-gold'];
  const entries = [
    {
      name: 'pack.mcmeta',
      data: JSON.stringify({
        pack: {
          pack_format: 46,
          supported_formats: { min_inclusive: 34, max_inclusive: 99 },
          description: '\u00A7a\u00A7lNDZE \u00A77Minimalist PvP Visuals'
        }
      }, null, 2)
    }
  ];

  // Include official NDZE pack icon
  const iconSrc = path.join(__dirname, '..', 'assets', 'server-icon.png');
  if (fs.existsSync(iconSrc)) {
    entries.push({ name: 'pack.png', data: fs.readFileSync(iconSrc) });
  }

  if (visuals.crosshair && visuals.crosshair !== 'vanilla') {
    entries.push({
      name: 'assets/minecraft/textures/gui/sprites/hud/crosshair.png',
      data: makeCrosshairPng(visuals.crosshair)
    });
  }

  if (visuals.minimalHotbar !== false) {
    entries.push({
      name: 'assets/minecraft/textures/gui/sprites/hud/hotbar.png',
      data: makeMinimalHotbarPng()
    });
    entries.push({
      name: 'assets/minecraft/textures/gui/sprites/hud/hotbar_selection.png',
      data: makeHotbarSelectionPng(rgb)
    });
  }

  if (visuals.lowFire !== false) {
    const firePng = makeLowFirePng(rgb);
    const fireMeta = JSON.stringify({ animation: { frametime: 2 } });
    entries.push({ name: 'assets/minecraft/textures/block/fire_0.png', data: firePng });
    entries.push({ name: 'assets/minecraft/textures/block/fire_0.png.mcmeta', data: fireMeta });
    entries.push({ name: 'assets/minecraft/textures/block/fire_1.png', data: firePng });
    entries.push({ name: 'assets/minecraft/textures/block/fire_1.png.mcmeta', data: fireMeta });
  }

  if (visuals.clearOverlay !== false) {
    const clearPng = makeTransparentPng();
    entries.push({ name: 'assets/minecraft/textures/misc/pumpkinblur.png', data: clearPng });
    entries.push({ name: 'assets/minecraft/textures/misc/vignette.png', data: clearPng });
  }

  fs.writeFileSync(zipPath, createZipBuffer(entries));
  syncOptionsResourcePack(gameDir, true, visuals, Boolean(settings.potatoMode));
  return { enabled: true, path: zipPath, entriesCount: entries.length };
}

function syncOptionsResourcePack(gameDir, enablePack, visuals = {}, potatoMode = false) {
  const optPath = path.join(gameDir, 'options.txt');
  const packEntry = `"file/${PACK_NAME}"`;
  let lines = [];

  if (fs.existsSync(optPath)) {
    lines = fs.readFileSync(optPath, 'utf8').split(/\r?\n/).filter(Boolean);
  } else {
    lines = [
      'lang:ru_ru',
      `renderDistance:${potatoMode ? 6 : 10}`,
      `simulationDistance:${potatoMode ? 5 : 6}`,
      `maxFps:${potatoMode ? 120 : 260}`,
      'enableVsync:false',
      'entityShadows:false',
      'bobView:false',
      'tutorialStep:none'
    ];
  }

  const map = new Map();
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0) map.set(line.slice(0, idx), line.slice(idx + 1));
  }

  // Ultra Low-End PC ("Potato Mode") Minecraft options tuning
  if (potatoMode) {
    map.set('renderDistance', '6');
    map.set('simulationDistance', '5');
    map.set('entityDistanceScaling', '0.5');
    map.set('particles', '2'); // Minimal
    map.set('biomeBlendRadius', '0');
    map.set('entityShadows', 'false');
    map.set('ao', 'false');
    map.set('mipmapLevels', '0');
    map.set('enableVsync', 'false');
    map.set('bobView', 'false');
  } else if (visuals.cleanCamera !== false) {
    map.set('bobView', 'false');
    map.set('entityShadows', 'false');
    map.set('damageTiltStrength', '0.25');
    map.set('fovEffectScale', '0.5');
    map.set('darknessEffectScale', '0.35');
  }

  // Register or remove NDZE-Minimal-Visuals.zip in resourcePacks array cleanly
  let rpRaw = map.get('resourcePacks') || '["vanilla","fabric"]';
  try {
    let arr = JSON.parse(rpRaw);
    if (!Array.isArray(arr)) arr = ['vanilla', 'fabric'];
    arr = arr.filter(x => x !== `file/${PACK_NAME}`);
    if (enablePack) arr.push(`file/${PACK_NAME}`);
    map.set('resourcePacks', JSON.stringify(arr));
  } catch {
    map.set('resourcePacks', enablePack ? `["vanilla","fabric",${packEntry}]` : '["vanilla","fabric"]');
  }

  const out = Array.from(map.entries()).map(([k, v]) => `${k}:${v}`).join('\n') + '\n';
  fs.writeFileSync(optPath, out, 'utf8');
}

function seedVulkanConfig(gameDir, potatoMode = false) {
  const cfgDir = path.join(gameDir, 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const vkPath = path.join(cfgDir, 'vulkanmod_settings.json');
  if (fs.existsSync(vkPath) && !potatoMode) return;
  const vkDefaults = {
    frameQueueSize: 2,
    device: -1,
    ambientOcclusion: potatoMode ? 0 : 1,
    biomeBlendRadius: potatoMode ? 0 : 2,
    advCulling: 2,
    indirectDraw: true,
    uniqueOpaqueLayer: true,
    backfaceCulling: true,
    entityCulling: true
  };
  try { fs.writeFileSync(vkPath, JSON.stringify(vkDefaults, null, 2), 'utf8'); } catch {}
}

module.exports = {
  PACK_NAME,
  ensureMinimalVisualsPack,
  seedVulkanConfig
};
