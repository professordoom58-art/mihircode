/**
 * Preload bridge. The renderer never touches Node APIs directly; this is the
 * entire surface it gets.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hfcode', {
  platform: process.platform,

  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),

  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFiles: () => ipcRenderer.invoke('dialog:pickFiles'),
  openPath: (target) => ipcRenderer.invoke('shell:openPath', target),
  info: () => ipcRenderer.invoke('app:info'),

  onWindowState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('window:state', handler);
    return () => ipcRenderer.removeListener('window:state', handler);
  },

  onDaemonState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('daemon:state', handler);
    return () => ipcRenderer.removeListener('daemon:state', handler);
  },
});
