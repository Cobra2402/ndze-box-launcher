const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const config = require('../core/config');
const { findBestJava, probeJava, clearJavaCache } = require('../core/javaFinder');
const { CURATED_MODS } = require('../core/modrinth');
const { prepareAndLaunch, offlineUuid } = require('../core/gameRunner');
const updater = require('../core/updater');
const auth = require('../core/auth');
const externalAuth = require('../core/externalAuth');
const stats = require('../core/stats');
const { ensureNdzeServerPinned } = require('../core/serversDat');
const { diagnosePc, cleanTempAndLogs } = require('../core/pcOptimizer');

let mainWindow = null;
let gameProcess = null;
let gameStartedAt = null;
let isLaunching = false;
let isUpdating = false;
let activeUser = null;

function writeLauncherLog(level, text) {
  try {
    fs.mkdirSync(config.APP_DATA_ROOT, { recursive: true });
    const line = `[${new Date().toISOString()}] [${level}] ${text}\n`;
    fs.appendFileSync(path.join(config.APP_DATA_ROOT, 'launcher.log'), line, 'utf8');
  } catch {}
}

process.on('uncaughtException', (err) => {
  writeLauncherLog('FATAL', err?.stack || String(err));
  sendToRenderer('game:log', `[ERROR] ${err?.message || String(err)}`);
});

process.on('unhandledRejection', (reason) => {
  writeLauncherLog('REJECTION', reason?.stack || String(reason));
  sendToRenderer('game:log', `[ERROR] ${reason?.message || String(reason)}`);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getWallpaperUrls(settings) {
  const wpDir = path.join(__dirname, '..', 'assets', 'wallpapers');
  const map = {};
  for (const id of ['cyber-anime', 'samurai-neon', 'sakura-gamer']) {
    const jpg = path.join(wpDir, `${id}.jpg`);
    const png = path.join(wpDir, `${id}.png`);
    if (fs.existsSync(jpg)) map[id] = pathToFileURL(jpg).href;
    else if (fs.existsSync(png)) map[id] = pathToFileURL(png).href;
  }
  if (settings.customWallpaperPath && fs.existsSync(settings.customWallpaperPath)) {
    const mtime = Math.floor(fs.statSync(settings.customWallpaperPath).mtimeMs);
    map.custom = `${pathToFileURL(settings.customWallpaperPath).href}?t=${mtime}`;
  }
  return map;
}

function getCustomAvatarUrl(settings) {
  if (settings.customAvatarPath && fs.existsSync(settings.customAvatarPath)) {
    return `${pathToFileURL(settings.customAvatarPath).href}?t=${Math.floor(fs.statSync(settings.customAvatarPath).mtimeMs)}`;
  }
  return '';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 660,
    minWidth: 940,
    minHeight: 600,
    frame: false,
    transparent: false,
    backgroundColor: '#0b0e14',
    resizable: true,
    show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  // Security: block popups and unauthorized external navigations inside launcher window
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('file://')) {
      event.preventDefault();
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeLauncherLog('RENDERER_CRASH', JSON.stringify(details));
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function sendToRenderer(channel, payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
  } catch {}
}

if (gotLock) {
  app.whenReady().then(() => {
    // Enable OS-level Windows DPAPI encryption for Microsoft / Ely.by tokens
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        auth.configureTokenCipher(
          (plain) => safeStorage.encryptString(String(plain || '')).toString('base64'),
          (enc) => safeStorage.decryptString(Buffer.from(String(enc || ''), 'base64'))
        );
      }
    } catch {}
    const s = config.loadSettings();
    for (const v of config.SUPPORTED_VERSIONS) {
      const gDir = config.ensureDirs(v.id);
      try { ensureNdzeServerPinned(gDir, s.serverHost || 'mc.ndze.com', s.serverPort || 25565); } catch {}
    }
    activeUser = auth.getCurrentSession();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

ipcMain.handle('window:minimize', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize(); });
ipcMain.handle('window:close', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); });

ipcMain.handle('app:init', () => {
  const settings = config.loadSettings();
  if (!activeUser) activeUser = auth.getCurrentSession();
  if (activeUser && activeUser.username) {
    settings.username = activeUser.username;
    config.saveSettings(settings);
  }
  const sys = config.getSystemInfo(settings.selectedVersion);
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === settings.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  const javaInfo = findBestJava(settings.javaPath, verObj.javaMajor, config.RUNTIMES_DIR);
  return {
    settings,
    sys,
    javaInfo,
    user: activeUser,
    accounts: auth.listAllAccounts(),
    registeredCount: auth.listRegisteredCount(),
    playerStats: stats.getStatsSummary(),
    pcMetrics: stats.getPcMetrics(),
    screenshots: stats.getRecentScreenshots(4),
    wallpapers: getWallpaperUrls(settings),
    customAvatarUrl: getCustomAvatarUrl(settings),
    supportedVersions: config.SUPPORTED_VERSIONS,
    curatedMods: CURATED_MODS,
    uuid: (activeUser && activeUser.uuid) || offlineUuid((activeUser && activeUser.username) || settings.username || 'NdzePlayer'),
    appVersion: app.getVersion(),
    gameRunning: Boolean(gameProcess),
    isLaunching
  };
});

// ==================== AUTH HANDLERS ====================
ipcMain.handle('auth:checkNick', (_event, username) => {
  return auth.checkUsernameAvailability(username);
});

ipcMain.handle('auth:register', (_event, username, password, remember) => {
  const res = auth.registerAccount(username, password, remember !== false);
  if (res.ok && res.user) {
    activeUser = res.user;
    const s = config.loadSettings();
    s.username = res.user.username;
    config.saveSettings(s);
    return { ...res, uuid: offlineUuid(res.user.username), accounts: auth.listAllAccounts() };
  }
  return res;
});

ipcMain.handle('auth:login', (_event, username, password, remember) => {
  const res = auth.loginAccount(username, password, remember !== false);
  if (res.ok && res.user) {
    activeUser = res.user;
    const s = config.loadSettings();
    s.username = res.user.username;
    config.saveSettings(s);
    return { ...res, uuid: offlineUuid(res.user.username), accounts: auth.listAllAccounts() };
  }
  return res;
});

// Official Microsoft OAuth2 login directly on Microsoft's real site (login.live.com)
let msAuthInFlight = false;
ipcMain.handle('auth:microsoftLogin', async (_event, remember) => {
  if (msAuthInFlight) return { ok: false, error: 'Окно входа Microsoft уже открыто.' };
  msAuthInFlight = true;

  try {
    const authCode = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err, code) => {
        if (settled) return;
        settled = true;
        if (authWin && !authWin.isDestroyed()) authWin.close();
        if (err) reject(err);
        else resolve(code);
      };

      const authWin = new BrowserWindow({
        width: 520,
        height: 670,
        parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
        modal: true,
        autoHideMenuBar: true,
        title: '🔒 https://login.live.com — Официальный вход Microsoft',
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        webPreferences: {
          partition: 'persist:ms-auth-official',
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true
        }
      });

      const handleUrl = (targetUrl) => {
        try {
          const u = new URL(targetUrl);
          if (authWin && !authWin.isDestroyed()) {
            authWin.setTitle(`🔒 ${u.origin}${u.pathname} — Официальный вход Microsoft`);
          }
          if (targetUrl.startsWith(externalAuth.MS_REDIRECT_URI)) {
            const code = u.searchParams.get('code');
            const err = u.searchParams.get('error');
            const errDesc = u.searchParams.get('error_description');
            if (code) return done(null, code);
            if (err) return done(new Error(errDesc || `Microsoft OAuth: ${err}`));
          }
        } catch {}
      };

      authWin.webContents.on('will-redirect', (_e, url) => handleUrl(url));
      authWin.webContents.on('did-navigate', (_e, url) => handleUrl(url));
      authWin.webContents.on('did-navigate-in-page', (_e, url) => handleUrl(url));
      authWin.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\/(login\.live\.com|login\.microsoftonline\.com|account\.live\.com|signup\.live\.com)\//i.test(url)) {
          authWin.loadURL(url);
        }
        return { action: 'deny' };
      });
      authWin.on('closed', () => done(new Error('CANCELED')));
      authWin.loadURL(externalAuth.MICROSOFT_AUTH_URL);
    });

    const account = await externalAuth.exchangeMicrosoftCode(authCode);
    const saved = auth.saveExternalAccount(account, remember !== false);
    activeUser = saved.user;
    const s = config.loadSettings();
    s.username = saved.user.username;
    config.saveSettings(s);
    return {
      ok: true,
      user: saved.user,
      uuid: saved.user.uuid,
      accounts: auth.listAllAccounts()
    };
  } catch (err) {
    if (err && err.message === 'CANCELED') {
      return { ok: false, canceled: true, error: 'Вход через Microsoft отменён.' };
    }
    writeLauncherLog('MS_AUTH_ERR', err?.stack || String(err));
    return { ok: false, error: err?.message || 'Ошибка входа через Microsoft.' };
  } finally {
    msAuthInFlight = false;
  }
});

// Official Ely.by login via authserver.ely.by (with 2FA support & authlib-injector)
ipcMain.handle('auth:elyLogin', async (_event, login, password, totp, remember) => {
  try {
    const res = await externalAuth.loginElyBy(login, password, totp);
    if (!res.ok) return res;
    const saved = auth.saveExternalAccount(res.account, remember !== false);
    activeUser = saved.user;
    const s = config.loadSettings();
    s.username = saved.user.username;
    config.saveSettings(s);
    return {
      ok: true,
      user: saved.user,
      uuid: saved.user.uuid,
      accounts: auth.listAllAccounts()
    };
  } catch (err) {
    writeLauncherLog('ELY_AUTH_ERR', err?.stack || String(err));
    return { ok: false, error: err?.message || 'Не удалось подключиться к authserver.ely.by' };
  }
});

ipcMain.handle('auth:listAccounts', () => auth.listAllAccounts());

ipcMain.handle('auth:switchAccount', (_event, provider, identifier) => {
  const res = auth.switchSavedAccount(provider, identifier);
  if (res.ok && res.user) {
    activeUser = res.user;
    const s = config.loadSettings();
    s.username = res.user.username;
    config.saveSettings(s);
    return {
      ...res,
      uuid: res.user.uuid || offlineUuid(res.user.username),
      accounts: auth.listAllAccounts()
    };
  }
  return res;
});

ipcMain.handle('auth:removeAccount', (_event, provider, uuid) => {
  auth.removeExternalAccount(provider, uuid);
  if (activeUser && activeUser.provider === provider && activeUser.uuid === uuid) {
    activeUser = null;
    auth.clearSession();
  }
  return { ok: true, accounts: auth.listAllAccounts(), loggedOut: !activeUser };
});

ipcMain.handle('auth:logout', () => {
  activeUser = null;
  auth.clearSession();
  return { ok: true };
});

ipcMain.handle('auth:changePassword', (_event, oldPassword, newPassword) => {
  if (!activeUser) return { ok: false, error: 'Вы не вошли в аккаунт!' };
  if (activeUser.provider && activeUser.provider !== 'local') {
    return { ok: false, error: 'Смена пароля доступна на официальном сайте провайдера.' };
  }
  return auth.changePassword(activeUser.username, oldPassword, newPassword);
});

// ==================== SETTINGS & WALLPAPER ====================
ipcMain.handle('settings:save', (_event, nextSettings) => {
  const cur = config.loadSettings();
  const merged = { ...cur, ...nextSettings };
  // Enforce authenticated account username — cannot impersonate another account
  if (activeUser && activeUser.username) {
    merged.username = activeUser.username;
  }
  const saved = config.saveSettings(merged);
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === saved.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  return {
    settings: saved,
    sys: config.getSystemInfo(saved.selectedVersion),
    javaInfo: findBestJava(saved.javaPath, verObj.javaMajor, config.RUNTIMES_DIR, false),
    wallpapers: getWallpaperUrls(saved),
    customAvatarUrl: getCustomAvatarUrl(saved),
    uuid: (activeUser && activeUser.uuid) || offlineUuid(saved.username || 'NdzePlayer')
  };
});

function cleanupOldMedia(prefix) {
  for (const e of ['.png', '.jpg', '.jpeg', '.webp']) {
    const p = path.join(config.APP_DATA_ROOT, `${prefix}${e}`);
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
  }
}

ipcMain.handle('avatar:browse', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выберите HD аватарку (PNG / JPG / WEBP)',
    filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile']
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const src = res.filePaths[0];
  const ext = (path.extname(src) || '.png').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return null;
  fs.mkdirSync(config.APP_DATA_ROOT, { recursive: true });
  cleanupOldMedia('custom-avatar');
  const dest = path.join(config.APP_DATA_ROOT, `custom-avatar${ext}`);
  fs.copyFileSync(src, dest);
  const s = config.loadSettings();
  s.customAvatarPath = dest;
  const saved = config.saveSettings(s);
  return {
    settings: saved,
    customAvatarUrl: getCustomAvatarUrl(saved)
  };
});

ipcMain.handle('avatar:reset', () => {
  const s = config.loadSettings();
  cleanupOldMedia('custom-avatar');
  s.customAvatarPath = '';
  const saved = config.saveSettings(s);
  return { settings: saved, customAvatarUrl: '' };
});

ipcMain.handle('wallpaper:browse', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выберите свои обои (PNG / JPG / WEBP)',
    filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile']
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const src = res.filePaths[0];
  const ext = (path.extname(src) || '.jpg').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return null;
  fs.mkdirSync(config.APP_DATA_ROOT, { recursive: true });
  cleanupOldMedia('custom-wallpaper');
  const dest = path.join(config.APP_DATA_ROOT, `custom-wallpaper${ext}`);
  fs.copyFileSync(src, dest);
  const s = config.loadSettings();
  s.customWallpaperPath = dest;
  s.wallpaperId = 'custom';
  s.bgStyle = 'wallpaper';
  const saved = config.saveSettings(s);
  return {
    settings: saved,
    wallpapers: getWallpaperUrls(saved)
  };
});

ipcMain.handle('java:detect', (_event, customPath) => {
  clearJavaCache();
  const s = config.loadSettings();
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === s.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  return customPath ? probeJava(customPath) : findBestJava('', verObj.javaMajor, config.RUNTIMES_DIR, true);
});

ipcMain.handle('java:browse', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выберите java.exe (Java 21 / 25)',
    filters: [{ name: 'Java Executable', extensions: ['exe'] }],
    properties: ['openFile']
  });
  if (res.canceled || !res.filePaths[0]) return null;
  clearJavaCache();
  return probeJava(res.filePaths[0]);
});

ipcMain.handle('folder:open', async (_event, kind) => {
  const s = config.loadSettings();
  const gameDir = config.ensureDirs(s.selectedVersion);
  let target = gameDir;
  if (kind === 'mods') target = path.join(gameDir, 'mods');
  else if (kind === 'resourcepacks') target = path.join(gameDir, 'resourcepacks');
  else if (kind === 'screenshots') target = path.join(gameDir, 'screenshots');
  else if (kind === 'logs') target = path.join(gameDir, 'logs');
  fs.mkdirSync(target, { recursive: true });
  await shell.openPath(target);
  return true;
});

ipcMain.handle('file:open', async (_event, filePath) => {
  // Security: strictly allow opening only screenshot images inside INSTANCES_DIR (blocks arbitrary .exe execution!)
  if (typeof filePath !== 'string' || !filePath) return false;
  const resolved = path.resolve(filePath);
  const allowedRoot = path.resolve(config.INSTANCES_DIR) + path.sep;
  const ext = path.extname(resolved).toLowerCase();
  if (!resolved.toLowerCase().startsWith(allowedRoot.toLowerCase())) return false;
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return false;
  if (fs.existsSync(resolved)) {
    await shell.openPath(resolved);
    return true;
  }
  return false;
});

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'github.com', 'mc.ndze.com', 'ndze.com', 'discord.gg', 'discord.com',
  'ely.by', 'account.ely.by', 'account.microsoft.com', 'www.minecraft.net'
]);
ipcMain.handle('url:openExternal', async (_event, rawUrl) => {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(u.hostname.toLowerCase())) {
      await shell.openExternal(u.href);
      return true;
    }
  } catch {}
  return false;
});

function getCurrentJavaInfo() {
  const s = config.loadSettings();
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === s.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  return findBestJava(s.javaPath, verObj.javaMajor, config.RUNTIMES_DIR, false);
}

function buildOptimizedMods(curMods, useVulkan) {
  return {
    ...(curMods || {}),
    'fabric-api': true,
    'vulkanmod': useVulkan,
    'sodium': true,
    'lithium': true,
    'ferrite-core': true,
    'entityculling': true,
    'badoptimizations': true,
    'krypton': true,
    'dynamic-fps': true
  };
}

ipcMain.handle('pc:metrics', () => stats.getPcMetrics());
ipcMain.handle('pc:diagnose', () => diagnosePc(getCurrentJavaInfo()));
ipcMain.handle('pc:cleanCache', () => cleanTempAndLogs(config.APP_DATA_ROOT));

ipcMain.handle('pc:autoOptimize', async () => {
  const diag = await diagnosePc(getCurrentJavaInfo());
  const cur = config.loadSettings();
  const rec = diag.recommendedProfile;
  const next = {
    ...cur,
    potatoMode: rec.potatoMode,
    ramMb: rec.ramMb,
    jvmPreset: rec.jvmPreset,
    renderEngine: rec.renderEngine,
    highPriority: rec.highPriority !== false,
    closeOnLaunch: rec.closeOnLaunch,
    resolutionWidth: rec.resolutionWidth,
    resolutionHeight: rec.resolutionHeight,
    fullscreen: false,
    bgStyle: rec.bgStyle || cur.bgStyle,
    neonGlow: rec.neonGlow !== undefined ? rec.neonGlow : cur.neonGlow,
    enabledMods: buildOptimizedMods(cur.enabledMods, rec.renderEngine === 'vulkan')
  };
  config.saveSettings(next);
  return { settings: next, diag };
});

ipcMain.handle('pc:applyLevel', async (_event, level) => {
  const diag = await diagnosePc(getCurrentJavaInfo());
  const cur = config.loadSettings();
  const sys = config.getSystemInfo(cur.selectedVersion);
  const engine = diag.hardware.vulkanSafe ? 'vulkan' : 'opengl';
  const safeRam = diag.recommendedProfile.ramMb;
  let next;

  if (level === 'potato') {
    next = {
      ...cur,
      potatoMode: true,
      ramMb: Math.max(1536, Math.min(2048, safeRam)),
      jvmPreset: 'low-ram',
      renderEngine: engine,
      highPriority: true,
      closeOnLaunch: true,
      resolutionWidth: 1024,
      resolutionHeight: 600,
      fullscreen: false,
      bgStyle: 'clean',
      neonGlow: false,
      enabledMods: buildOptimizedMods(cur.enabledMods, engine === 'vulkan')
    };
  } else if (level === 'esports') {
    next = {
      ...cur,
      potatoMode: false,
      ramMb: Math.min(sys.maxSelectableRamMb, Math.max(3072, safeRam)),
      jvmPreset: 'pvp-g1gc',
      renderEngine: engine,
      highPriority: true,
      closeOnLaunch: true,
      resolutionWidth: 1920,
      resolutionHeight: 1080,
      fullscreen: false,
      visuals: {
        enabled: true,
        crosshair: 'cross',
        minimalHotbar: true,
        lowFire: true,
        clearOverlay: true,
        cleanCamera: true
      },
      enabledMods: buildOptimizedMods(cur.enabledMods, engine === 'vulkan')
    };
  } else {
    // 'balanced'
    next = {
      ...cur,
      potatoMode: false,
      ramMb: safeRam,
      jvmPreset: 'pvp-g1gc',
      renderEngine: engine,
      highPriority: true,
      closeOnLaunch: true,
      resolutionWidth: 1280,
      resolutionHeight: 720,
      fullscreen: false,
      enabledMods: buildOptimizedMods(cur.enabledMods, engine === 'vulkan')
    };
  }

  config.saveSettings(next);
  return { settings: next, diag };
});
ipcMain.handle('stats:get', () => stats.getStatsSummary());
ipcMain.handle('screenshots:list', () => stats.getRecentScreenshots(4));
ipcMain.handle('news:fetch', () => updater.fetchNews());
ipcMain.handle('discord:info', () => updater.fetchDiscordInfo());

ipcMain.handle('update:check', async () => {
  return updater.checkForUpdates(app.getVersion());
});

ipcMain.handle('update:downloadAndInstall', async (_event, downloadUrl, assetName) => {
  if (isUpdating) return { ok: false, error: 'Обновление уже загружается' };
  if (!downloadUrl || !updater.isTrustedDownloadUrl(downloadUrl, true)) {
    return { ok: false, error: 'Недоверенный URL обновления заблокирован' };
  }
  const safeAsset = updater.sanitizeInstallerName(assetName);
  isUpdating = true;
  try {
    const installerPath = await updater.downloadInstaller(downloadUrl, safeAsset, (percent, received, total) => {
      sendToRenderer('update:progress', { percent, received, total });
    });
    updater.launchInstallerAndExit(installerPath, () => app.quit());
    return { ok: true };
  } catch (err) {
    isUpdating = false;
    writeLauncherLog('UPDATE_ERR', err?.stack || String(err));
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('game:launch', async (_event, latestSettings) => {
  if (!activeUser || !activeUser.username) {
    return { ok: false, error: 'Сначала войдите в аккаунт или зарегистрируйтесь!' };
  }
  if (isLaunching || gameProcess) {
    return { ok: false, error: 'Игра уже запускается или запущена!' };
  }

  const settings = { ...config.loadSettings(), ...(latestSettings || {}), username: activeUser.username };
  config.saveSettings(settings);
  isLaunching = true;
  sendToRenderer('game:state', { isLaunching: true, gameRunning: false });

  try {
    gameStartedAt = stats.recordLaunchStart(settings.selectedVersion);
    let authContext = null;
    if (activeUser.provider === 'microsoft' || activeUser.provider === 'elyby') {
      authContext = auth.getExternalSecrets(activeUser.provider, activeUser.uuid);
      if (!authContext) {
        throw new Error('Токен сессии не найден — выполните повторный вход в аккаунт.');
      }
    }
    gameProcess = await prepareAndLaunch({
      appDataRoot: config.APP_DATA_ROOT,
      sharedDir: config.SHARED_DIR,
      runtimesDir: config.RUNTIMES_DIR,
      settings,
      authContext,
      onAuthRefresh: (refreshed) => {
        try {
          const saved = auth.saveExternalAccount(refreshed, true);
          activeUser = saved.user;
        } catch {}
      },
      onProgress: (p) => sendToRenderer('game:progress', p),
      onLog: (line) => {
        writeLauncherLog('GAME', line);
        sendToRenderer('game:log', line);
      },
      onExit: (code) => {
        gameProcess = null;
        isLaunching = false;
        stats.recordLaunchEnd(gameStartedAt);
        gameStartedAt = null;
        sendToRenderer('game:state', {
          isLaunching: false,
          gameRunning: false,
          exitCode: code,
          playerStats: stats.getStatsSummary(),
          screenshots: stats.getRecentScreenshots(4)
        });
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
          mainWindow.restore();
        }
      }
    });

    isLaunching = false;
    sendToRenderer('game:state', {
      isLaunching: false,
      gameRunning: true,
      playerStats: stats.getStatsSummary()
    });

    if (settings.closeOnLaunch && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
      }, 1200);
    }

    return { ok: true };
  } catch (err) {
    isLaunching = false;
    gameProcess = null;
    writeLauncherLog('LAUNCH_ERR', err?.stack || String(err));
    sendToRenderer('game:state', { isLaunching: false, gameRunning: false });
    sendToRenderer('game:log', `[ERROR] ${err.message}`);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('game:kill', () => {
  if (gameProcess) {
    const pid = gameProcess.pid;
    try { gameProcess.kill('SIGKILL'); } catch {}
    if (process.platform === 'win32' && Number.isInteger(pid) && pid > 0) {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    }
    gameProcess = null;
    isLaunching = false;
    sendToRenderer('game:state', { isLaunching: false, gameRunning: false });
    sendToRenderer('game:log', '[Launcher] Процесс игры остановлен пользователем.');
    return true;
  }
  return false;
});
