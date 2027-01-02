// Catcap main process. Original code; no third-party app code or assets.
'use strict';
const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const exporter = require('./src/exporter');
const ffmpegSetup = require('./src/ffmpeg-setup');
const updateChecker = require('./src/update');
const donate = require('./src/donate');
const captionsEngine = require('./src/captions');
const model = require('./src/model');
const { mcpClients } = require('./src/mcp-clients');
const features = require('./src/features');
const pkg = require('./package.json');

// ---------- startup logging (failures must never be silent) ----------
const exeDir = path.dirname(process.execPath);
let logFile = null;
function initLog() {
  const candidates = process.platform === 'darwin' ? [] : [exeDir];
  try { candidates.push(app.getPath('userData')); } catch (_) {}
  if (process.platform === 'darwin') candidates.push(exeDir);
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

// ---------- settings (update repo, skipped version, donate URL) ----------
function settingsFile() {
  try { return path.join(app.getPath('userData'), 'catcap-settings.json'); }
  catch (_) { return path.join(exeDir, 'catcap-settings.json'); }
}
function loadSettings() {
  try {
    const v = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch (_) { return {}; }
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
    width: parseInt(process.env.CATCAP_WIN_W || '1440', 10),
    height: parseInt(process.env.CATCAP_WIN_H || '900', 10),
    minWidth: 980, minHeight: 560,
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
          if (process.env.CATCAP_DEMO_PORTRAIT) {
            await mainWindow.webContents.executeJavaScript(
              'window.__catcapDemoPortrait && window.__catcapDemoPortrait(' +
              JSON.stringify(process.env.CATCAP_DEMO_PORTRAIT) + ')');
            await new Promise((r) => setTimeout(r, 1200));
          } else {
            await mainWindow.webContents.executeJavaScript(
              'window.__catcapDemo && window.__catcapDemo()');
          }
          if (process.env.CATCAP_SCREENSHOT_FX_TOGGLE) {
            await mainWindow.webContents.executeJavaScript(
              "['fx-sepia','fx-invert','fx-pixelate','fx-glitch'].forEach(id=>{const e=document.getElementById(id); if(e&&!e.checked) e.click();});" +
              "document.querySelector('.inspector-panel').scrollTop=600; window.scrollTo(0,9999); document.body.scrollTop=9999;");
            await new Promise((r) => setTimeout(r, 700));
          }
          if (process.env.CATCAP_SCREENSHOT_TRACKS) {
            await mainWindow.webContents.executeJavaScript(
              "window.__catcapDemoTracks && window.__catcapDemoTracks()");
            await new Promise((r) => setTimeout(r, 600));
          }
          if (process.env.CATCAP_SCREENSHOT_EFFECTS) {
            await mainWindow.webContents.executeJavaScript(
              "window.__catcapDemoEffects && window.__catcapDemoEffects()");
            await new Promise((r) => setTimeout(r, 600));
          }
          if (process.env.CATCAP_SCREENSHOT_DONATE) {
            await mainWindow.webContents.executeJavaScript(
              "document.getElementById('btn-donate').click()");
            const donateState = await mainWindow.webContents.executeJavaScript(
              "(()=>{const b=document.getElementById('btn-donate-patreon');" +
              "return JSON.stringify({disabled:b.disabled," +
              "bg:getComputedStyle(b).backgroundImage," +
              "opacity:getComputedStyle(b).opacity})})()");
            log(`Donate button state: ${donateState}`);
            if (process.env.CATCAP_SCREENSHOT_DONATE_CLICK) {
              await mainWindow.webContents.executeJavaScript(
                "document.getElementById('btn-donate-patreon').click()");
              await new Promise((r) => setTimeout(r, 800));
            }
          }
          if (process.env.CATCAP_SCREENSHOT_WELCOME) {
            await mainWindow.webContents.executeJavaScript(
              "window.__catcapShowWelcome && window.__catcapShowWelcome()");
            await new Promise((r) => setTimeout(r, 500));
          }
          if (process.env.CATCAP_SCREENSHOT_TOOLS) {
            await mainWindow.webContents.executeJavaScript(
              "document.getElementById('btn-tools').click()");
            await new Promise((r) => setTimeout(r, 700));
          }
          if (process.env.CATCAP_SCREENSHOT_MCP) {
            await mainWindow.webContents.executeJavaScript(
              "document.getElementById('btn-mcp').click()");
            await new Promise((r) => setTimeout(r, 700));
          }
          if (process.env.CATCAP_SCREENSHOT_WHATSNEW) {
            await mainWindow.webContents.executeJavaScript(
              "window.__catcapShowWhatsNew && window.__catcapShowWhatsNew()");
            await new Promise((r) => setTimeout(r, 600));
          }
          if (process.env.CATCAP_SCREENSHOT_TEXT) {
            await mainWindow.webContents.executeJavaScript(
              "document.getElementById('whatsnew-modal').classList.add('hidden');" +
              "document.getElementById('btn-add-text').click();" +
              "const tc=document.getElementById('text-content');" +
              "tc.value='Drag me anywhere!'; tc.dispatchEvent(new Event('input',{bubbles:true}));" +
              "const tp=document.getElementById('text-position');tp.value='Center';tp.dispatchEvent(new Event('input',{bubbles:true}));");
            await new Promise((r) => setTimeout(r, 600));
          }
          if (process.env.CATCAP_SCREENSHOT_FREEDOM) {
            await mainWindow.webContents.executeJavaScript(
              "window.__catcapDemoTracks && window.__catcapDemoTracks();" +
              "document.getElementById('whatsnew-modal').classList.add('hidden');" +
              "document.getElementById('btn-guides').click();" +
              "const mi=document.querySelector('.media-item'); if(mi) mi.click();");
            await new Promise((r) => setTimeout(r, 700));
          }
          await new Promise((r) => setTimeout(r, 900));
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(screenshotPath, image.toPNG());
          log(`Screenshot saved to ${screenshotPath}`);
        } catch (e) { log(`Screenshot failed: ${e.stack || e}`); }
        app.quit();
      }, 1600);
    }
  });
  mainWindow.webContents.on('console-message', (event) => {
    const level = event.level === 'error' ? 3 : event.level === 'warning' ? 2 : 0;
    if (level >= 2) {
      log(`Renderer console[${event.level}] ${event.message} ` +
        `(${event.sourceId}:${event.lineNumber})`);
    }
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc) =>
    log(`Renderer failed to load: ${code} ${desc}`));
  mainWindow.webContents.on('render-process-gone', (_e, details) =>
    log(`Renderer process gone: ${JSON.stringify(details)}`));
  mainWindow.on('closed', () => { mainWindow = null; });
}

if (process.platform === 'win32') {
  // Taskbar grouping/icon identity on Windows (matches installer).
  try { app.setAppUserModelId('io.github.jealousjellyfish09.catcap'); } catch (_) {}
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
      try { const st = fs.statSync(p); item.mtime = st.mtimeMs; item.sizeBytes = st.size; } catch (_) {}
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
ipcMain.handle('media:exists', (_e, paths) =>
  (paths || []).map((p) => { try { return fs.existsSync(p); } catch (_) { return false; } }));
ipcMain.handle('media:import-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import folder', properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { items: [], errors: [] };
  const exts = new Set(MEDIA_FILTERS[0].extensions);
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6 || found.length >= 300) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (exts.has(path.extname(e.name).slice(1).toLowerCase())) found.push(full);
    }
  };
  walk(result.filePaths[0], 0);
  const res = await probeFiles(found.sort());
  if (found.length >= 300) res.errors.push('Folder has more than 300 media files — imported the first 300.');
  res.folderImport = true;
  return res;
});
ipcMain.handle('media:relink', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Relink media file', properties: ['openFile'], filters: MEDIA_FILTERS,
  });
  if (result.canceled || !result.filePaths.length) return { items: [], errors: [] };
  return probeFiles(result.filePaths);
});

ipcMain.handle('project:save', async (_e, project) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Catcap project',
    defaultPath: `${String((project && project.name) || 'Untitled').replace(/[\\/:*?"<>|]/g, '_')}.catcap.json`,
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
  const raw = fs.readFileSync(result.filePaths[0], 'utf8').replace(/^\uFEFF/, '');
  let project;
  try { project = JSON.parse(raw); }
  catch (_) { throw new Error('That project file is damaged (not valid JSON). Open a backup or start a new project.'); }
  if (!project || typeof project !== 'object' || Array.isArray(project) ||
      !Array.isArray(project.media) || !Array.isArray(project.clips)) {
    throw new Error('That file is not a Catcap project.');
  }
  project = model.sanitizeProject(project);
  // Refresh file URLs for preview playback.
  (project.media || []).forEach((m) => { if (m.path) m.url = pathToFileURL(m.path).href; });
  log(`Project opened from ${result.filePaths[0]}`);
  return { opened: true, project, path: result.filePaths[0] };
});

let activeExport = null;
function guardExport() { if (activeExport) throw new Error('An export is already running. Wait for it or cancel it first.'); }
ipcMain.handle('export:start', async (event, project, format) => {
  guardExport();
  const { ffmpeg } = requireTools();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: format === 'gif' ? 'Export GIF' : 'Export MP4',
    defaultPath: `${String((project && project.name) || 'Catcap').replace(/[\\/:*?"<>|]/g, '_')}.${format === 'gif' ? 'gif' : 'mp4'}`,
    filters: [format === 'gif'
      ? { name: 'GIF image', extensions: ['gif'] }
      : { name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (result.canceled || !result.filePath) return { exported: false };
  log(`Export started -> ${result.filePath}`);
  activeExport = exporter.exportProject(ffmpeg, project, result.filePath, (fraction) => {
    if (!event.sender.isDestroyed()) event.sender.send('export:progress', fraction);
  }, { format });
  try {
    await activeExport.promise;
    log('Export complete');
    return { exported: true, path: result.filePath };
  } finally { activeExport = null; }
});


ipcMain.handle('export:batch', async (event, project) => {
  guardExport();
  const { ffmpeg } = requireTools();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a folder for batch export',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { exported: false };
  const dir = result.filePaths[0];
  const base = String((project && project.name) || 'Catcap').replace(/[\\/:*?"<>|]/g, '_');
  const outputs = [];
  try {
  for (const [key, preset] of Object.entries(features.EXPORT_PRESETS)) {
    const copy = JSON.parse(JSON.stringify(project));
    copy.aspect = preset.aspect; copy.exportLongSide = preset.longSide;
    const out = path.join(dir, `${base}-${key}.mp4`);
    log(`Batch export ${key} -> ${out}`);
    const idx = outputs.length;
    activeExport = exporter.exportProject(ffmpeg, copy, out, (fraction) => {
      if (!event.sender.isDestroyed()) event.sender.send('export:progress', (idx + fraction) / 3);
    });
    await activeExport.promise;
    outputs.push(out);
  }
  } finally { activeExport = null; }
  return { exported: true, outputs };
});
ipcMain.handle('export:shorts', async (event, project) => {
  guardExport();
  const { ffmpeg } = requireTools();
  const total = model.totalDuration(project);
  const ranges = features.planShorts(total, project.captions || [], 45);
  if (!ranges.length) throw new Error('Timeline is too short for shorts.');
  const result = await dialog.showOpenDialog(mainWindow, {
    title: `Choose a folder for ${ranges.length} shorts (9:16)`,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { exported: false };
  const dir = result.filePaths[0];
  const base = String((project && project.name) || 'Catcap').replace(/[\\/:*?"<>|]/g, '_');
  const outputs = [];
  try {
  for (let i = 0; i < ranges.length; i++) {
    const short = features.extractRange(project, ranges[i], model);
    short.exportLongSide = 1920;
    const out = path.join(dir, `${base}-short-${i + 1}.mp4`);
    log(`Short ${i + 1}/${ranges.length} ${ranges[i].start}-${ranges[i].end}s -> ${out}`);
    activeExport = exporter.exportProject(ffmpeg, short, out, (fraction) => {
      if (!event.sender.isDestroyed()) event.sender.send('export:progress', (i + fraction) / ranges.length);
    });
    await activeExport.promise;
    outputs.push(out);
  }
  } finally { activeExport = null; }
  return { exported: true, outputs, ranges };
});
ipcMain.handle('export:cancel', () => {
  if (activeExport) { activeExport.cancel(); log('Export cancelled by user'); }
  return { cancelled: true };
});

ipcMain.handle('app:info', () => ({
  name: 'Catcap', version: pkg.version,
  updateRepo: updateChecker.resolveUpdateRepo(loadSettings().updateRepo,
    pkg.catcap && pkg.catcap.updateRepo),
  donateUrl: donate.resolveDonateUrl(loadSettings().donateUrl,
    pkg.catcap && pkg.catcap.donateUrl),
}));
ipcMain.handle('update:check', async (_e, manual) => {
  const settings = loadSettings();
  const repo = updateChecker.resolveUpdateRepo(settings.updateRepo,
    pkg.catcap && pkg.catcap.updateRepo);
  const result = await updateChecker.checkForUpdate({
    currentVersion: pkg.version,
    repo,
    skippedVersion: settings.skippedVersion,
    manifestPath: updateManifestPath(),
  });
  if (result.clearSkipped) saveSettings({ skippedVersion: null });
  log(`Update check (${manual ? 'manual' : 'auto'}): ${result.status}` +
    ` current=${pkg.version} repo=${repo || '(none)'}` +
    (settings.skippedVersion ? ` skipped=${settings.skippedVersion}` : '') +
    (result.release ? ` latest=${result.release.version}` : '') +
    (result.error ? ` error=${result.error}` : ''));
  return result;
});
ipcMain.handle('update:skip', (_e, version) => {
  saveSettings({ skippedVersion: version });
  return { skipped: version };
});
ipcMain.handle('settings:get', () => loadSettings());
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = {};
  let repoError = null;
  if (patch && typeof patch.updateRepo === 'string') {
    const repo = patch.updateRepo.trim();
    if (repo && updateChecker.isPlaceholderRepo(repo)) {
      repoError = 'Update repo must look like owner/name — not saved.';
    } else {
      allowed.updateRepo = repo;
    }
  }
  if (patch && typeof patch.lastSeenVersion === 'string') {
    allowed.lastSeenVersion = patch.lastSeenVersion.trim().slice(0, 32);
  }
  if (patch && typeof patch.whatsNewDisabled === 'boolean') {
    allowed.whatsNewDisabled = patch.whatsNewDisabled;
  }
  if (patch && patch.layout && typeof patch.layout === 'object') {
    const L = patch.layout; const clean = {};
    const clampN = (v, lo, hi) => Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : undefined;
    if (clampN(L.mediaW, 180, 520) !== undefined) clean.mediaW = clampN(L.mediaW, 180, 520);
    if (clampN(L.inspectorW, 220, 560) !== undefined) clean.inspectorW = clampN(L.inspectorW, 220, 560);
    if (clampN(L.timelineH, 140, 520) !== undefined) clean.timelineH = clampN(L.timelineH, 140, 520);
    if (clampN(L.thumbSize, 64, 220) !== undefined) clean.thumbSize = clampN(L.thumbSize, 64, 220);
    if (clampN(L.trackH, 36, 110) !== undefined) clean.trackH = clampN(L.trackH, 36, 110);
    if (typeof L.mediaView === 'string') clean.mediaView = L.mediaView === 'list' ? 'list' : 'grid';
    allowed.layout = clean;
  }
  let error = repoError;
  if (patch && typeof patch.donateUrl === 'string') {
    const url = donate.normalizeDonateUrl(patch.donateUrl);
    if (url && !donate.isValidDonateUrl(url)) {
      error = 'Donate URL must be a valid https:// link.';
    } else {
      allowed.donateUrl = url;
    }
  }
  const next = saveSettings(allowed);
  return { updateRepo: updateChecker.resolveUpdateRepo(next.updateRepo,
             pkg.catcap && pkg.catcap.updateRepo),
           donateUrl: donate.resolveDonateUrl(next.donateUrl,
             pkg.catcap && pkg.catcap.donateUrl), error };
});
ipcMain.handle('shell:open-external', async (_e, url) => {
  // Only ever open https links (GitHub releases, Patreon donate page).
  const target = String(url || '');
  if (!/^https:\/\//i.test(target)) {
    log(`openExternal refused (not https): ${target}`);
    return { opened: false, error: 'Only https links can be opened.' };
  }
  try {
    await shell.openExternal(target);
    log(`Opened in browser: ${target}`);
    return { opened: true, url: target };
  } catch (e) {
    log(`openExternal failed for ${target}: ${e.message}`);
    return { opened: false, url: target, error: e.message };
  }
});
ipcMain.handle('clipboard:write', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return { copied: true };
});

// ---------- MCP server info + live test (top-bar MCP button) ----------
function mcpServerPath() {
  return path.join(__dirname, 'mcp', 'server.js');
}
ipcMain.handle('mcp:info', () => {
  const serverPath = mcpServerPath();
  // The path users paste into any MCP client on Windows after installing.
  const installedPath = (process.platform === 'win32' ||
      process.platform === 'darwin')
    ? serverPath
    : 'C:\\Users\\YourName\\AppData\\Local\\Programs\\Catcap\\resources\\app\\mcp\\server.js';
  return {
    present: fs.existsSync(serverPath),
    serverPath,
    installedPath,
    version: pkg.version,
    tools: ['get_app_info', 'probe_media', 'create_project', 'add_clip',
      'add_text_overlay', 'list_effects', 'add_captions', 'auto_captions',
      'add_overlay', 'set_clip_effects', 'remove_silence', 'apply_template',
      'apply_speed_ramp', 'add_marker', 'add_graphic', 'polish_project',
      'set_caption_style', 'export_project'],
    // Universal: one copy-ready config per MCP client (Claude, Cursor,
    // VS Code, Windsurf, generic). MCP is not tied to a single AI app.
    clients: mcpClients(installedPath),
    config: mcpClients(installedPath)[0].config,
  };
});
// Spawn the MCP server with Electron-as-Node (works in the packaged app
// even when the user has no Node.js), do initialize + tools/list.
ipcMain.handle('mcp:test', () => new Promise((resolve) => {
  const serverPath = mcpServerPath();
  if (!fs.existsSync(serverPath)) {
    return resolve({ ok: false, error: 'MCP server file is missing.' });
  }
  let child;
  try {
    child = spawn(process.execPath, [serverPath], {
      env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) { return resolve({ ok: false, error: e.message }); }
  let buf = ''; let errBuf = ''; let done = false;
  const finish = (value) => {
    if (done) return; done = true;
    try { child.kill(); } catch (_) {}
    resolve(value);
  };
  const timer = setTimeout(() =>
    finish({ ok: false, error: 'MCP test timed out.' }), 15000);
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    for (const line of buf.split('\n')) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id === 2 && msg.result && msg.result.tools) {
          clearTimeout(timer);
          const names = msg.result.tools.map((t) => t.name);
          log(`MCP test OK: ${names.length} tools`);
          finish({ ok: true, tools: names });
        }
      } catch (_) { /* partial line */ }
    }
  });
  child.stderr.on('data', (c) => { errBuf += c.toString(); });
  child.on('error', (e) => { clearTimeout(timer);
    finish({ ok: false, error: e.message }); });
  child.on('exit', (code) => { clearTimeout(timer);
    if (!done) finish({ ok: false,
      error: `MCP server exited (${code}). ${errBuf.slice(0, 200)}` }); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1,
    method: 'initialize', params: { protocolVersion: '2024-11-05',
      capabilities: {}, clientInfo: { name: 'catcap-ui', version: pkg.version } } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0',
    method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2,
    method: 'tools/list', params: {} }) + '\n');
}));
function whisperDirs() {
  return [
    path.join(__dirname, '..', 'whisper'),
    path.join(exeDir, 'resources', 'whisper'),
    path.join(__dirname, 'vendor', process.platform === 'win32' ? 'whisper'
      : process.platform === 'darwin' ? 'whisper-mac' : 'whisper-linux'),
    path.join(__dirname, 'vendor', 'whisper'),
  ];
}
ipcMain.handle('captions:status', () => {
  const w = captionsEngine.whisperPaths(whisperDirs());
  return { ready: w.ready };
});
// Auto-captions: transcribe each timeline clip's source, map cue times
// through trim/speed onto the timeline, return editable cues.
ipcMain.handle('captions:auto', async (_e, project, language) => {
  if (language && !/^[a-z]{2,3}$/.test(language) && language !== 'auto') {
    throw new Error('Unknown caption language.');
  }
  const { ffmpeg } = requireTools();
  const w = captionsEngine.whisperPaths(whisperDirs());
  if (!w.ready) throw new Error('Auto-captions engine is not bundled in this build.');
  const starts = model.clipStarts(project);
  const cues = []; const warnings = [];
  for (let i = 0; i < project.clips.length; i++) {
    const clip = project.clips[i];
    const media = model.mediaById(project, clip.mediaId);
    if (!media || !media.hasAudio || media.kind === 'image') { if (media) warnings.push(`${media.name}: no audio to transcribe`); continue; }
    log(`Auto-captions: transcribing ${media.name}`);
    let src;
    try {
      src = await captionsEngine.transcribeFile({
        ffmpeg, whisperCli: w.cli, modelFile: w.modelFile,
        mediaPath: media.path, language: language || 'auto',
      });
    } catch (e) { log(`Auto-captions skipped ${media.name}: ${e.message}`); warnings.push(`${media.name}: transcription failed`); continue; }
    src.forEach((cue) => {
      const a = Math.max(cue.start, clip.trimStart);
      const b = Math.min(cue.end, clip.trimEnd);
      if (b <= a) return;
      cues.push({
        start: starts[i] + (a - clip.trimStart) / (clip.speed || 1),
        end: starts[i] + (b - clip.trimStart) / (clip.speed || 1),
        text: cue.text,
      });
    });
  }
  cues.sort((x, y) => x.start - y.start);
  log(`Auto-captions: ${cues.length} cues`);
  return { cues, warnings };
});
ipcMain.handle('captions:import-srt', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import subtitles (.srt)', properties: ['openFile'],
    filters: [{ name: 'Subtitles', extensions: ['srt'] }],
  });
  if (result.canceled || !result.filePaths.length) return { cues: null };
  const buf = fs.readFileSync(result.filePaths[0]);
  const raw = (buf[0] === 0xff && buf[1] === 0xfe)
    ? buf.toString('utf16le') : buf.toString('utf8').replace(/^\uFEFF/, '');
  return { cues: model.parseSrt(raw) };
});
ipcMain.handle('captions:export-srt', async (_e, captions) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export subtitles (.srt)', defaultPath: 'captions.srt',
    filters: [{ name: 'Subtitles', extensions: ['srt'] }],
  });
  if (result.canceled || !result.filePath) return { saved: false };
  fs.writeFileSync(result.filePath, model.captionsToSrt(captions || []));
  return { saved: true, path: result.filePath };
});

// ---------- v0.5 creator tools ----------
function runFfmpegCapture(args) {
  const { ffmpeg } = requireTools();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = ''; const chunks = [];
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error('FFmpeg failed: ' + stderr.slice(-300)));
      resolve({ stderr, stdout: Buffer.concat(chunks) });
    });
  });
}
ipcMain.handle('silence:detect', async (_e, mediaPath, thresholdDb, minDuration) => {
  const db = Math.min(-10, Math.max(-60, Number(thresholdDb) || -35));
  const dur = Math.min(5, Math.max(0.1, Number(minDuration) || 0.5));
  const { stderr } = await runFfmpegCapture(['-v', 'info', '-i', mediaPath,
    '-af', `silencedetect=noise=${db}dB:d=${dur}`, '-f', 'null', '-']);
  let duration = null;
  try {
    const { ffprobe } = requireTools();
    duration = (await exporter.probe(ffprobe, mediaPath)).duration;
  } catch (_) {}
  return { silences: features.parseSilencedetect(stderr, duration) };
});
ipcMain.handle('beats:detect', async (_e, mediaPath) => {
  const { stdout } = await runFfmpegCapture(['-v', 'error', '-i', mediaPath,
    '-ac', '1', '-ar', '22050', '-f', 'f32le', '-']);
  const samples = new Float32Array(stdout.buffer, stdout.byteOffset,
    Math.floor(stdout.length / 4));
  return { beats: features.detectBeats(samples, 22050) };
});
ipcMain.handle('lut:pick', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import LUT (.cube)', properties: ['openFile'],
    filters: [{ name: 'LUT', extensions: ['cube'] }],
  });
  if (result.canceled || !result.filePaths.length) return { path: null };
  return { path: result.filePaths[0] };
});
ipcMain.handle('snapshot:save', async (_e, dataUrl) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save snapshot frame', defaultPath: 'catcap-frame.png',
    filters: [{ name: 'PNG image', extensions: ['png'] }],
  });
  if (result.canceled || !result.filePath) return { saved: false };
  const base64 = String(dataUrl || '').replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
  log(`Snapshot saved to ${result.filePath}`);
  return { saved: true, path: result.filePath };
});
ipcMain.handle('shell:show-item', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('app:log-file', () => logFile);
