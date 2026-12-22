const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcherAPI', {
  isElectron: true,
  upgrade:fn=>ipcRenderer.on('upgrade',(_,value)=>fn(value)),restart:()=>ipcRenderer.invoke('restart'),
  preview:g=>ipcRenderer.invoke('preview',g),copy:g=>ipcRenderer.invoke('export',g),logs:()=>ipcRenderer.invoke('logs'),
  running:fn=>ipcRenderer.on('running',(_,id,on)=>fn(id,on)),
  cancel:id=>ipcRenderer.invoke('cancel',id),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial) => ipcRenderer.invoke('settings:save', partial),
  pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  loadManifest: () => ipcRenderer.invoke('manifest:load'),
  checkGame: (game) => ipcRenderer.invoke('github:checkGame', game),
  installOrUpdate: (game, checkResult) => ipcRenderer.invoke('game:installOrUpdate', { game, checkResult }),
  launchGame: (game) => ipcRenderer.invoke('game:launch', game),
  openGameFolder: (gameId) => ipcRenderer.invoke('game:openFolder', gameId),
  uninstallGame: (gameId) => ipcRenderer.invoke('game:uninstall', gameId),
  removeGameSlot: (gameId) => ipcRenderer.invoke('game:removeSlot', gameId),

  onDownloadProgress: (callback) => {
    const listener = (_, data) => callback(data);
    ipcRenderer.on('game:downloadProgress', listener);
    return () => ipcRenderer.removeListener('game:downloadProgress', listener);
  }
});
