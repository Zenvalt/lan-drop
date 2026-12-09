'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,

  getConfig: () => ipcRenderer.invoke('desktop:config'),
  setConfig: (patch) => ipcRenderer.invoke('desktop:config:set', patch),

  request: (options) => ipcRenderer.invoke('server:request', options),
  openFiles: (kind) => ipcRenderer.invoke('dialog:open', kind),
  uploadFile: (filePath, meta) => ipcRenderer.invoke('upload:file', filePath, meta),
  saveFile: (fileId, name) => ipcRenderer.invoke('dialog:save', fileId, name),

  ready: () => ipcRenderer.send('desktop:ready'),

  onEvent: (handler) => subscribe('server:event', handler),
  onStatus: (handler) => subscribe('server:status', handler),
  onUploadProgress: (handler) => subscribe('upload:progress', handler),
  onUploadDone: (handler) => subscribe('upload:done', handler),
  onUploadError: (handler) => subscribe('upload:error', handler),
});
