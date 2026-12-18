const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('togetherDesktop', {
  isDesktopApp: true,
  startVlcSync: (opts) => ipcRenderer.invoke('vlc:start-sync', opts),
  pickAndPlayVlcMovie: (opts) => ipcRenderer.invoke('vlc:pick-and-play', opts),
  stopVlcSync: () => ipcRenderer.invoke('vlc:stop-sync'),
  startLongDistanceTunnel: () => ipcRenderer.invoke('desktop:start-tunnel'),
  stopLongDistanceTunnel: () => ipcRenderer.invoke('desktop:stop-tunnel'),
  getDesktopInfo: () => ipcRenderer.invoke('desktop:info'),
});
