// Safe bridge between renderer and main process.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('catcap', {
  toolsStatus: () => ipcRenderer.invoke('tools:status'),
  setupTools: () => ipcRenderer.invoke('tools:setup'),
  onSetupProgress: (cb) => ipcRenderer.on('tools:setup-progress', (_e, p) => cb(p)),
  importDialog: () => ipcRenderer.invoke('media:import-dialog'),
  importPaths: (paths) => ipcRenderer.invoke('media:import-paths', paths),
  saveProject: (project) => ipcRenderer.invoke('project:save', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  exportStart: (project) => ipcRenderer.invoke('export:start', project),
  exportCancel: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: (cb) => ipcRenderer.on('export:progress', (_e, f) => cb(f)),
  showItem: (p) => ipcRenderer.invoke('shell:show-item', p),
  appInfo: () => ipcRenderer.invoke('app:info'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  skipUpdate: (v) => ipcRenderer.invoke('update:skip', v),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  logFile: () => ipcRenderer.invoke('app:log-file'),
  getPathForFile: (file) => webUtils.getPathForFile(file),
});
