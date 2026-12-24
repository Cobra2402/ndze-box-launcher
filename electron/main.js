const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const config = require('../core/config');
const { findBestJava, probeJava } = require('../core/javaFinder');
const { pingServer } = require('../core/slp');
const { CURATED_MODS } = require('../core/modrinth');
const { prepareAndLaunch, offlineUuid } = require('../core/gameRunner');
const updater = require('../core/updater');

let mainWindow = null;
let gameProcess = null;
let isLaunching = false;
let isUpdating = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 730,
    minWidth: 1020,
    minHeight: 650,
    frame: false,
    transparent: false,
    backgroundColor: '#090b12',
    resizable: true,
    show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

app.whenReady().then(() => {
  config.ensureDirs();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ==================== IPC HANDLERS ====================
ipcMain.handle('window:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('app:init', () => {
  const settings = config.loadSettings();
  const sys = config.getSystemInfo();
  const javaInfo = findBestJava(settings.javaPath);
  return {
    settings,
    sys,
    javaInfo,
    curatedMods: CURATED_MODS,
    uuid: offlineUuid(settings.username || 'NdzePlayer'),
    appVersion: app.getVersion(),
    gameRunning: Boolean(gameProcess),
    isLaunching
  };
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
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('settings:save', (_event, nextSettings) => {
  const merged = { ...config.loadSettings(), ...nextSettings };
  config.saveSettings(merged);
  return {
    settings: merged,
    uuid: offlineUuid(merged.username || 'NdzePlayer')
  };
});

ipcMain.handle('java:detect', (_event, customPath) => {
  return customPath ? probeJava(customPath) : findBestJava('');
});

ipcMain.handle('java:browse', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выберите java.exe (Java 21+)',
    filters: [{ name: 'Java Executable', extensions: ['exe'] }],
    properties: ['openFile']
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return probeJava(res.filePaths[0]);
});

ipcMain.handle('server:ping', async (_event, host, port) => {
  return pingServer(host || 'localhost', Number(port) || 25565, 3000);
});

ipcMain.handle('folder:open', async (_event, kind) => {
  config.ensureDirs();
  let target = config.GAME_DIR;
  if (kind === 'mods') target = path.join(config.GAME_DIR, 'mods');
  else if (kind === 'resourcepacks') target = path.join(config.GAME_DIR, 'resourcepacks');
  else if (kind === 'logs') target = path.join(config.GAME_DIR, 'logs');
  fs.mkdirSync(target, { recursive: true });
  await shell.openPath(target);
  return true;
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
      gameDir: config.GAME_DIR,
      settings,
      onProgress: (p) => sendToRenderer('game:progress', p),
      onLog: (line) => sendToRenderer('game:log', line),
      onExit: (code) => {
        gameProcess = null;
        isLaunching = false;
        sendToRenderer('game:state', { isLaunching: false, gameRunning: false, exitCode: code });
      }
    });

    isLaunching = false;
    sendToRenderer('game:state', { isLaunching: false, gameRunning: true });

    if (settings.closeOnLaunch && mainWindow) {
      setTimeout(() => {
        if (mainWindow) mainWindow.minimize();
      }, 1500);
    }

    return { ok: true };
  } catch (err) {
    isLaunching = false;
    gameProcess = null;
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
