const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DATA_ROOT = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'NDZEBoxLauncher'
);
const GAME_DIR = path.join(APP_DATA_ROOT, 'game');
const SETTINGS_PATH = path.join(APP_DATA_ROOT, 'settings.json');

const TOTAL_RAM_MB = Math.floor(os.totalmem() / (1024 * 1024));
const RECOMMENDED_RAM_MB = Math.min(8192, Math.max(2048, Math.floor(TOTAL_RAM_MB * 0.35 / 512) * 512));

const DEFAULT_SETTINGS = {
  username: 'NdzePlayer',
  serverHost: 'mc.ndze.com',
  serverPort: 25565,
  autoConnect: true,
  ramMb: RECOMMENDED_RAM_MB,
  javaPath: '',
  closeOnLaunch: false,
  resolutionWidth: 1280,
  resolutionHeight: 720,
  fullscreen: false,
  jvmPreset: 'pvp-g1gc', // pvp-g1gc | low-ram | zgc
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
  customSkinUrl: '',
  accentTheme: 'cyber-gold',
  bgStyle: 'grid-orbs', // grid-orbs | aurora | clean
  neonGlow: true
};

function ensureDirs() {
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  fs.mkdirSync(GAME_DIR, { recursive: true });
  fs.mkdirSync(path.join(GAME_DIR, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(GAME_DIR, 'resourcepacks'), { recursive: true });
  fs.mkdirSync(path.join(GAME_DIR, 'logs'), { recursive: true });
}

function loadSettings() {
  ensureDirs();
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      const merged = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        serverHost: (!parsed.serverHost || parsed.serverHost === 'localhost') ? 'mc.ndze.com' : parsed.serverHost,
        enabledMods: {
          ...DEFAULT_SETTINGS.enabledMods,
          ...(parsed.enabledMods || {})
        }
      };
      return merged;
    }
  } catch {
    // Fallback to defaults on corrupted file
  }
  saveSettings(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, enabledMods: { ...DEFAULT_SETTINGS.enabledMods } };
}

function saveSettings(settings) {
  ensureDirs();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
}

function getSystemInfo() {
  return {
    totalRamMb: TOTAL_RAM_MB,
    recommendedRamMb: RECOMMENDED_RAM_MB,
    maxSelectableRamMb: Math.min(16384, Math.max(2048, Math.floor((TOTAL_RAM_MB - 2048) / 512) * 512)),
    cpuModel: (os.cpus()[0]?.model || 'Unknown CPU').trim(),
    cpuCores: os.cpus().length,
    appDataRoot: APP_DATA_ROOT,
    gameDir: GAME_DIR
  };
}

module.exports = {
  APP_DATA_ROOT,
  GAME_DIR,
  SETTINGS_PATH,
  DEFAULT_SETTINGS,
  ensureDirs,
  loadSettings,
  saveSettings,
  getSystemInfo
};
