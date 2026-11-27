'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wp', {
  params: Object.fromEntries(new URLSearchParams(location.search)),
  listSources: () => ipcRenderer.invoke('sources:list'),
  selectSource: (id) => ipcRenderer.invoke('capture:select', id),
  started: () => ipcRenderer.send('capture:started'),
  log: (message) => ipcRenderer.send('log', message),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  onAutoStart: (handler) => ipcRenderer.on('auto-start', () => handler()),
  onChromeRendering: (handler) => ipcRenderer.on('chrome-rendering', (_event, payload) => handler(payload)),
});
