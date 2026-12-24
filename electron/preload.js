const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('boxLauncher', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  init: () => ipcRenderer.invoke('app:init'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  detectJava: (customPath) => ipcRenderer.invoke('java:detect', customPath),
  browseJava: () => ipcRenderer.invoke('java:browse'),
  pingServer: (host, port) => ipcRenderer.invoke('server:ping', host, port),
  openFolder: (kind) => ipcRenderer.invoke('folder:open', kind),
  launchGame: (settings) => ipcRenderer.invoke('game:launch', settings),
  killGame: () => ipcRenderer.invoke('game:kill'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: (url, name) => ipcRenderer.invoke('update:downloadAndInstall', url, name),

  onProgress: (cb) => ipcRenderer.on('game:progress', (_e, data) => cb(data)),
  onLog: (cb) => ipcRenderer.on('game:log', (_e, line) => cb(line)),
  onState: (cb) => ipcRenderer.on('game:state', (_e, state) => cb(state)),
  onUpdateProgress: (cb) => ipcRenderer.on('update:progress', (_e, data) => cb(data))
});
