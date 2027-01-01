// Safe bridge between renderer and main process.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('catcap', {
  toolsStatus: () => ipcRenderer.invoke('tools:status'),
  setupTools: () => ipcRenderer.invoke('tools:setup'),
  onSetupProgress: (cb) => ipcRenderer.on('tools:setup-progress', (_e, p) => cb(p)),
  importDialog: () => ipcRenderer.invoke('media:import-dialog'),
  importPaths: (paths) => ipcRenderer.invoke('media:import-paths', paths),
  importFolder: () => ipcRenderer.invoke('media:import-folder'),
  relinkMedia: () => ipcRenderer.invoke('media:relink'),
  mediaExists: (paths) => ipcRenderer.invoke('media:exists', paths),
  saveProject: (project) => ipcRenderer.invoke('project:save', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  exportStart: (project, format) => ipcRenderer.invoke('export:start', project, format),
  exportCancel: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: (cb) => ipcRenderer.on('export:progress', (_e, f) => cb(f)),
  showItem: (p) => ipcRenderer.invoke('shell:show-item', p),
  appInfo: () => ipcRenderer.invoke('app:info'),
  checkUpdate: (manual) => ipcRenderer.invoke('update:check', Boolean(manual)),
  skipUpdate: (v) => ipcRenderer.invoke('update:skip', v),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  mcpInfo: () => ipcRenderer.invoke('mcp:info'),
  mcpTest: () => ipcRenderer.invoke('mcp:test'),
  logFile: () => ipcRenderer.invoke('app:log-file'),
  captionsStatus: () => ipcRenderer.invoke('captions:status'),
  captionsAuto: (project, language) =>
    ipcRenderer.invoke('captions:auto', project, language),
  captionsImportSrt: () => ipcRenderer.invoke('captions:import-srt'),
  captionsExportSrt: (captions) =>
    ipcRenderer.invoke('captions:export-srt', captions),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  silenceDetect: (path, db, dur) => ipcRenderer.invoke('silence:detect', path, db, dur),
  beatsDetect: (path) => ipcRenderer.invoke('beats:detect', path),
  lutPick: () => ipcRenderer.invoke('lut:pick'),
  snapshotSave: (dataUrl) => ipcRenderer.invoke('snapshot:save', dataUrl),
  exportBatch: (project) => ipcRenderer.invoke('export:batch', project),
  exportShorts: (project) => ipcRenderer.invoke('export:shorts', project),
});
