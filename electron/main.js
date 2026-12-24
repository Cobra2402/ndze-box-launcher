const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const config = require('../core/config');
const { findBestJava, probeJava, clearJavaCache } = require('../core/javaFinder');
const { CURATED_MODS } = require('../core/modrinth');
const { prepareAndLaunch, offlineUuid } = require('../core/gameRunner');
const updater = require('../core/updater');

let mainWindow = null;
let gameProcess = null;
let isLaunching = false;
let isUpdating = false;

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

// Single instance lock prevents duplicate launchers corrupting settings/cache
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1020,
    height: 640,
    minWidth: 920,
    minHeight: 580,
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
      sandbox: false,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeLauncherLog('RENDERER_CRASH', JSON.stringify(details));
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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
    const s = config.loadSettings();
    config.ensureDirs(s.selectedVersion);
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
  const sys = config.getSystemInfo(settings.selectedVersion);
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === settings.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  const javaInfo = findBestJava(settings.javaPath, verObj.javaMajor, config.RUNTIMES_DIR);
  return {
    settings,
    sys,
    javaInfo,
    supportedVersions: config.SUPPORTED_VERSIONS,
    curatedMods: CURATED_MODS,
    uuid: offlineUuid(settings.username || 'NdzePlayer'),
    appVersion: app.getVersion(),
    gameRunning: Boolean(gameProcess),
    isLaunching
  };
});

ipcMain.handle('settings:save', (_event, nextSettings) => {
  const merged = { ...config.loadSettings(), ...nextSettings };
  config.saveSettings(merged);
  const verObj = config.SUPPORTED_VERSIONS.find(v => v.id === merged.selectedVersion) || config.SUPPORTED_VERSIONS[0];
  return {
    settings: merged,
    sys: config.getSystemInfo(merged.selectedVersion),
    javaInfo: findBestJava(merged.javaPath, verObj.javaMajor, config.RUNTIMES_DIR, false),
    uuid: offlineUuid(merged.username || 'NdzePlayer')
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
  else if (kind === 'logs') target = path.join(gameDir, 'logs');
  fs.mkdirSync(target, { recursive: true });
  await shell.openPath(target);
  return true;
});

ipcMain.handle('update:check', async () => {
  return updater.checkForUpdates(app.getVersion());
});

ipcMain.handle('update:downloadAndInstall', async (_event, downloadUrl, assetName) => {
  if (isUpdating) return { ok: false, error: 'Обновление уже загружается' };
  if (!downloadUrl) return { ok: false, error: 'Ссылка на установщик не найдена' };
  isUpdating = true;
  try {
    const installerPath = await updater.downloadInstaller(downloadUrl, assetName, (percent, received, total) => {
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
  if (isLaunching || gameProcess) {
    return { ok: false, error: 'Игра уже запускается или запущена!' };
  }

  const settings = { ...config.loadSettings(), ...(latestSettings || {}) };
  config.saveSettings(settings);
  isLaunching = true;
  sendToRenderer('game:state', { isLaunching: true, gameRunning: false });

  try {
    gameProcess = await prepareAndLaunch({
      appDataRoot: config.APP_DATA_ROOT,
      sharedDir: config.SHARED_DIR,
      runtimesDir: config.RUNTIMES_DIR,
      settings,
      onProgress: (p) => sendToRenderer('game:progress', p),
      onLog: (line) => {
        writeLauncherLog('GAME', line);
        sendToRenderer('game:log', line);
      },
      onExit: (code) => {
        gameProcess = null;
        isLaunching = false;
        sendToRenderer('game:state', { isLaunching: false, gameRunning: false, exitCode: code });
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
          mainWindow.restore();
        }
      }
    });

    isLaunching = false;
    sendToRenderer('game:state', { isLaunching: false, gameRunning: true });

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
    try { gameProcess.kill(); } catch {}
    gameProcess = null;
    isLaunching = false;
    sendToRenderer('game:state', { isLaunching: false, gameRunning: false });
    sendToRenderer('game:log', '[Launcher] Процесс игры остановлен пользователем.');
    return true;
  }
  return false;
});
