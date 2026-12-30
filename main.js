// Catcap main process. Original code; no third-party app code or assets.
'use strict';
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const exporter = require('./src/exporter');
const ffmpegSetup = require('./src/ffmpeg-setup');
const updateChecker = require('./src/update');
const pro = require('./src/pro');
const pkg = require('./package.json');

// ---------- startup logging (failures must never be silent) ----------
const exeDir = path.dirname(process.execPath);
let logFile = null;
function initLog() {
  const candidates = [exeDir];
  try { candidates.push(app.getPath('userData')); } catch (_) {}
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'catcap-log.txt');
      fs.appendFileSync(file, `\n=== Catcap start ${new Date().toISOString()} ` +
        `platform=${process.platform} electron=${process.versions.electron} ===\n`);
      logFile = file;
      return;
    } catch (_) { /* try next */ }
  }
}
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  if (logFile) { try { fs.appendFileSync(logFile, line + '\n'); } catch (_) {} }
}
initLog();
process.on('uncaughtException', (err) => {
  log(`UNCAUGHT: ${err && err.stack || err}`);
  try {
    dialog.showErrorBox('Catcap hit a problem',
      `${err && err.message || err}\n\nDetails were written to:\n${logFile || 'catcap-log.txt'}`);
  } catch (_) {}
});
process.on('unhandledRejection', (err) => log(`UNHANDLED REJECTION: ${err && err.stack || err}`));

// FFmpeg search: bundled resources/ffmpeg first (v3 ships FFmpeg in the
// package, so setup normally never appears), then beside Catcap.exe,
// then app-data fallback, then PATH. First-run download remains as a
// fallback if the bundled tools are ever deleted.
function toolDirs() {
  const dirs = [
    path.join(__dirname, '..', 'ffmpeg'),        // packaged: resources/ffmpeg
    path.join(exeDir, 'resources', 'ffmpeg'),    // packaged, from exe dir
    path.join(__dirname, 'vendor', 'ffmpeg'),    // dev checkout
    exeDir,
  ];
  try { dirs.push(path.join(app.getPath('userData'), 'ffmpeg')); } catch (_) {}
  return dirs;
}

// ---------- settings (update repo, skipped version, Pro license) ----------
function settingsFile() {
  try { return path.join(app.getPath('userData'), 'catcap-settings.json'); }
  catch (_) { return path.join(exeDir, 'catcap-settings.json'); }
}
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); }
  catch (_) { return {}; }
}
function saveSettings(patch) {
  const next = Object.assign(loadSettings(), patch);
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  } catch (e) { log(`Could not save settings: ${e.message}`); }
  return next;
}
function updateManifestPath() {
  const candidates = [
    process.env.CATCAP_UPDATE_MANIFEST,
    path.join(exeDir, 'update-manifest.json'),
    path.join(__dirname, 'update-manifest.json'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}
function requireTools() {
  const status = ffmpegSetup.toolsStatus(toolDirs());
  if (!status.ready) throw new Error('FFmpeg is not set up yet. Restart Catcap to run setup.');
  return status;
}

// ---------- window ----------
let mainWindow = null;
const screenshotPath = process.env.CATCAP_SCREENSHOT || null;

function createWindow() {
  log('Creating main window');
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 640,
    title: 'Catcap',
    backgroundColor: '#101114',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    log('Window ready to show');
    mainWindow.show();
    if (screenshotPath) {
      setTimeout(async () => {
        try {
          await mainWindow.webContents.executeJavaScript(
            'window.__catcapDemo && window.__catcapDemo()');
          await new Promise((r) => setTimeout(r, 900));
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(screenshotPath, image.toPNG());
          log(`Screenshot saved to ${screenshotPath}`);
        } catch (e) { log(`Screenshot failed: ${e.stack || e}`); }
        app.quit();
      }, 1600);
    }
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc) =>
    log(`Renderer failed to load: ${code} ${desc}`));
  mainWindow.webContents.on('render-process-gone', (_e, details) =>
    log(`Renderer process gone: ${JSON.stringify(details)}`));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  log(`App ready. exeDir=${exeDir} tools=${JSON.stringify(ffmpegSetup.toolsStatus(toolDirs()))}`);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((err) => {
  log(`App failed to start: ${err && err.stack || err}`);
  dialog.showErrorBox('Catcap could not start',
    `${err && err.message || err}\n\nDetails: ${logFile || 'catcap-log.txt'}`);
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---------- IPC ----------
ipcMain.handle('tools:status', () => {
  const s = ffmpegSetup.toolsStatus(toolDirs());
  return { ready: s.ready, missing: s.missing, logFile };
});

ipcMain.handle('tools:setup', async (event) => {
  log('FFmpeg first-run setup started');
  const dirs = toolDirs();
  dirs.forEach((d) => { try { fs.mkdirSync(d, { recursive: true }); } catch (_) {} });
  const dest = await ffmpegSetup.setupFfmpeg(dirs, (p) => {
    if (!event.sender.isDestroyed()) event.sender.send('tools:setup-progress', p);
  }, log);
  log(`FFmpeg setup complete in ${dest}`);
  const s = ffmpegSetup.toolsStatus(toolDirs());
  return { ready: s.ready, missing: s.missing, installedTo: dest };
});

const MEDIA_FILTERS = [
  { name: 'Media', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv',
    'mpg', 'mpeg', '3gp', 'png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif',
    'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] },
  { name: 'All files', extensions: ['*'] },
];

async function probeFiles(paths) {
  const { ffmpeg, ffprobe } = requireTools();
  const items = [];
  const errors = [];
  for (const p of paths) {
    try {
      const item = await exporter.probe(ffprobe, p);
      item.url = pathToFileURL(p).href;
      item.thumbnail = await exporter.thumbnail(ffmpeg, p, item.kind);
      items.push(item);
    } catch (e) { errors.push(e.message); }
  }
  return { items, errors };
}

ipcMain.handle('media:import-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import media', properties: ['openFile', 'multiSelections'],
    filters: MEDIA_FILTERS,
  });
  if (result.canceled || !result.filePaths.length) return { items: [], errors: [] };
  return probeFiles(result.filePaths);
});

ipcMain.handle('media:import-paths', (_e, paths) => probeFiles(paths || []));

ipcMain.handle('project:save', async (_e, project) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Catcap project',
    defaultPath: `${(project && project.name) || 'Untitled'}.catcap.json`,
    filters: [{ name: 'Catcap project', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return { saved: false };
  fs.writeFileSync(result.filePath, JSON.stringify(project, null, 2));
  log(`Project saved to ${result.filePath}`);
  return { saved: true, path: result.filePath };
});

ipcMain.handle('project:open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Catcap project', properties: ['openFile'],
    filters: [{ name: 'Catcap project', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePaths.length) return { opened: false };
  const raw = fs.readFileSync(result.filePaths[0], 'utf8');
  const project = JSON.parse(raw);
  // Refresh file URLs for preview playback.
  (project.media || []).forEach((m) => { if (m.path) m.url = pathToFileURL(m.path).href; });
  log(`Project opened from ${result.filePaths[0]}`);
  return { opened: true, project, path: result.filePaths[0] };
});

let activeExport = null;
ipcMain.handle('export:start', async (event, project) => {
  const { ffmpeg } = requireTools();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export MP4',
    defaultPath: `${(project && project.name) || 'Catcap'}.mp4`,
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (result.canceled || !result.filePath) return { exported: false };
  log(`Export started -> ${result.filePath}`);
  activeExport = exporter.exportProject(ffmpeg, project, result.filePath, (fraction) => {
    if (!event.sender.isDestroyed()) event.sender.send('export:progress', fraction);
  });
  try {
    await activeExport.promise;
    log('Export complete');
    return { exported: true, path: result.filePath };
  } finally { activeExport = null; }
});

ipcMain.handle('export:cancel', () => {
  if (activeExport) { activeExport.cancel(); log('Export cancelled by user'); }
  return { cancelled: true };
});

ipcMain.handle('app:info', () => ({
  name: 'Catcap', version: pkg.version,
  updateRepo: loadSettings().updateRepo || (pkg.catcap && pkg.catcap.updateRepo) || '',
  isPro: pro.isPro(loadSettings().licenseKey),
}));
ipcMain.handle('update:check', async () => {
  const settings = loadSettings();
  const result = await updateChecker.checkForUpdate({
    currentVersion: pkg.version,
    repo: settings.updateRepo || (pkg.catcap && pkg.catcap.updateRepo),
    skippedVersion: settings.skippedVersion,
    manifestPath: updateManifestPath(),
  });
  log(`Update check: ${result.status}` +
    (result.release ? ` latest=${result.release.version}` : '') +
    (result.error ? ` (${result.error})` : ''));
  return result;
});
ipcMain.handle('update:skip', (_e, version) => {
  saveSettings({ skippedVersion: version });
  return { skipped: version };
});
ipcMain.handle('settings:get', () => loadSettings());
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = {};
  if (patch && typeof patch.updateRepo === 'string') {
    allowed.updateRepo = patch.updateRepo.trim();
  }
  if (patch && typeof patch.licenseKey === 'string') {
    allowed.licenseKey = pro.normalizeKey(patch.licenseKey);
  }
  const next = saveSettings(allowed);
  return { updateRepo: next.updateRepo || '', isPro: pro.isPro(next.licenseKey) };
});
ipcMain.handle('shell:open-external', async (_e, url) => {
  // Only ever open https links (GitHub release pages / downloads).
  if (!/^https:\/\//i.test(String(url || ''))) return { opened: false };
  await shell.openExternal(url);
  return { opened: true };
});
ipcMain.handle('shell:show-item', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('app:log-file', () => logFile);
