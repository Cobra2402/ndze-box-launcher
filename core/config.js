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
  { id: '1.21.4', label: '1.21.4', tag: 'Рекомендуемая', javaMajor: 21 },
  { id: '1.21.11', label: '1.21.11', tag: 'Новая 1.21', javaMajor: 21 },
  { id: '26.3', label: '26.3', tag: 'Java 25 (авто)', javaMajor: 25 }
];

const SUPPORTED_IDS = new Set(SUPPORTED_VERSIONS.map(v => v.id));

const TOTAL_RAM_MB = Math.floor(os.totalmem() / (1024 * 1024));
const RECOMMENDED_RAM_MB = Math.min(6144, Math.max(2048, Math.floor(TOTAL_RAM_MB * 0.3 / 512) * 512));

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
  enabledMods: {
    'fabric-api': true,
    'sodium': true,
    'lithium': true,
    'ferrite-core': true,
    'immediatelyfast': true,
    'entityculling': true,
    'modmenu': true,
    'appleskin': true
  },
  accentTheme: 'cyber-gold',
  bgStyle: 'clean', // clean | grid | gradient (clean default for zero GPU lag)
  neonGlow: false
};

const VALID_BG_STYLES = new Set(['clean', 'grid', 'gradient']);

function sanitizeBgStyle(bg) {
  return VALID_BG_STYLES.has(bg) ? bg : 'clean';
}

function sanitizeVersion(ver) {
  return SUPPORTED_IDS.has(ver) ? ver : '1.21.4';
}

function getVersionGameDir(version) {
  const safe = sanitizeVersion(version);
  return path.join(INSTANCES_DIR, safe);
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
      const merged = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        selectedVersion: sanitizeVersion(parsed.selectedVersion),
        bgStyle: sanitizeBgStyle(parsed.bgStyle),
        serverHost: (!parsed.serverHost || parsed.serverHost === 'localhost') ? 'mc.ndze.com' : parsed.serverHost,
        enabledMods: {
          ...DEFAULT_SETTINGS.enabledMods,
          ...(parsed.enabledMods || {})
        }
      };
      return merged;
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
    selectedVersion: sanitizeVersion(settings.selectedVersion)
  };
  ensureDirs(safe.selectedVersion);
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(safe, null, 2), 'utf8');
}

function getSystemInfo(selectedVersion = '1.21.4') {
  return {
    totalRamMb: TOTAL_RAM_MB,
    recommendedRamMb: RECOMMENDED_RAM_MB,
    maxSelectableRamMb: Math.min(16384, Math.max(2048, Math.floor((TOTAL_RAM_MB - 2048) / 512) * 512)),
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
