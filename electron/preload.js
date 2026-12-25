const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('boxLauncher', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  init: () => ipcRenderer.invoke('app:init'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  browseWallpaper: () => ipcRenderer.invoke('wallpaper:browse'),
  browseAvatar: () => ipcRenderer.invoke('avatar:browse'),
  resetAvatar: () => ipcRenderer.invoke('avatar:reset'),
  detectJava: (customPath) => ipcRenderer.invoke('java:detect', customPath),
  browseJava: () => ipcRenderer.invoke('java:browse'),
  openFolder: (kind) => ipcRenderer.invoke('folder:open', kind),
  openFile: (filePath) => ipcRenderer.invoke('file:open', filePath),
  openExternal: (url) => ipcRenderer.invoke('url:openExternal', url),
  getPcMetrics: () => ipcRenderer.invoke('pc:metrics'),
  diagnosePc: () => ipcRenderer.invoke('pc:diagnose'),
  autoOptimizePc: () => ipcRenderer.invoke('pc:autoOptimize'),
  applyOptimizeLevel: (level) => ipcRenderer.invoke('pc:applyLevel', level),
  cleanCache: () => ipcRenderer.invoke('pc:cleanCache'),
  getStats: () => ipcRenderer.invoke('stats:get'),
  getScreenshots: () => ipcRenderer.invoke('screenshots:list'),
  fetchNews: () => ipcRenderer.invoke('news:fetch'),
  fetchDiscordInfo: () => ipcRenderer.invoke('discord:info'),
  launchGame: (settings) => ipcRenderer.invoke('game:launch', settings),
  killGame: () => ipcRenderer.invoke('game:kill'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: (url, name) => ipcRenderer.invoke('update:downloadAndInstall', url, name),

  // Auth
  checkNick: (username) => ipcRenderer.invoke('auth:checkNick', username),
  register: (username, password, remember) => ipcRenderer.invoke('auth:register', username, password, remember),
  login: (username, password, remember) => ipcRenderer.invoke('auth:login', username, password, remember),
  logout: () => ipcRenderer.invoke('auth:logout'),
  changePassword: (oldPass, newPass) => ipcRenderer.invoke('auth:changePassword', oldPass, newPass),

  onProgress: (cb) => ipcRenderer.on('game:progress', (_e, data) => cb(data)),
  onLog: (cb) => ipcRenderer.on('game:log', (_e, line) => cb(line)),
  onState: (cb) => ipcRenderer.on('game:state', (_e, state) => cb(state)),
  onUpdateProgress: (cb) => ipcRenderer.on('update:progress', (_e, data) => cb(data))
});
