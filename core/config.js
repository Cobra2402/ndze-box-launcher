const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DATA_ROOT = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'NDZEBoxLauncher'
);
const SHARED_DIR = path.join(APP_DATA_ROOT, 'shared');
const INSTANCES_DIR = path.join(APP_DATA_ROOT, 'instances');
const RUNTIMES_DIR = path.join(APP_DATA_ROOT, 'runtimes');
const SETTINGS_PATH = path.join(APP_DATA_ROOT, 'settings.json');

const SUPPORTED_VERSIONS = [
  { id: '1.21.4', label: '1.21.4', tag: 'Vulkan • Рекомендуемая', javaMajor: 21, vulkan: true },
  { id: '1.21.11', label: '1.21.11', tag: 'Vulkan • Новая 1.21', javaMajor: 21, vulkan: true },
  { id: '26.3', label: '26.3', tag: 'Sodium • Java 25', javaMajor: 25, vulkan: false }
];

const SUPPORTED_IDS = new Set(SUPPORTED_VERSIONS.map(v => v.id));
const VALID_BG_STYLES = new Set(['wallpaper', 'clean', 'grid', 'gradient']);
const VALID_WALLPAPERS = new Set(['cyber-anime', 'samurai-neon', 'sakura-gamer', 'custom', 'none']);
const VALID_RADIUS = new Set(['sharp', 'md', 'round']);
const VALID_FONTS = new Set(['sans', 'mono', 'rounded']);
const VALID_DENSITY = new Set(['compact', 'normal', 'large']);
const VALID_SIDEBAR = new Set(['left', 'right']);
const VALID_PLAY_BTN = new Set(['solid', 'gradient', 'outline']);
const VALID_JVM_PRESETS = new Set(['pvp-g1gc', 'zgc', 'low-ram']);
const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]{1,128}$/;

function sanitizeAppDataFilePath(p) {
  if (!p || typeof p !== 'string') return '';
  const resolved = path.resolve(p);
  const rootWithSep = path.resolve(APP_DATA_ROOT) + path.sep;
  return resolved.toLowerCase().startsWith(rootWithSep.toLowerCase()) ? resolved : '';
}

function sanitizeHost(h) {
  const trimmed = String(h || '').trim();
  if (!trimmed || trimmed === 'localhost' || !SAFE_HOST_REGEX.test(trimmed)) return 'mc.ndze.com';
  return trimmed;
}

const TOTAL_RAM_MB = Math.floor(os.totalmem() / (1024 * 1024));
const MAX_SELECTABLE_RAM_MB = Math.min(16384, Math.max(2048, Math.floor((TOTAL_RAM_MB - 2048) / 512) * 512));
const RECOMMENDED_RAM_MB = Math.min(MAX_SELECTABLE_RAM_MB, Math.min(6144, Math.max(2048, Math.floor(TOTAL_RAM_MB * 0.3 / 512) * 512)));

const DEFAULT_SETTINGS = {
  username: 'NdzePlayer',
  selectedVersion: '1.21.4',
  serverHost: 'mc.ndze.com',
  serverPort: 25565,
  autoConnect: true,
  ramMb: RECOMMENDED_RAM_MB,
  javaPath: '',
  closeOnLaunch: true,
  resolutionWidth: 1280,
  resolutionHeight: 720,
  fullscreen: false,
  jvmPreset: 'pvp-g1gc',
  renderEngine: 'vulkan', // vulkan (VulkanMod) | opengl (Sodium)
  potatoMode: false, // Ultra-low-spec PC mode (6 chunks, min particles, 0 shadows, 0 animations)
  highPriority: true, // Boost javaw.exe to AboveNormal Windows priority for smooth PvP frames
  enabledMods: {
    'fabric-api': true,
    'vulkanmod': true,
    'sodium': true,
    'lithium': true,
    'ferrite-core': true,
    'immediatelyfast': true,
    'entityculling': true,
    'badoptimizations': true,
    'krypton': true,
    'dynamic-fps': true,
    'modmenu': true,
    'appleskin': true
  },
  visuals: {
    enabled: true,
    crosshair: 'cross', // cross | dot | plus | vanilla
    minimalHotbar: true,
    lowFire: true,
    clearOverlay: true,
    cleanCamera: true
  },
  // Rich Customization Options
  accentTheme: 'cyber-gold',
  bgStyle: 'wallpaper',
  wallpaperId: 'cyber-anime',
  customWallpaperPath: '',
  customAvatarPath: '',
  wallpaperDim: 68,
  neonGlow: false,
  borderRadius: 'md',
  fontStyle: 'sans',
  uiDensity: 'normal',
  sidebarPosition: 'left',
  playBtnStyle: 'solid'
};

function sanitizeVersion(ver) { return SUPPORTED_IDS.has(ver) ? ver : '1.21.4'; }
function sanitizeEnum(val, set, fallback) { return set.has(val) ? val : fallback; }

function getVersionGameDir(version) {
  return path.join(INSTANCES_DIR, sanitizeVersion(version));
}

function ensureDirs(version = '1.21.4') {
  const gameDir = getVersionGameDir(version);
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  fs.mkdirSync(SHARED_DIR, { recursive: true });
  fs.mkdirSync(RUNTIMES_DIR, { recursive: true });
  fs.mkdirSync(gameDir, { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'resourcepacks'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'logs'), { recursive: true });
  return gameDir;
}

function loadSettings() {
  ensureDirs('1.21.4');
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        selectedVersion: sanitizeVersion(parsed.selectedVersion),
        bgStyle: sanitizeEnum(parsed.bgStyle, VALID_BG_STYLES, 'wallpaper'),
        wallpaperId: sanitizeEnum(parsed.wallpaperId, VALID_WALLPAPERS, 'cyber-anime'),
        borderRadius: sanitizeEnum(parsed.borderRadius, VALID_RADIUS, 'md'),
        fontStyle: sanitizeEnum(parsed.fontStyle, VALID_FONTS, 'sans'),
        uiDensity: sanitizeEnum(parsed.uiDensity, VALID_DENSITY, 'normal'),
        sidebarPosition: sanitizeEnum(parsed.sidebarPosition, VALID_SIDEBAR, 'left'),
        playBtnStyle: sanitizeEnum(parsed.playBtnStyle, VALID_PLAY_BTN, 'solid'),
        wallpaperDim: Math.max(25, Math.min(92, Number(parsed.wallpaperDim) || 68)),
        ramMb: Math.max(1536, Math.min(MAX_SELECTABLE_RAM_MB, Number(parsed.ramMb) || RECOMMENDED_RAM_MB)),
        resolutionWidth: Math.max(640, Math.min(3840, Number(parsed.resolutionWidth) || 1280)),
        resolutionHeight: Math.max(480, Math.min(2160, Number(parsed.resolutionHeight) || 720)),
        jvmPreset: sanitizeEnum(parsed.jvmPreset, VALID_JVM_PRESETS, 'pvp-g1gc'),
        serverHost: sanitizeHost(parsed.serverHost),
        serverPort: Math.max(1, Math.min(65535, Number(parsed.serverPort) || 25565)),
        customWallpaperPath: sanitizeAppDataFilePath(parsed.customWallpaperPath),
        customAvatarPath: sanitizeAppDataFilePath(parsed.customAvatarPath),
        renderEngine: parsed.renderEngine === 'opengl' ? 'opengl' : 'vulkan',
        potatoMode: Boolean(parsed.potatoMode),
        highPriority: parsed.highPriority !== false,
        enabledMods: {
          ...DEFAULT_SETTINGS.enabledMods,
          ...(parsed.enabledMods || {})
        },
        visuals: {
          ...DEFAULT_SETTINGS.visuals,
          ...(parsed.visuals || {})
        }
      };
    }
  } catch {
    // fallback
  }
  saveSettings(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, enabledMods: { ...DEFAULT_SETTINGS.enabledMods } };
}

function saveSettings(settings) {
  const safe = {
    ...settings,
    selectedVersion: sanitizeVersion(settings.selectedVersion),
    bgStyle: sanitizeEnum(settings.bgStyle, VALID_BG_STYLES, 'wallpaper'),
    wallpaperId: sanitizeEnum(settings.wallpaperId, VALID_WALLPAPERS, 'cyber-anime'),
    borderRadius: sanitizeEnum(settings.borderRadius, VALID_RADIUS, 'md'),
    fontStyle: sanitizeEnum(settings.fontStyle, VALID_FONTS, 'sans'),
    uiDensity: sanitizeEnum(settings.uiDensity, VALID_DENSITY, 'normal'),
    sidebarPosition: sanitizeEnum(settings.sidebarPosition, VALID_SIDEBAR, 'left'),
    playBtnStyle: sanitizeEnum(settings.playBtnStyle, VALID_PLAY_BTN, 'solid'),
    jvmPreset: sanitizeEnum(settings.jvmPreset, VALID_JVM_PRESETS, 'pvp-g1gc'),
    ramMb: Math.max(1536, Math.min(MAX_SELECTABLE_RAM_MB, Number(settings.ramMb) || RECOMMENDED_RAM_MB)),
    resolutionWidth: Math.max(640, Math.min(3840, Number(settings.resolutionWidth) || 1280)),
    resolutionHeight: Math.max(480, Math.min(2160, Number(settings.resolutionHeight) || 720)),
    serverHost: sanitizeHost(settings.serverHost),
    serverPort: Math.max(1, Math.min(65535, Number(settings.serverPort) || 25565)),
    customWallpaperPath: sanitizeAppDataFilePath(settings.customWallpaperPath),
    customAvatarPath: sanitizeAppDataFilePath(settings.customAvatarPath)
  };
  ensureDirs(safe.selectedVersion);
  const tmp = `${SETTINGS_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(safe, null, 2), 'utf8');
  try { fs.renameSync(tmp, SETTINGS_PATH); }
  catch { fs.copyFileSync(tmp, SETTINGS_PATH); try { fs.unlinkSync(tmp); } catch {} }
  return safe;
}

function getSystemInfo(selectedVersion = '1.21.4') {
  return {
    totalRamMb: TOTAL_RAM_MB,
    recommendedRamMb: RECOMMENDED_RAM_MB,
    maxSelectableRamMb: MAX_SELECTABLE_RAM_MB,
    cpuModel: (os.cpus()[0]?.model || 'Unknown CPU').trim(),
    cpuCores: os.cpus().length,
    appDataRoot: APP_DATA_ROOT,
    sharedDir: SHARED_DIR,
    runtimesDir: RUNTIMES_DIR,
    gameDir: getVersionGameDir(selectedVersion)
  };
}

module.exports = {
  APP_DATA_ROOT,
  SHARED_DIR,
  INSTANCES_DIR,
  RUNTIMES_DIR,
  SETTINGS_PATH,
  SUPPORTED_VERSIONS,
  DEFAULT_SETTINGS,
  sanitizeVersion,
  getVersionGameDir,
  ensureDirs,
  loadSettings,
  saveSettings,
  getSystemInfo
};
