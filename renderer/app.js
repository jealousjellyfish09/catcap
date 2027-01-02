// Catcap renderer: editor UI + real <video> preview playback.
'use strict';
const M = window.CatcapModel;
const $ = (id) => document.getElementById(id);

let project = M.newProject();
let selectedClipId = null;
let selectedTextId = null;
let selectedOverlayId = null;
let playhead = 0;          // timeline seconds
let playing = false;
let playClockStart = 0;    // performance.now() when play pressed
let playheadAtStart = 0;
let currentClipIndex = -1;
let skimTime = null; // hover-skim preview time (playhead untouched)
function previewTime() { return skimTime === null ? playhead : skimTime; }
let rafId = null;

const video = $('preview-video');
const image = $('preview-image');
const musicAudio = $('preview-music');

// Inline stroke icons (no emoji in the UI).
const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="m21 15-5-5-9 9"/></svg>',
  audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/></svg>',
};
function setPlayIcon() {
  $('btn-play').innerHTML = playing ? ICONS.pause : ICONS.play;
}
// Paint the accent fill portion of every range slider.
function paintSlider(el) {
  const min = parseFloat(el.min || 0), max = parseFloat(el.max || 1);
  const pct = max > min ? ((parseFloat(el.value) - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--fill', pct.toFixed(1) + '%');
}
function paintAllSliders() {
  document.querySelectorAll('input[type="range"]').forEach(paintSlider);
}
document.addEventListener('input', (e) => {
  if (e.target.matches && e.target.matches('input[type="range"]')) paintSlider(e.target);
});

function setStatus(msg, isError, showToast) {
  const el = $('status');
  el.textContent = msg || '';
  el.className = 'status' + (isError ? ' error' : '');
  if (showToast && msg) toast(msg, isError);
}
function selectedClip() {
  return project.clips.find((c) => c.id === selectedClipId) || null;
}
function total() { return M.totalDuration(project); }

// ---------- history (undo/redo), dirty state, autosave, toasts ----------
const history = window.CatcapHistory.createHistory(50);
let savedSnapshot = null;
let historyTimer = null;
let restoring = false;
let autosaveChecked = false;

function snapshotProject() {
  const copy = JSON.parse(JSON.stringify(project));
  copy.media.forEach((m) => { delete m.thumbnail; });
  return JSON.stringify(copy);
}
function updateHistoryButtons() {
  $('btn-undo').disabled = !history.canUndo();
  $('btn-redo').disabled = !history.canRedo();
}
function updateDirtyUI() {
  const dirty = savedSnapshot !== null && snapshotProject() !== savedSnapshot;
  $('btn-save').classList.toggle('dirty', dirty);
  document.title = dirty ? 'Catcap •' : 'Catcap';
  return dirty;
}
function flushHistory() {
  if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
  if (restoring) return;
  const snap = snapshotProject();
  if (history.record(snap)) {
    try {
      const auto = JSON.parse(snap);
      if (auto.media.length || auto.clips.length) {
        localStorage.setItem('catcap-autosave', snap);
      } else {
        localStorage.removeItem('catcap-autosave');
      }
    } catch (_) {}
  }
  updateHistoryButtons();
  updateDirtyUI();
}
function scheduleHistory() {
  if (restoring) return;
  clearTimeout(historyTimer);
  historyTimer = setTimeout(flushHistory, 350);
}
function restoreSnapshot(snap) {
  try { localStorage.setItem('catcap-autosave', snap); } catch (_) {}
  const thumbs = {};
  project.media.forEach((m) => { if (m.thumbnail) thumbs[m.id] = m.thumbnail; });
  restoring = true;
  project = M.sanitizeProject(Object.assign(M.newProject(), JSON.parse(snap)));
  project.media.forEach((m) => { if (thumbs[m.id]) m.thumbnail = thumbs[m.id]; });
  project.clips.forEach((c) => {
    c.effects = Object.assign(M.defaultEffects(), c.effects || {});
    if (!c.transitionToNext) c.transitionToNext = 'None';
    if (!c.transitionDuration) c.transitionDuration = 0.5;
  });
  project.captions = project.captions || [];
  project.overlays = project.overlays || [];
  project.markers = project.markers || [];
  project.graphics = project.graphics || [];
  project.audioTracks = project.audioTracks || [];
  project.extraVideoTracks = project.extraVideoTracks || 1;
  project.extraAudioTracks = project.extraAudioTracks || 1;
  project.trackState = project.trackState || {};
  project.clips.forEach((c) => {
    c.audioTools = Object.assign(
      { noiseReduce: false, normalize: false, voiceEnhance: false },
      c.audioTools || {});
    if (!c.reframe) c.reframe = 'Fit';
    if (c.lutPath === undefined) c.lutPath = '';
  });
  project.captionStyle = Object.assign(M.defaultCaptionStyle(), project.captionStyle || {});
  if (!project.clips.some((c) => c.id === selectedClipId)) {
    selectedClipId = project.clips.length ? project.clips[0].id : null;
  }
  if (!project.texts.some((t) => t.id === selectedTextId)) selectedTextId = null;
  mediaSel.forEach((id) => { if (!project.media.some((m) => m.id === id)) mediaSel.delete(id); });
  if (typeof selectedOverlayId !== 'undefined' && !(project.overlays||[]).some((o)=>o.id===selectedOverlayId)) selectedOverlayId = null;
  playhead = M.clamp(playhead, 0, total());
  currentClipIndex = -1;
  $('sel-aspect').value = project.aspect;
  $('sel-quality').value = String(project.exportLongSide);
  $('music-volume').value = project.musicVolume;
  $('music-fade-in').value = project.musicFadeIn || 0;
  $('music-fade-out').value = project.musicFadeOut || 0;
  applyAspect();
  renderAll();
  syncPreview(true); syncMusic(true);
  restoring = false;
  updateHistoryButtons();
  updateDirtyUI();
}
function undo() {
  flushHistory();
  const snap = history.undo();
  if (snap) { restoreSnapshot(snap); setStatus('Undone.'); }
}
function redo() {
  flushHistory();
  const snap = history.redo();
  if (snap) { restoreSnapshot(snap); setStatus('Redone.'); }
}
$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
$('btn-help').addEventListener('click', () => $('help-modal').classList.remove('hidden'));
$('btn-help-close').addEventListener('click', () => $('help-modal').classList.add('hidden'));
$('help-modal').addEventListener('mousedown', (e) => {
  if (e.target === $('help-modal')) $('help-modal').classList.add('hidden');
});
function toast(msg, isError) {
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 350);
  }, 3400);
}

// ---------- setup screen ----------
async function init() {
  try {
    const status = await window.catcap.toolsStatus();
    if (status.ready) showApp();
    else showSetup(status.missing);
  } catch (e) {
    showSetup([]);
    $('setup-error').textContent = 'Could not check FFmpeg: ' + e.message;
    $('setup-error').classList.remove('hidden');
  }
}
function showSetup(missing) {
  $('setup-screen').classList.remove('hidden');
  $('app').classList.add('hidden');
  if (missing && missing.length) {
    document.querySelector('.setup-card p').textContent +=
      ` (Missing: ${missing.join(', ')}.)`;
  }
}
function showApp() {
  $('setup-screen').classList.add('hidden');
  $('app').classList.remove('hidden');
  if (!autosaveChecked) {
    autosaveChecked = true;
    try {
      const auto = localStorage.getItem('catcap-autosave');
      if (auto) {
        const parsed = JSON.parse(auto);
        if ((parsed.clips && parsed.clips.length) ||
            (parsed.media && parsed.media.length)) {
          restoreSnapshot(auto);
          history.reset(snapshotProject());
          savedSnapshot = '__recovered__';
          updateHistoryButtons(); updateDirtyUI();
          setStatus('Recovered your autosaved project — Save to keep it as a file.', false, true);
          renderAll(); syncPreview(true);
          if (!showApp._v3) { showApp._v3 = true; initV3(); }
          return;
        }
      }
    } catch (_) {}
    history.reset(snapshotProject());
    savedSnapshot = snapshotProject();
  }
  renderAll();
  syncPreview(true);
  if (!showApp._v3) { showApp._v3 = true; initV3(); }
}
window.catcap.onSetupProgress((p) => {
  $('setup-progress-wrap').classList.remove('hidden');
  const pct = Math.round((p.fraction || 0) * 100);
  $('setup-progress-bar').style.width = pct + '%';
  const mb = (n) => (n / 1048576).toFixed(0);
  $('setup-progress-text').textContent =
    p.stage === 'downloading' ? `Downloading… ${mb(p.received)} / ${mb(p.total)} MB (${pct}%)`
    : p.stage === 'verifying' ? 'Checking the download is safe…'
    : p.stage === 'extracting' ? 'Installing…'
    : 'Done!';
});
$('setup-download').addEventListener('click', async () => {
  const btn = $('setup-download');
  btn.disabled = true;
  $('setup-error').classList.add('hidden');
  try {
    const res = await window.catcap.setupTools();
    if (res.ready) { showApp(); setStatus('FFmpeg installed. Happy editing!'); }
    else throw new Error('Setup finished but FFmpeg is still missing.');
  } catch (e) {
    $('setup-error').textContent = e.message;
    $('setup-error').classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = 'Try again';
  }
});

// ---------- media bin ----------
let importing = false;
async function addImported(result) {
  if ((result.errors || []).length) {
    toast(result.errors.length === 1 ? result.errors[0]
      : `${result.errors.length} files had problems: ${result.errors[0]}`, true);
  }
  let dupes = 0;
  for (const item of result.items || []) {
    if (project.media.some((m) => m.path && m.path === item.path)) { dupes++; continue; }
    item.id = project.nextId++;
    project.media.push(item);
    if (!result.folderImport && item.kind !== 'audio') addClipForMedia(item);
  }
  if (dupes) toast(`${dupes} file(s) already in the media bin — skipped.`);
  if (result.folderImport && (result.items || []).length) {
    toast('Folder imported to media bin. Select files and use “Add selected” to put them on the timeline.');
  }
  if ((result.items || []).length) {
    setStatus(`Imported ${result.items.length} file(s).`, false, true);
    // Show the first frame of the newly imported clip right away:
    // move the playhead to its start (never leave it stuck at the end).
    const starts = M.clipStarts(project);
    const firstNew = project.clips.findIndex(
      (c) => (result.items || []).some((i) => i.id === c.mediaId));
    if (firstNew >= 0) playhead = starts[firstNew] || 0;
    currentClipIndex = -1;
    renderAll(); syncPreview(true); updatePlayheadUI();
  }
}
function addClipForMedia(media) {
  const clip = M.newClip(project.nextId++, media);
  project.clips.push(clip);
  selectedClipId = clip.id;
}
$('btn-import').addEventListener('click', async () => {
  if (importing) return; importing = true;
  const btn = $('btn-import'); btn.disabled = true; setStatus('Importing…');
  try { await addImported(await window.catcap.importDialog()); }
  catch (e) { setStatus(e.message, true, true); }
  finally { importing = false; btn.disabled = false; }
});
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault(); document.body.classList.add('dragging');
}));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault(); document.body.classList.remove('dragging');
}));
document.addEventListener('drop', async (e) => {
  const paths = [...e.dataTransfer.files]
    .map((f) => { try { return window.catcap.getPathForFile(f); } catch (_) { return ''; } })
    .filter(Boolean);
  if (!paths.length) return;
  try { addImported(await window.catcap.importPaths(paths)); }
  catch (err) { setStatus(err.message, true); }
});

const mediaSel = new Set();
let mediaLastClickId = null;
let mediaMissing = {}; // path -> bool missing
function visibleMedia() {
  const q = (($('media-search') || {}).value || '').trim().toLowerCase();
  const sort = ($('media-sort') || {}).value || 'added';
  let list = project.media.filter((m) => !q ||
    m.name.toLowerCase().includes(q) ||
    String(m.tag || '').toLowerCase().includes(q) ||
    m.kind.includes(q) || String(m.path || '').toLowerCase().includes(q));
  const by = {
    name: (a, b) => a.name.localeCompare(b.name),
    duration: (a, b) => (b.duration || 0) - (a.duration || 0),
    type: (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    date: (a, b) => (b.mtime || 0) - (a.mtime || 0),
    tag: (a, b) => String(a.tag || '').localeCompare(String(b.tag || '')) ||
      a.name.localeCompare(b.name),
  }[sort];
  if (by) list = [...list].sort(by);
  return list;
}
function checkMissingMedia() {
  const paths = project.media.map((m) => m.path)
    .filter((x) => x && /[\\/]/.test(x));
  if (!paths.length || !window.catcap.mediaExists) return;
  window.catcap.mediaExists(paths).then((exists) => {
    let changed = false;
    paths.forEach((path, i) => {
      const missing = !exists[i];
      if (mediaMissing[path] !== missing) { mediaMissing[path] = missing; changed = true; }
    });
    if (changed) renderMediaBin();
  }).catch(() => {});
}
function renderMediaInfo() {
  const box = $('media-info');
  if (!box) return;
  const media = project.media.find((m) => mediaSel.has(m.id));
  if (!media) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const missing = mediaMissing[media.path];
  box.innerHTML = '';
  const title = document.createElement('b');
  title.textContent = media.name + (missing ? ' — MISSING' : '');
  box.appendChild(title);
  const info = document.createElement('div');
  info.className = 'muted small';
  info.textContent = `${media.kind} · ${M.fmtTime(media.duration)}` +
    (media.width ? ` · ${media.width}×${media.height}` : '') +
    (media.sizeBytes ? ` · ${(media.sizeBytes / 1048576).toFixed(1)} MB` : '') +
    `\n${media.path || ''}`;
  box.appendChild(info);
  const rename = document.createElement('input');
  rename.className = 'text-input'; rename.value = media.name;
  rename.title = 'Rename media (display name)';
  rename.addEventListener('change', () => {
    if (rename.value.trim()) { media.name = rename.value.trim(); renderAll(); }
  });
  box.appendChild(rename);
  const tag = document.createElement('input');
  tag.className = 'text-input'; tag.value = media.tag || '';
  tag.placeholder = 'Tag / folder (e.g. B-roll)';
  tag.addEventListener('change', () => {
    media.tag = tag.value.trim(); renderAll();
  });
  box.appendChild(tag);
  const row = document.createElement('div'); row.className = 'row';
  const mkBtn = (label, fn) => {
    const b = document.createElement('button');
    b.className = 'btn btn-subtle btn-small'; b.textContent = label;
    b.onclick = fn; row.appendChild(b);
  };
  mkBtn(missing ? 'Relink file…' : 'Replace file…', async () => {
    try {
      const res = await window.catcap.relinkMedia();
      const item = res && res.items && res.items[0];
      if (!item) return;
      const oldPath = media.path;
      Object.assign(media, { path: item.path, url: item.url, kind: item.kind,
        duration: item.duration, width: item.width, height: item.height,
        hasAudio: item.hasAudio, thumbnail: item.thumbnail,
        mtime: item.mtime, sizeBytes: item.sizeBytes });
      delete mediaMissing[oldPath]; mediaMissing[media.path] = false;
      project.clips.filter((c) => c.mediaId === media.id).forEach((c) => {
        if (media.kind !== 'image') {
          c.trimStart = Math.min(c.trimStart, Math.max(0, media.duration - 0.05));
          c.trimEnd = Math.min(Math.max(c.trimStart + 0.05, c.trimEnd), media.duration);
        }
      });
      renderAll(); syncPreview(true);
      setStatus('Media relinked: ' + media.name, false, true);
    } catch (e) { setStatus(e.message, true, true); }
  });
  mkBtn('Reveal in folder', () => {
    if (media.path) window.catcap.showItem(media.path);
  });
  mkBtn('Add as overlay', () => {
    if (media.kind === 'audio') { setStatus('Audio cannot be an overlay.', true, true); return; }
    project.overlays = project.overlays || [];
    project.overlays.push({ id: project.nextId++, mediaId: media.id, track: 2,
      start: playhead, end: playhead + Math.min(media.duration || 3, 5),
      trimStart: 0, position: 'Custom', x: 0.5, y: 0.5, scale: 0.4,
      chromaKey: false, chromaColor: '#00ff00' });
    renderAll(); syncPreview(true);
  });
  box.appendChild(row);
}
function renderMediaBin() {
  const bin = $('media-bin');
  bin.innerHTML = '';
  const count = $('media-count');
  count.textContent = project.media.length;
  count.classList.toggle('hidden', !project.media.length);
  const selCount = $('media-sel-count');
  if (selCount) selCount.textContent =
    mediaSel.size ? mediaSel.size + ' selected' : '';
  if (!project.media.length) {
    bin.innerHTML = `<div class="drop-zone">${ICONS.upload}
      <p><b>Drop media here</b><br>or use Import to add video,<br>images and music.</p></div>`;
  }
  const list = visibleMedia();
  if (project.media.length && !list.length) {
    bin.innerHTML = '<p class="muted small">No media matches your search.</p>';
  }
  list.forEach((media) => {
    const row = document.createElement('div');
    const missing = Boolean(mediaMissing[media.path]);
    row.className = 'media-item' + (mediaSel.has(media.id) ? ' selected' : '') +
      (missing ? ' missing' : '');
    const thumb = media.thumbnail
      ? `<img src="${media.thumbnail}" alt="">`
      : `<div class="thumb-fallback">${ICONS[media.kind] || ICONS.video}</div>`;
    row.innerHTML = `<div class="media-thumb">${thumb}
        <span class="duration-badge">${M.fmtTime(media.duration)}</span></div>
      <div class="meta"><div class="name"></div>
      <div class="sub">${media.kind}${
        media.width ? ` · ${media.width}×${media.height}` : ''}${
        media.tag ? ` · <span class="media-tag"></span>` : ''}</div></div>`;
    row.querySelector('.name').textContent = media.name;
    if (media.tag) row.querySelector('.media-tag').textContent = media.tag;
    if (missing) {
      const badge = document.createElement('span');
      badge.className = 'missing-badge'; badge.textContent = 'Missing';
      row.querySelector('.name').appendChild(badge);
    }
    row.title = media.path || media.name;
    const b = document.createElement('button');
    b.className = 'media-add';
    if (media.kind === 'audio') {
      const isMusic = project.musicMediaId === media.id;
      b.textContent = isMusic ? 'Music' : 'Set music';
      if (isMusic) b.classList.add('is-music');
      b.title = 'Use as background music';
      b.onclick = (e) => { e.stopPropagation();
        project.musicMediaId = media.id; renderAll(); syncMusic(true); };
    } else {
      b.textContent = '+ Add';
      b.title = 'Add to timeline';
      b.onclick = (e) => { e.stopPropagation();
        addClipForMedia(media); renderAll(); syncPreview(true); };
    }
    if (media.kind === 'audio' && project.musicMediaId === media.id) {
      row.classList.add('is-music-row');
    }
    row.appendChild(b);
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-catcap-media', String(media.id));
      e.dataTransfer.effectAllowed = 'copy';
    });
    row.addEventListener('click', (e) => {
      if (e.shiftKey && mediaLastClickId != null) {
        const ids = list.map((m) => m.id);
        const a = ids.indexOf(mediaLastClickId), b2 = ids.indexOf(media.id);
        ids.slice(Math.min(a, b2), Math.max(a, b2) + 1)
          .forEach((id) => mediaSel.add(id));
      } else if (e.ctrlKey || e.metaKey) {
        mediaSel.has(media.id) ? mediaSel.delete(media.id) : mediaSel.add(media.id);
      } else {
        mediaSel.clear(); mediaSel.add(media.id);
      }
      mediaLastClickId = media.id;
      renderMediaBin();
    });
    row.addEventListener('dblclick', () => {
      if (media.kind === 'audio') {
        project.musicMediaId = media.id; renderAll(); syncMusic(true);
      } else { addClipForMedia(media); renderAll(); syncPreview(true); }
    });
    bin.appendChild(row);
  });
  checkMissingMedia();
  renderMediaInfo();
  const music = M.mediaById(project, project.musicMediaId);
  const musicName = $('music-name');
  musicName.textContent = music ? music.name : 'No background music';
  musicName.classList.toggle('muted', !music);
}

// ---------- timeline ----------
function renderRuler() {
  const ruler = $('timeline-ruler');
  ruler.innerHTML = '';
  const t = total();
  if (t <= 0) return;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => t / s <= 14) || 600;
  for (let s = 0; s <= t + 0.001; s += step / 2) {
    const major = Math.abs(s / step - Math.round(s / step)) < 0.01;
    const tick = document.createElement('div');
    tick.className = 'ruler-tick' + (major ? ' major' : '');
    tick.style.left = (s / t * 100) + '%';
    ruler.appendChild(tick);
    if (major && s / t < 0.94) {
      const label = document.createElement('span');
      label.className = 'ruler-label';
      label.style.left = (s / t * 100) + '%';
      label.textContent = M.fmtTime(s);
      ruler.appendChild(label);
    }
  }
}
function renderTimeline() {
  const track = $('timeline-track');
  track.innerHTML = '';
  const t = Math.max(total(), 0.001);
  const starts = M.clipStarts(project);
  if (!project.clips.length) {
    track.innerHTML = '<div class="timeline-empty">Your clips will appear here</div>';
  }
  project.clips.forEach((clip, i) => {
    const media = M.mediaById(project, clip.mediaId);
    const dur = M.clipDuration(clip);
    const block = document.createElement('div');
    block.className = 'clip-block' + (media ? ' ' + media.kind : '') +
      (clip.id === selectedClipId ? ' selected' : '');
    const overlapW = M.effectiveTransition(project, i);
    block.style.left = (starts[i] / t * 100) + '%';
    block.style.width = ((dur - overlapW) / t * 100) + '%';
    const strip = media && media.thumbnail
      ? `<div class="filmstrip" style="background-image:url('${media.thumbnail}')"></div>`
      : '';
    block.innerHTML = `${strip}<div class="clip-shade"></div>
      <span class="handle left"></span><span class="handle right"></span>
      <div class="clip-meta"><span class="cname"></span>
      <span class="cdur">${M.fmtTime(dur)}</span></div>`;
    block.querySelector('.cname').textContent = media ? media.name : 'Missing media';
    block.title = media ? media.name : '';
    block.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      selectedClipId = clip.id; selectedTextId = null;
      document.querySelectorAll('.clip-block').forEach((el) =>
        el.classList.toggle('selected', el === block));
      renderProps(); syncChoiceControls();
      const handle = e.target.closest('.handle');
      dragState = {
        mode: handle ? (handle.classList.contains('left') ? 'trim-left' : 'trim-right')
                     : 'maybe-reorder',
        clip, block, startX: e.clientX, moved: false,
        origTrimStart: clip.trimStart, origTrimEnd: clip.trimEnd,
        origIndex: i, targetIndex: i,
      };
      if (!handle) seekFromEvent(e);
    });
    track.appendChild(block);
    const overlap = overlapW;
    if (overlap > 0) {
      const marker = document.createElement('div');
      marker.className = 'transition-marker';
      marker.style.left = ((starts[i] + dur - overlap) / t * 100) + '%';
      marker.title = `${clip.transitionToNext} transition`;
      track.appendChild(marker);
    }
  });
  // Music lane mirrors the background-music track.
  const lane = $('music-lane');
  lane.innerHTML = '';
  const music = M.mediaById(project, project.musicMediaId);
  if (music && total() > 0) {
    const block = document.createElement('div');
    block.className = 'music-block';
    block.style.left = '0%';
    block.style.width = (Math.min(music.duration, t) / t * 100) + '%';
    block.innerHTML = `${ICONS.audio}<span class="mname"></span>`;
    block.querySelector('.mname').textContent = music.name;
    block.title = music.name;
    lane.appendChild(block);
  } else {
    lane.innerHTML = '<div class="music-lane-empty"></div>';
  }
  renderRuler();
  updatePlayheadUI();
}
$('timeline-zoom').addEventListener('input', (e) => {
  $('timeline').style.width = (parseFloat(e.target.value) * 100) + '%';
  updatePlayheadUI();
});
function updatePlayheadUI() {
  const t = Math.max(total(), 0.001);
  $('playhead').style.left = (M.clamp(playhead / t, 0, 1) * 100) + '%';
  $('time-label').textContent = `${M.fmtTime(playhead)} / ${M.fmtTime(total())}`;
}
function seekFromEvent(e) {
  const rect = $('timeline').getBoundingClientRect();
  const frac = M.clamp((e.clientX - rect.left) / rect.width, 0, 1);
  let t = frac * total();
  // Snap to clip boundaries within ~8px (magnetic timeline).
  const magnetic = !$('chk-magnetic') || $('chk-magnetic').checked;
  if (magnetic && total() > 0) {
    const snapSecs = 8 / rect.width * total();
    const starts = M.clipStarts(project);
    const bounds = [0, total()];
    project.clips.forEach((c, i) => {
      bounds.push(starts[i], starts[i] + M.clipDuration(c) -
        M.effectiveTransition(project, i));
    });
    for (const b of bounds) {
      if (Math.abs(t - b) <= snapSecs) { t = b; break; }
    }
  }
  seek(t);
}
let scrubbing = false;
let dragState = null;
$('timeline').addEventListener('mousedown', (e) => { scrubbing = true; seekFromEvent(e); });
document.addEventListener('mousemove', (e) => {
  if (dragState) { handleClipDrag(e); return; }
  if (scrubbing) seekFromEvent(e);
});
document.addEventListener('mouseup', () => {
  scrubbing = false;
  if (dragState) finishClipDrag();
});
function handleClipDrag(e) {
  const d = dragState;
  const rect = $('timeline').getBoundingClientRect();
  const dx = e.clientX - d.startX;
  const dt = rect.width > 0 ? dx / rect.width * total() : 0;
  if (Math.abs(dx) > 5) d.moved = true;
  if (!d.moved) return;
  const tip = $('trim-tooltip');
  if (d.mode === 'trim-left' || d.mode === 'trim-right') {
    const media = M.mediaById(project, d.clip.mediaId);
    const maxEnd = media ? media.duration : d.origTrimEnd;
    if (d.mode === 'trim-left') {
      d.clip.trimStart = M.clamp(d.origTrimStart + dt * (d.clip.speed || 1), 0, Math.max(0, d.clip.trimEnd - 0.1));
    } else {
      d.clip.trimEnd = M.clamp(d.origTrimEnd + dt * (d.clip.speed || 1), d.clip.trimStart + 0.1, maxEnd);
    }
    tip.textContent = `${M.fmtTime(d.clip.trimStart)} – ${M.fmtTime(d.clip.trimEnd)}` +
      `  (${M.fmtTime(M.clipDuration(d.clip))})`;
    tip.style.left = e.clientX + 'px';
    tip.style.top = e.clientY + 'px';
    tip.classList.remove('hidden');
    playhead = M.clamp(playhead, 0, total());
    renderTimeline(); syncPreview(true); updatePlayheadUI();
    // Re-grab the (recreated) block so selection styling stays.
    const blocks = document.querySelectorAll('.clip-block');
    d.block = blocks[project.clips.indexOf(d.clip)] || d.block;
  } else if (d.mode === 'maybe-reorder') {
    d.mode = 'reorder';
    d.block.classList.add('dragging');
  }
  if (d.mode === 'reorder') {
    d.block.style.transform = `translateX(${dx}px)`;
    d.block.style.zIndex = 8;
    // Insertion target from pointer position vs clip centers.
    const frac = M.clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const t = frac * total();
    const starts = M.clipStarts(project);
    // Insertion position 0..length (count of clip centers left of pointer).
    let target = 0;
    for (let i = 0; i < project.clips.length; i++) {
      const mid = starts[i] + M.clipDuration(project.clips[i]) / 2;
      if (t >= mid) target = i + 1;
    }
    d.targetIndex = target;
    let ind = document.querySelector('.insertion-indicator');
    if (!ind) {
      ind = document.createElement('div');
      ind.className = 'insertion-indicator';
      $('timeline-track').appendChild(ind);
    }
    const indTime = target >= project.clips.length ? total() : starts[target];
    ind.style.left = (indTime / Math.max(total(), 0.001) * 100) + '%';
  }
}
function finishClipDrag() {
  const d = dragState;
  dragState = null;
  $('trim-tooltip').classList.add('hidden');
  if (!d.moved) return;
  if (d.mode === 'reorder' && d.targetIndex != null &&
      d.targetIndex !== d.origIndex && d.targetIndex !== d.origIndex + 1) {
    const [moved] = project.clips.splice(d.origIndex, 1);
    const insertAt = d.targetIndex > d.origIndex
      ? d.targetIndex - 1 : d.targetIndex;
    project.clips.splice(insertAt, 0, moved);
    setStatus('Clip moved.');
  }
  if (d.mode === 'trim-left' || d.mode === 'trim-right') {
    setStatus(`Trimmed to ${M.fmtTime(M.clipDuration(d.clip))}.`);
  }
  flushHistorySoon();
  renderAll(); syncPreview(true);
}
function flushHistorySoon() { scheduleHistory(); }
// Ctrl+wheel zooms the timeline; plain wheel scrolls it sideways.
$('timeline-scroll').addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const zoom = $('timeline-zoom');
  const next = M.clamp(parseFloat(zoom.value) * (e.deltaY < 0 ? 1.15 : 0.87), 1, 4);
  zoom.value = next;
  paintSlider(zoom);
  $('timeline').style.width = (next * 100) + '%';
  updatePlayheadUI();
}, { passive: false });
// Drop media cards onto the timeline.
$('timeline').addEventListener('dragover', (e) => {
  if ([...e.dataTransfer.types].includes('application/x-catcap-media')) {
    e.preventDefault();
    $('timeline').classList.add('drop-target');
  }
});
$('timeline').addEventListener('dragleave', () =>
  $('timeline').classList.remove('drop-target'));
$('timeline').addEventListener('drop', (e) => {
  $('timeline').classList.remove('drop-target');
  const id = parseInt(e.dataTransfer.getData('application/x-catcap-media'), 10);
  const media = M.mediaById(project, id);
  if (!media) return;
  e.preventDefault();
  if (media.kind === 'audio') {
    project.musicMediaId = media.id; renderAll(); syncMusic(true);
  } else { addClipForMedia(media); renderAll(); syncPreview(true); }
});

function seek(t) {
  skimTime = null;
  playhead = M.clamp(t, 0, total());
  if (playing) { playClockStart = performance.now(); playheadAtStart = playhead; }
  syncPreview(true);
  syncMusic(true);
  updatePlayheadUI();
}

// ---------- preview playback ----------
function cssFilterFor(clip) {
  const eq = M.combinedEq(clip);
  const parts = [
    `brightness(${(1 + eq.brightness).toFixed(3)})`,
    `contrast(${eq.contrast.toFixed(3)})`,
    `saturate(${eq.saturation.toFixed(3)})`,
  ];
  if (Math.abs(eq.hue) > 0.01) parts.push(`hue-rotate(${eq.hue}deg)`);
  const fx = clip.effects || {};
  if (fx.sepia) parts.push('sepia(0.85)');
  if (fx.invert) parts.push('invert(1)');
  if (fx.blur > 0.05) parts.push(`blur(${(fx.blur * 0.6).toFixed(1)}px)`);
  if (fx.pixelate) parts.push('contrast(1.05)'); // pixelate is export-exact only
  if (fx.lightLeak) parts.push('sepia(0.35) saturate(1.2) brightness(1.06)');
  if (fx.filmGrain) parts.push('contrast(1.06)');
  if (fx.glitch || fx.rgbSplit) parts.push('saturate(1.3) hue-rotate(-6deg)');
  if (clip.filter === 'TealOrange') parts.push('sepia(0.22) saturate(1.25) contrast(1.1)');
  if (clip.filter === 'Cinematic') parts.push('contrast(1.18) saturate(0.85)');
  if (clip.filter === 'FadedFilm') parts.push('sepia(0.3) contrast(0.85) brightness(1.07)');
  return parts.join(' ');
}

function syncPreview(force) {
  const loc = M.locate(project, previewTime());
  const placeholder = $('preview-placeholder');
  if (!loc) {
    video.classList.add('hidden'); image.classList.add('hidden');
    placeholder.classList.remove('hidden');
    $('preview-vignette').classList.add('hidden');
    renderPreviewTexts();
    return;
  }
  placeholder.classList.add('hidden');
  const { clip, index, sourceTime } = loc;
  const media = M.mediaById(project, clip.mediaId);
  const clipChanged = index !== currentClipIndex;
  currentClipIndex = index;
  if (!media) return;

  let filter = cssFilterFor(clip);
  // Transition preview approximation: during the overlap with the
  // previous clip, fade/blur/slide/scale the incoming frame.
  let transTransform = '';
  if (index > 0) {
    const overlap = M.effectiveTransition(project, index - 1);
    if (overlap > 0 && loc.local < overlap) {
      const pr = M.clamp(loc.local / overlap, 0, 1);
      const kind = project.clips[index - 1].transitionToNext;
      if (['BlurDissolve', 'DreamyGlow', 'Dissolve', 'Fade', 'FastFade',
           'SlowFade'].includes(kind)) {
        filter += ` blur(${((1 - pr) * 14).toFixed(1)}px) opacity(${(0.25 + 0.75 * pr).toFixed(2)})`;
      } else if (['Zoom', 'Kaleidoscope', 'Squeeze', 'SplitScreen'].includes(kind)) {
        transTransform = ` scale(${(0.75 + 0.25 * pr).toFixed(3)})`;
      } else if (['WhipUp', 'CoverUp', 'RevealLeft', 'WindLeft'].includes(kind)) {
        transTransform = ` translateY(${((1 - pr) * 6).toFixed(1)}%)`;
      } else if (['FilmBurn', 'DipWhite'].includes(kind)) {
        filter += ` brightness(${(1 + (1 - pr) * 1.6).toFixed(2)})`;
      } else if (['PixelBlocks', 'Glitch'].includes(kind)) {
        filter += ` contrast(${(1 + (1 - pr) * 0.8).toFixed(2)}) saturate(${(1 + (1 - pr)).toFixed(2)})`;
      } else {
        filter += ` opacity(${(0.3 + 0.7 * pr).toFixed(2)})`;
      }
    }
  }
  $('preview-vignette').classList.toggle('hidden',
    !(clip.effects && clip.effects.vignette) && clip.filter !== 'Vintage');

  if (media.kind === 'image' || media.kind === 'audio') {
    video.pause(); video.classList.add('hidden');
    if (media.kind === 'image' && media.url) {
      if (image.dataset.clipId !== String(clip.id) + '|' + media.path) {
        image.src = media.url; image.dataset.clipId = String(clip.id) + '|' + media.path;
      }
      image.style.filter = filter;
      const dur = Math.max(0.001, M.clipDuration(clip));
      const zoomScale = clip.effects && clip.effects.zoom
        ? 1 + 0.25 * M.clamp(loc.local / dur, 0, 1) : 1;
      image.style.transform = `scale(${zoomScale.toFixed(3)})` + transTransform;
      image.classList.remove('hidden');
    } else {
      image.classList.add('hidden');
      placeholder.classList.remove('hidden');
    }
  } else {
    image.classList.add('hidden');
    video.classList.remove('hidden');
    video.style.filter = filter;
    const dur = Math.max(0.001, M.clipDuration(clip));
    const zoomScale = clip.effects && clip.effects.zoom
      ? 1 + 0.25 * M.clamp(loc.local / dur, 0, 1) : 1;
    video.style.transform = `scale(${zoomScale.toFixed(3)})` + transTransform;
    if (video.dataset.clipId !== String(clip.id) || !video.src) {
      video.preload = 'auto';
      if (media.thumbnail) video.poster = media.thumbnail;
      video.src = media.url || '';
      video.dataset.clipId = String(clip.id);
      // Seeking before metadata loads can be dropped; re-seek on
      // loadedmetadata so the first frame shows even before play.
      const target = sourceTime;
      video.addEventListener('loadedmetadata', function onMeta() {
        video.removeEventListener('loadedmetadata', onMeta);
        try { video.currentTime = Math.min(target,
          Math.max(0, (video.duration || target + 0.1) - 0.05)); } catch (_) {}
      });
      try { video.currentTime = sourceTime; } catch (_) {}
    } else if (force || clipChanged ||
               Math.abs(video.currentTime - sourceTime) > 0.4) {
      video.currentTime = sourceTime;
    }
    video.playbackRate = M.clamp(clip.speed, 0.5, 2);
    // Volume with fade approximation.
    let vol = M.clamp(clip.volume, 0, 1);
    if (clip.audioFadeIn > 0 && loc.local < clip.audioFadeIn) {
      vol *= loc.local / clip.audioFadeIn;
    }
    const remain = M.clipDuration(clip) - loc.local;
    if (clip.audioFadeOut > 0 && remain < clip.audioFadeOut) {
      vol *= Math.max(0, remain / clip.audioFadeOut);
    }
    video.volume = M.clamp(vol, 0, 1);
    video.muted = false;
    if (playing && video.paused) video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
  }
  renderPreviewTexts();
}

function renderPreviewOverlay() {
  const ovEl = $('preview-overlay'), ovImg = $('preview-overlay-img');
  if (!ovEl) return;
  const t = previewTime();
  const st = project.trackState || {};
  const actives = (project.overlays || [])
    .filter((o) => t >= o.start && t < o.end && !(st['V' + (o.track || 2)] || {}).hidden)
    .sort((a, b) => (a.track || 2) - (b.track || 2));
  // Stack every active overlay (export composites all tracks).
  let stack = $('preview-overlay-stack');
  if (!stack) { stack = document.createElement('div'); stack.id = 'preview-overlay-stack';
    stack.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    $('stage').appendChild(stack); }
  const topId = actives.length ? actives[actives.length - 1].id : null;
  [...stack.children].forEach((ch) => { if (!actives.some((o) => String(o.id) === ch.dataset.ovStackId)) ch.remove(); });
  actives.filter((o) => o.id !== topId).forEach((o) => {
    const m = M.mediaById(project, o.mediaId); if (!m || !m.url) return;
    let el = stack.querySelector(`[data-ov-stack-id="${o.id}"]`);
    if (!el) { el = document.createElement(m.kind === 'image' ? 'img' : 'video');
      el.dataset.ovStackId = String(o.id); el.muted = true; el.playsInline = true;
      el.style.cssText = 'position:absolute;transform:translate(-50%,-50%)'; stack.appendChild(el); }
    const xy = M.overlayXY(o);
    el.style.width = (xy.scale * 100) + '%'; el.style.left = (xy.x * 100) + '%'; el.style.top = (xy.y * 100) + '%';
    if (el.getAttribute('src') !== m.url) el.src = m.url;
    if (m.kind !== 'image') { const want = (o.trimStart || 0) + (t - o.start);
      if (Math.abs(el.currentTime - want) > 0.35) { try { el.currentTime = want; } catch (_) {} }
      if (playing && el.paused) el.play().catch(() => {}); if (!playing && !el.paused) el.pause(); }
  });
  // Graphics preview (subscribe/lower-third/arrow/circle badges).
  let gfx = $('preview-graphics');
  if (!gfx) { gfx = document.createElement('div'); gfx.id = 'preview-graphics';
    gfx.style.cssText = 'position:absolute;inset:0;pointer-events:none'; $('stage').appendChild(gfx); }
  gfx.innerHTML = '';
  (project.graphics || []).filter((g) => t >= g.start && t < g.end).forEach((g) => {
    const d = document.createElement('div');
    d.textContent = g.kind === 'arrow' ? '---->' + (g.text ? ' ' + g.text : '') : (g.text || (g.kind === 'subscribe' ? 'SUBSCRIBE' : ''));
    d.style.cssText = g.kind === 'subscribe'
      ? 'position:absolute;left:36%;top:84%;width:28%;height:7.5%;background:#e62117;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;border-radius:4px'
      : g.kind === 'circle'
      ? 'position:absolute;left:38%;top:30%;width:24%;height:34%;border:4px solid #ffb020'
      : g.kind === 'lowerThird'
      ? 'position:absolute;left:5%;top:78%;width:52%;height:11%;background:rgba(0,0,0,.62);border-left:6px solid #ff8c42;color:#fff;display:flex;align-items:center;padding-left:3%;font-weight:600'
      : 'position:absolute;left:62%;top:72%;color:#ffb020;font-weight:800;font-size:28px';
    gfx.appendChild(d);
  });
  const active = actives[actives.length - 1];
  const handle = $('overlay-handle');
  if (!active) { ovEl.classList.add('hidden'); ovImg.classList.add('hidden');
    if (handle) handle.classList.add('hidden'); ovEl.pause(); return; }
  const media = M.mediaById(project, active.mediaId);
  if (!media || !media.url) { ovEl.classList.add('hidden'); ovImg.classList.add('hidden');
    if (handle) handle.classList.add('hidden'); return; }
  const xy = M.overlayXY(active);
  const el = media.kind === 'image' ? ovImg : ovEl;
  const other = media.kind === 'image' ? ovEl : ovImg;
  other.classList.add('hidden'); if (other.pause) other.pause();
  el.style.width = (xy.scale * 100) + '%'; el.style.height = 'auto';
  el.style.left = (xy.x * 100) + '%'; el.style.right = 'auto';
  el.style.top = (xy.y * 100) + '%'; el.style.bottom = 'auto';
  el.style.transform = 'translate(-50%,-50%)';
  el.classList.toggle('selected', active.id === selectedOverlayId);
  el.title = 'Drag to move overlay';
  if (handle) {
    const show = active.id === selectedOverlayId;
    handle.classList.toggle('hidden', !show);
    if (show) {
      const stage = $('stage');
      const hFrac = (el.offsetHeight || stage.clientHeight * 0.2) /
        Math.max(1, stage.clientHeight);
      handle.style.left = ((xy.x + xy.scale / 2) * 100) + '%';
      handle.style.top = ((xy.y + hFrac / 2) * 100) + '%';
    }
  }
  if (el.dataset.ovId !== String(active.id)) { el.src = media.url; el.dataset.ovId = String(active.id); }
  el.classList.remove('hidden');
  if (media.kind !== 'image') {
    const want = (active.trimStart || 0) + (t - active.start);
    if (Math.abs(el.currentTime - want) > 0.35) { try { el.currentTime = want; } catch (_) {} }
    if (playing && el.paused) el.play().catch(() => {});
    if (!playing && !el.paused) el.pause();
  }
}
function renderPreviewTexts() {
  renderPreviewOverlay();
  const wrap = $('preview-texts');
  wrap.innerHTML = '';
  const stageH = $('stage').clientHeight || 400;
  project.texts.forEach((text) => {
    if (previewTime() < text.start || previewTime() > text.end) return;
    const el = document.createElement('div');
    el.className = 'preview-text';
    const anim = text.animation || 'None';
    const local = previewTime() - text.start;
    el.textContent = anim === 'Typewriter'
      ? text.text.slice(0, Math.max(1, Math.floor(local / 0.09) + 1))
      : text.text;
    if (anim === 'Fade') {
      el.style.opacity = String(M.clamp(Math.min(local / 0.4,
        (text.end - previewTime()) / 0.4), 0, 1));
    }
    M.normalizeText(text);
    el.style.fontSize = Math.max(12, stageH * text.size) + 'px';
    el.style.color = text.color;
    el.style.left = (text.x * 100) + '%';
    el.style.top = (text.y * 100) + '%';
    let transform = 'translate(-50%,-50%)';
    if (anim === 'Pop') {
      const sc = 0.4 + 0.6 * M.clamp(local / 0.35, 0, 1);
      transform += ` scale(${sc.toFixed(3)})`;
    } else if (anim === 'SlideUp') {
      const dy = (1 - M.clamp(local / 0.45, 0, 1)) * stageH * 0.08;
      transform += ` translateY(${dy.toFixed(1)}px)`;
    }
    el.style.transform = transform;
    if (text.id === selectedTextId) el.classList.add('selected');
    el.title = 'Drag to move text';
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      selectedTextId = text.id;
      const stage = $('stage').getBoundingClientRect();
      const move = (ev) => {
        text.x = M.clamp((ev.clientX - stage.left) / stage.width, 0.05, 0.95);
        text.y = M.clamp((ev.clientY - stage.top) / stage.height, 0.05, 0.95);
        text.position = 'Custom';
        el.style.left = (text.x * 100) + '%';
        el.style.top = (text.y * 100) + '%';
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        scheduleHistory(); renderTextProps(); renderPreviewTexts();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      renderTextProps();
    });
    if (text.id === selectedTextId) {
      const handle = document.createElement('span');
      handle.className = 'text-handle';
      handle.title = 'Drag to resize text';
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const startX = e.clientX, startSize = text.size;
        const stageW = $('stage').clientWidth || 640;
        const move = (ev) => {
          text.size = M.clamp(startSize + (ev.clientX - startX) / stageW * 0.5,
            0.02, 0.2);
          el.style.fontSize = Math.max(12, stageH * text.size) + 'px';
        };
        const up = () => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          scheduleHistory(); renderTextProps(); renderPreviewTexts();
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      });
      el.appendChild(handle);
    }
    el.addEventListener('dblclick', (e) => {
      e.preventDefault(); e.stopPropagation();
      selectedTextId = text.id; renderAll();
      const input = $('text-content');
      input.focus(); input.select();
    });
    wrap.appendChild(el);
  });
  renderPreviewCaption(stageH);
}
function renderPreviewCaption(stageH) {
  const el = $('preview-caption');
  const cap = (project.captions || []).find(
    (c) => previewTime() >= c.start && previewTime() <= c.end);
  if (!cap) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const style = Object.assign(M.defaultCaptionStyle(), project.captionStyle || {});
  el.classList.remove('hidden');
  el.style.fontSize = Math.max(12, stageH * style.size) + 'px';
  el.style.color = style.color;
  el.style.background = 'rgba(0,0,0,' + (style.boxOpacity ?? 0.55) + ')';
  el.style.top = style.position === 'Top' ? '8%' : style.position === 'Center' ? '50%' : 'auto';
  el.style.bottom = style.position === 'Bottom' || !style.position ? '7%' : 'auto';
  el.style.transform = style.position === 'Center' ? 'translate(-50%,-50%)' : 'translateX(-50%)';
  if (style.uppercase) cap = Object.assign({}, cap, { text: cap.text.toUpperCase() });
  if (style.wordHighlight) {
    const words = cap.text.split(/\s+/).filter(Boolean);
    const frac = (previewTime() - cap.start) / Math.max(0.01, cap.end - cap.start);
    const active = Math.min(words.length - 1, Math.floor(frac * words.length));
    el.innerHTML = '';
    words.forEach((word, i) => {
      const span = document.createElement('span');
      span.textContent = word + (i < words.length - 1 ? ' ' : '');
      if (i === active) span.style.color = style.highlightColor;
      el.appendChild(span);
    });
  } else {
    el.textContent = cap.text;
  }
}

function syncMusic(force) {
  const music = M.mediaById(project, project.musicMediaId);
  if (!music || !music.url) { musicAudio.pause(); return; }
  if (musicAudio.dataset.mediaId !== String(music.id)) {
    musicAudio.src = music.url;
    musicAudio.dataset.mediaId = String(music.id);
  }
  if (force || Math.abs(musicAudio.currentTime - playhead) > 0.5) {
    try { musicAudio.currentTime = Math.min(playhead, Math.max(0, music.duration - 0.05)); } catch (_) {}
  }
  let vol = M.clamp(project.musicVolume, 0, 1);
  const t = total();
  if (project.musicFadeIn > 0 && playhead < project.musicFadeIn) {
    vol *= playhead / project.musicFadeIn;
  }
  if (project.musicFadeOut > 0 && t - playhead < project.musicFadeOut) {
    vol *= Math.max(0, (t - playhead) / project.musicFadeOut);
  }
  musicAudio.volume = M.clamp(vol, 0, 1);
  if (playing && musicAudio.paused && playhead < music.duration) {
    musicAudio.play().catch(() => {});
  }
  if (!playing && !musicAudio.paused) musicAudio.pause();
}

function tick() {
  if (!playing) return;
  playhead = playheadAtStart + (performance.now() - playClockStart) / 1000;
  if (playhead >= total()) {
    playhead = total();
    pause();
    syncPreview(true); syncMusic(true); updatePlayheadUI();
    return;
  }
  syncPreview(false);
  syncMusic(false);
  updatePlayheadUI();
  rafId = requestAnimationFrame(tick);
}
function play() {
  skimTime = null;
  if (!project.clips.length) { setStatus('Add a clip first.', true); return; }
  if (playhead >= total() - 0.01) playhead = 0;
  playing = true;
  playClockStart = performance.now();
  playheadAtStart = playhead;
  setPlayIcon();
  syncPreview(true); syncMusic(true);
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}
function pause() {
  playing = false;
  setPlayIcon();
  video.pause(); musicAudio.pause();
  cancelAnimationFrame(rafId);
}
$('btn-play').addEventListener('click', () => (playing ? pause() : play()));
$('btn-start').addEventListener('click', () => seek(0));
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  const mod = e.ctrlKey || e.metaKey;
  const modalOpen = document.querySelector('.modal-backdrop:not(.hidden)');
  if (e.code === 'Escape') {
    document.querySelectorAll('.modal-backdrop').forEach((m) => {
      if (m.id !== 'export-bar') m.classList.add('hidden');
    });
    return;
  }
  if (modalOpen) return;
  if (typing) return; // never hijack typing (incl. Ctrl+S/O/I in fields)
  if (mod && e.code === 'KeyZ') {
    e.preventDefault(); e.shiftKey ? redo() : undo(); return;
  }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (mod && e.code === 'KeyS') { e.preventDefault(); $('btn-save').click(); return; }
  if (mod && e.code === 'KeyO') { e.preventDefault(); $('btn-open').click(); return; }
  if (mod && e.code === 'KeyI') { e.preventDefault(); $('btn-import').click(); return; }
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.code === 'KeyS') { $('btn-split').click(); }
  else if (e.code === 'Delete' || e.code === 'Backspace') {
    if (selectedTextId) $('btn-text-delete').click();
    else if (selectedClipId) $('btn-clip-delete').click();
  }
  else if (e.code === 'KeyF') { $('btn-fullscreen').click(); }
  else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code) &&
           window.__catcapNudge && window.__catcapNudge(e)) { e.preventDefault(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); seek(playhead - (e.shiftKey ? 5 : 1)); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); seek(playhead + (e.shiftKey ? 5 : 1)); }
  else if (e.code === 'Home') { e.preventDefault(); seek(0); }
  else if (e.code === 'End') { e.preventDefault(); seek(total()); }
});

// ---------- properties panel ----------
function bindNumber(id, get, set) {
  const el = $(id);
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    if (isFinite(v)) { set(v); afterEdit(); }
  });
  return () => { el.value = get(); };
}
function bindRange(id, get, set, labelId, fmt) {
  const el = $(id);
  el.addEventListener('input', () => {
    set(parseFloat(el.value));
    if (labelId) $(labelId).textContent = fmt ? fmt(parseFloat(el.value)) : el.value;
    afterEdit();
  });
  return () => {
    el.value = get();
    if (labelId) $(labelId).textContent = fmt ? fmt(get()) : get();
  };
}
function afterEdit() {
  scheduleHistory();
  playhead = M.clamp(playhead, 0, total());
  renderTimeline();
  syncPreview(true);
  updatePlayheadUI();
}
const clip = () => selectedClip();
const refreshers = [
  bindNumber('prop-trim-start', () => clip() ? clip().trimStart.toFixed(2) : 0,
    (v) => { if (clip()) clip().trimStart = Math.max(0, Math.min(v, clip().trimEnd - 0.1)); }),
  bindNumber('prop-trim-end', () => clip() ? clip().trimEnd.toFixed(2) : 0,
    (v) => { if (clip()) { const m = M.mediaById(project, clip().mediaId); clip().trimEnd = Math.min(m ? m.duration : v, Math.max(clip().trimStart + 0.1, v)); } }),
  bindRange('prop-speed', () => clip() ? clip().speed : 1,
    (v) => { if (clip()) clip().speed = v; }, 'prop-speed-val', (v) => v.toFixed(2) + 'x'),
  bindRange('prop-volume', () => clip() ? clip().volume : 1,
    (v) => { if (clip()) clip().volume = v; }, 'prop-volume-val', (v) => Math.round(v * 100) + '%'),
  bindNumber('prop-fade-in', () => clip() ? clip().audioFadeIn : 0,
    (v) => { if (clip()) clip().audioFadeIn = M.clamp(v, 0, 10); }),
  bindNumber('prop-fade-out', () => clip() ? clip().audioFadeOut : 0,
    (v) => { if (clip()) clip().audioFadeOut = M.clamp(v, 0, 10); }),
  bindRange('prop-brightness', () => clip() ? clip().brightness : 0,
    (v) => { if (clip()) clip().brightness = v; }),
  bindRange('prop-contrast', () => clip() ? clip().contrast : 0,
    (v) => { if (clip()) clip().contrast = v; }),
  bindRange('prop-saturation', () => clip() ? clip().saturation : 0,
    (v) => { if (clip()) clip().saturation = v; }),
  bindRange('prop-blur', () => clip() ? clip().effects.blur : 0,
    (v) => { if (clip()) clip().effects.blur = v; }, 'prop-blur-val', (v) => v.toFixed(1)),
  bindNumber('prop-transition-dur', () => clip() ? clip().transitionDuration : 0.5,
    (v) => { if (clip()) clip().transitionDuration = M.clamp(v, 0.2, 1.5); }),
];
$('prop-filter').addEventListener('change', (e) => {
  if (clip()) { clip().filter = e.target.value; afterEdit(); }
});
$('prop-transition').addEventListener('change', (e) => {
  if (clip()) { clip().transitionToNext = e.target.value; afterEdit(); }
});
['sharpen', 'sepia', 'invert', 'pixelate', 'vignette', 'zoom', 'glitch', 'rgbSplit', 'filmGrain', 'lightLeak', 'shake', 'zoomPunch', 'reverse', 'freeze', 'bgBlur', 'smoothSlow', 'chromaKey'].forEach((fx) => {
  $('fx-' + fx).addEventListener('change', (e) => {
    if (clip()) { clip().effects[fx] = e.target.checked; afterEdit(); }
  });
});
$('fx-chroma-color').addEventListener('input', (e) => {
  if (clip()) { clip().effects.chromaColor = e.target.value; afterEdit(); }
});
function moveClip(dir) {
  const i = project.clips.findIndex((c) => c.id === selectedClipId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= project.clips.length) return;
  const tI = project.clips[i].transitionToNext, tJ = project.clips[j].transitionToNext;
  const dI = project.clips[i].transitionDuration, dJ = project.clips[j].transitionDuration;
  [project.clips[i], project.clips[j]] = [project.clips[j], project.clips[i]];
  project.clips[i].transitionToNext = tI; project.clips[i].transitionDuration = dI;
  project.clips[j].transitionToNext = tJ; project.clips[j].transitionDuration = dJ;
  renderAll(); syncPreview(true);
}
$('btn-clip-left').addEventListener('click', () => moveClip(-1));
$('btn-clip-right').addEventListener('click', () => moveClip(1));
$('btn-clip-dupe').addEventListener('click', () => {
  const i = project.clips.findIndex((c) => c.id === selectedClipId);
  if (i < 0) return;
  const copy = JSON.parse(JSON.stringify(project.clips[i]));
  copy.id = project.nextId++;
  copy.transitionToNext = 'None'; // transition belongs to the junction, not the copy
  project.clips.splice(i + 1, 0, copy);
  toast('Clip duplicated. Captions/text after it were not shifted.');
  selectedClipId = copy.id;
  renderAll(); syncPreview(true);
});
$('btn-clip-delete').addEventListener('click', () => {
  const idx = project.clips.findIndex((c) => c.id === selectedClipId);
  if (idx >= 0) {
    const starts = M.clipStarts(project);
    const removedStart = starts[idx];
    const removedDur = M.clipDuration(project.clips[idx]) -
      M.effectiveTransition(project, idx);
    M.retimeAfter(project, removedStart, -removedDur);
  }
  project.clips = project.clips.filter((c) => c.id !== selectedClipId);
  playhead = M.clamp(playhead, 0, total());
  selectedClipId = project.clips.length
    ? project.clips[Math.min(idx, project.clips.length - 1)].id : null;
  currentClipIndex = -1;
  renderAll(); syncPreview(true);
  toast('Clip deleted — Ctrl+Z to undo.');
});
$('btn-split').addEventListener('click', () => {
  const idx = M.splitAt(project, playhead);
  if (idx < 0) { setStatus('Move the playhead inside a clip to split it.', true); return; }
  selectedClipId = project.clips[idx].id;
  setStatus('Clip split.');
  renderAll(); syncPreview(true);
});

function renderProps() {
  const c = selectedClip();
  $('props-empty').classList.toggle('hidden', Boolean(c));
  $('props-clip').classList.toggle('hidden', !c);
  if (c) {
    const media = M.mediaById(project, c.mediaId);
    $('prop-name').textContent = media ? media.name : 'Missing media';
    refreshers.forEach((r) => r());
    $('prop-filter').value = c.filter;
    $('prop-transition').value = c.transitionToNext;
    ['sharpen', 'sepia', 'invert', 'pixelate', 'vignette', 'zoom', 'glitch', 'rgbSplit', 'filmGrain', 'lightLeak', 'shake', 'zoomPunch', 'reverse', 'freeze', 'bgBlur', 'smoothSlow', 'chromaKey'].forEach((fx) => {
      $('fx-' + fx).checked = Boolean(c.effects[fx]);
    });
  }
  renderTextProps();
}

// ---------- text overlays ----------
$('btn-add-text').addEventListener('click', () => {
  const t = total();
  const start = t > 0 ? Math.min(playhead, Math.max(0, t - 0.5)) : 0;
  const text = M.normalizeText({
    id: project.nextId++, text: 'Your text',
    start: Math.round(start * 10) / 10,
    end: Math.round((start + 3) * 10) / 10,
    size: 0.06, color: '#ffffff', position: 'Bottom', animation: 'None',
    x: 0.5, y: 0.88,
  }, t > 0 ? t : undefined);
  project.texts.push(text);
  selectedTextId = text.id;
  renderAll(); syncPreview(true);
});
function selectedText() {
  return project.texts.find((t) => t.id === selectedTextId) || null;
}
function renderTextProps() {
  const text = selectedText();
  $('props-text').classList.toggle('hidden', !text);
  if (text) {
    $('text-content').value = text.text;
    $('text-start').value = text.start;
    $('text-end').value = text.end;
    $('text-size').value = text.size;
    $('text-color').value = typeof text.color === 'string' ? text.color : '#ffffff';
    $('text-position').value = text.position;
    $('text-animation').value = text.animation || 'None';
  }
  const list = $('text-list');
  list.innerHTML = '';
  project.texts.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'text-chip' + (t.id === selectedTextId ? ' selected' : '');
    b.innerHTML = '<span class="t-badge">T</span><span class="t-label"></span>' +
      `<span class="t-time">${M.fmtTime(t.start)}–${M.fmtTime(t.end)}</span>`;
    b.querySelector('.t-label').textContent = t.text || '(empty text)';
    b.onclick = () => { selectedTextId = t.id; renderAll(); seek(t.start); };
    list.appendChild(b);
  });
}
[['text-content', 'text', (v) => v], ['text-start', 'start', parseFloat],
 ['text-end', 'end', parseFloat], ['text-size', 'size', parseFloat],
 ['text-color', 'color', (v) => v], ['text-position', 'position', (v) => v],
 ['text-animation', 'animation', (v) => v],
].forEach(([id, key, conv]) => {
  $(id).addEventListener('input', (e) => {
    const t = selectedText();
    if (!t) return;
    const v = conv(e.target.value);
    if (typeof v === 'number' && !isFinite(v)) return;
    t[key] = v;
    if (key === 'position' && v !== 'Custom') {
      t.x = 0.5;
      t.y = v === 'Top' ? 0.1 : v === 'Center' ? 0.5 : 0.88;
    }
    M.normalizeText(t, total() > 0 ? total() : undefined);
    scheduleHistory();
    renderTimeline(); renderPreviewTexts();
  });
});
$('btn-text-delete').addEventListener('click', () => {
  project.texts = project.texts.filter((t) => t.id !== selectedTextId);
  selectedTextId = null;
  renderAll(); syncPreview(true);
  toast('Text deleted — Ctrl+Z to undo.');
});

// ---------- music / format ----------
$('music-volume').addEventListener('input', (e) => {
  project.musicVolume = parseFloat(e.target.value); syncMusic(false); scheduleHistory();
});
$('music-fade-in').addEventListener('input', (e) => {
  project.musicFadeIn = Math.max(0, parseFloat(e.target.value) || 0); scheduleHistory();
});
$('music-fade-out').addEventListener('input', (e) => {
  project.musicFadeOut = Math.max(0, parseFloat(e.target.value) || 0); scheduleHistory();
});
$('btn-music-clear').addEventListener('click', () => {
  project.musicMediaId = null; musicAudio.pause(); renderAll();
});
$('sel-aspect').addEventListener('change', (e) => {
  project.aspect = e.target.value; applyAspect(); scheduleHistory();
});
$('sel-quality').addEventListener('change', (e) => {
  // Every quality is free, 4K included — no paywall.
  project.exportLongSide = parseInt(e.target.value, 10); scheduleHistory();
});
function applyAspect() {
  const stage = $('stage');
  stage.className = 'stage ' + (project.aspect === '9:16' ? 'aspect-vertical'
    : project.aspect === '1:1' ? 'aspect-square' : 'aspect-wide');
  renderPreviewTexts();
}

// ---------- project save/open, export ----------
function serializableProject() {
  const copy = JSON.parse(JSON.stringify(project));
  copy.media.forEach((m) => { delete m.thumbnail; delete m.url; });
  return copy;
}
$('btn-save').addEventListener('click', async () => {
  try {
    const res = await window.catcap.saveProject(serializableProject());
    if (res.saved) {
      savedSnapshot = snapshotProject(); updateDirtyUI();
      setStatus('Project saved.', false, true);
    }
  } catch (e) { setStatus(e.message, true); }
});
$('btn-open').addEventListener('click', async () => {
  if (updateDirtyUI() && (project.clips.length || project.media.length) &&
      !window.confirm('You have unsaved changes. Open another project anyway?')) return;
  try {
    const res = await window.catcap.openProject();
    if (!res.opened) return;
    pause();
    project = M.sanitizeProject(Object.assign(M.newProject(), res.project)); mediaSel.clear(); mediaLastClickId = null; if (typeof selectedOverlayId !== 'undefined') selectedOverlayId = null;
    project.clips.forEach((c) => {
      c.effects = Object.assign(M.defaultEffects(), c.effects || {});
      if (!c.transitionToNext) c.transitionToNext = 'None';
      if (!c.transitionDuration) c.transitionDuration = 0.5;
    });
    project.captions = project.captions || [];
    project.overlays = project.overlays || [];
    project.captionStyle = Object.assign(M.defaultCaptionStyle(), project.captionStyle || {});
    selectedClipId = project.clips.length ? project.clips[0].id : null;
    selectedTextId = null; playhead = 0; currentClipIndex = -1;
    $('sel-aspect').value = project.aspect;
    $('sel-quality').value = String(project.exportLongSide);
    $('music-volume').value = project.musicVolume;
    $('music-fade-in').value = project.musicFadeIn || 0;
    $('music-fade-out').value = project.musicFadeOut || 0;
    applyAspect(); renderAll(); syncPreview(true); syncMusic(true);
    history.reset(snapshotProject());
    savedSnapshot = snapshotProject();
    updateHistoryButtons(); updateDirtyUI();
    setStatus('Project opened.', false, true);
  } catch (e) { setStatus('Could not open project: ' + e.message, true); }
});
window.catcap.onExportProgress((fraction) => {
  $('export-progress-bar').style.width = Math.round(fraction * 100) + '%';
  $('export-pct').textContent = Math.round(fraction * 100) + '%';
});
$('btn-export').addEventListener('click', async () => {
  if (!project.clips.length) { setStatus('Add a clip to the timeline first.', true); return; }
  pause();
  $('export-bar').classList.remove('hidden');
  $('export-progress-bar').style.width = '0%';
  $('export-pct').textContent = '0%';
  $('btn-export').disabled = true;
  try {
    const res = await window.catcap.exportStart(serializableProject());
    if (res.exported) setStatus('Export finished: ' + res.path, false, true);
    else setStatus('Export cancelled.', false, true);
  } catch (e) {
    if (/cancelled/i.test(e.message)) setStatus('Export cancelled.', false, true);
    else setStatus(e.message, true, true);
  }
  $('export-bar').classList.add('hidden');
  $('btn-export').disabled = false;
});
$('btn-export-cancel').addEventListener('click', () => window.catcap.exportCancel());

// Filter preset chips + transition segments mirror the (hidden) selects,
// which remain the single source of truth for the existing logic.
function buildChoiceControls() {
  const chips = $('filter-chips');
  chips.innerHTML = '';
  Object.keys(M.FILTER_PRESETS).forEach((name) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = name;
    b.dataset.filter = name;
    b.onclick = () => {
      const sel = $('prop-filter');
      sel.value = name;
      sel.dispatchEvent(new Event('change'));
      syncChoiceControls();
    };
    chips.appendChild(b);
  });
  const segs = $('transition-segments');
  segs.innerHTML = '';
  [['None', 'None'], ['Fade', 'Fade'], ['WhipPan', 'Whip'],
   ['Zoom', 'Zoom'], ['Glitch', 'Glitch'], ['DipWhite', 'Flash'],
   ['DipBlack', 'Dip'], ['SlideLeft', 'Slide ←'], ['SlideRight', 'Slide →'],
   ['Circle', 'Circle'], ['Dissolve', 'Dissolve'],
   ['BlurDissolve', 'Blur'], ['FilmBurn', 'Burn'], ['SplitScreen', 'Split'],
   ['Kaleidoscope', 'Kaleido'], ['WhipUp', 'Whip ↑']].forEach(([value, label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.transition = value;
    b.title = value === 'None' ? 'Hard cut' : label + ' transition';
    b.onclick = () => {
      const sel = $('prop-transition');
      sel.value = value;
      sel.dispatchEvent(new Event('change'));
      syncChoiceControls();
    };
    segs.appendChild(b);
  });
}
function syncChoiceControls() {
  const c = selectedClip();
  document.querySelectorAll('#filter-chips .chip').forEach((b) => {
    b.classList.toggle('active', Boolean(c) && b.dataset.filter === c.filter);
  });
  document.querySelectorAll('#transition-segments button').forEach((b) => {
    b.classList.toggle('active', Boolean(c) && b.dataset.transition === c.transitionToNext);
  });
}

// ---------- captions + overlay ----------
function renderCaptions() {
  const style = Object.assign(M.defaultCaptionStyle(), project.captionStyle || {});
  project.captionStyle = style;
  $('cap-color').value = style.color;
  $('cap-highlight').value = style.highlightColor;
  $('cap-size').value = style.size;
  $('cap-word-highlight').checked = Boolean(style.wordHighlight);
  const list = $('caption-list');
  list.innerHTML = '';
  (project.captions || []).forEach((cap, i) => {
    const row = document.createElement('div');
    row.className = 'caption-row';
    row.innerHTML = `<span class="cap-time">${M.fmtTime(cap.start)}</span>` +
      `<input type="text" class="cap-text"><button class="cap-del" title="Delete caption">×</button>`;
    const input = row.querySelector('.cap-text');
    input.value = cap.text;
    input.addEventListener('input', () => {
      cap.text = input.value; scheduleHistory(); renderPreviewTexts();
    });
    input.addEventListener('focus', () => seek(cap.start));
    row.querySelector('.cap-del').onclick = () => {
      project.captions.splice(i, 1); renderAll(); syncPreview(true);
    };
    list.appendChild(row);
  });
  if (!(project.captions || []).length) {
    list.innerHTML = '<p class="muted small">No captions yet. Press Auto-captions.</p>';
  }
}
function renderOverlays() {
  const list = $('overlay-list');
  list.innerHTML = '';
  (project.overlays || []).forEach((ov, i) => {
    const media = M.mediaById(project, ov.mediaId);
    const row = document.createElement('div');
    row.className = 'overlay-row';
    row.innerHTML = `<span class="ov-name"></span>` +
      `<span class="muted small">${M.fmtTime(ov.start)}–${M.fmtTime(ov.end)}</span>` +
      `<label class="ov-key"><input type="checkbox" ${ov.chromaKey ? 'checked' : ''}> key</label>` +
      `<button class="cap-del" title="Delete overlay">×</button>`;
    row.querySelector('.ov-name').textContent = media ? media.name : 'Missing';
    row.querySelector('.ov-key input').addEventListener('change', (e) => {
      ov.chromaKey = e.target.checked; scheduleHistory();
    });
    row.querySelector('.cap-del').onclick = () => {
      project.overlays.splice(i, 1); renderAll();
    };
    list.appendChild(row);
  });
}
let captionsRunning = false;
async function runAutoCaptions() {
  if (captionsRunning) return;
  if (!project.clips.length) { setStatus('Add a clip first.', true, true); return; }
  if ((project.captions || []).length &&
      !window.confirm(`Replace ${project.captions.length} existing caption lines with new auto-captions?`)) return;
  captionsRunning = true;
  const btn = $('btn-auto-captions'); const btn2 = $('btn-captions');
  btn.disabled = true; if (btn2) btn2.disabled = true; btn.textContent = 'Listening…';
  setStatus('Auto-captions running offline (whisper.cpp)…');
  try {
    const langEl = $('cap-language');
    const res = await window.catcap.captionsAuto(serializableProject(), langEl ? langEl.value : 'auto');
    if (!(res.cues || []).length) {
      setStatus('No speech found — existing captions kept.' +
        ((res.warnings || []).length ? ' ' + res.warnings.join('; ') : ''), true, true);
      return;
    }
    project.captions = (res.cues || []).map((c) =>
      ({ id: project.nextId++, start: c.start, end: c.end, text: c.text }));
    if ((res.warnings || []).length) toast('Some clips skipped: ' + res.warnings.join('; '), true);
    setStatus(project.captions.length
      ? `Auto-captions done: ${project.captions.length} lines. Edit any line below.`
      : 'No speech found in the timeline clips.', !project.captions.length, true);
    renderAll(); syncPreview(true);
    if (project.captions.length) seek(project.captions[0].start);
  } catch (e) { setStatus(e.message, true, true); }
  finally { captionsRunning = false; btn.disabled = false; if (btn2) btn2.disabled = false; btn.textContent = 'Auto-captions'; }
}
$('btn-auto-captions').addEventListener('click', runAutoCaptions);
$('btn-captions').addEventListener('click', runAutoCaptions);
$('btn-import-srt').addEventListener('click', async () => {
  try {
    const res = await window.catcap.captionsImportSrt();
    if (!res.cues) return;
    if (!res.cues.length) { setStatus('No captions found in that SRT file — existing captions kept.', true, true); return; }
    if ((project.captions || []).length &&
        !window.confirm(`Replace ${project.captions.length} existing caption lines with the imported SRT?`)) return;
    project.captions = res.cues.map((c) =>
      ({ id: project.nextId++, start: c.start, end: c.end, text: c.text }));
    setStatus(`Imported ${project.captions.length} caption lines.`, false, true);
    renderAll(); syncPreview(true);
  } catch (e) { setStatus(e.message, true, true); }
});
$('btn-export-srt').addEventListener('click', async () => {
  if (!(project.captions || []).length) { setStatus('No captions to export.', true, true); return; }
  try {
    const res = await window.catcap.captionsExportSrt(project.captions);
    if (res.saved) setStatus('Subtitles saved: ' + res.path, false, true);
  } catch (e) { setStatus(e.message, true, true); }
});
$('cap-color').addEventListener('input', (e) => {
  project.captionStyle.color = e.target.value; scheduleHistory(); renderPreviewTexts();
});
$('cap-highlight').addEventListener('input', (e) => {
  project.captionStyle.highlightColor = e.target.value; scheduleHistory(); renderPreviewTexts();
});
$('cap-size').addEventListener('input', (e) => {
  project.captionStyle.size = parseFloat(e.target.value); scheduleHistory(); renderPreviewTexts();
});
$('cap-word-highlight').addEventListener('change', (e) => {
  project.captionStyle.wordHighlight = e.target.checked; scheduleHistory(); renderPreviewTexts();
});
$('btn-add-overlay').addEventListener('click', () => {
  const c = selectedClip();
  if (!c) { setStatus('Select a clip first — its media becomes the overlay.', true, true); return; }
  project.overlays = project.overlays || [];
  project.overlays.push({
    id: project.nextId++, mediaId: c.mediaId,
    start: Math.round(playhead * 10) / 10,
    end: Math.round((playhead + 3) * 10) / 10,
    scale: 0.32, position: 'BottomRight',
    chromaKey: false, chromaColor: '#00ff00', trimStart: c.trimStart,
  });
  setStatus('Overlay added at playhead — drag it in the preview to position.', false, true);
  renderAll();
});

function renderAll() {
  scheduleHistory();
  renderMediaBin();
  renderTimeline();
  renderProps();
  renderCaptions();
  renderOverlays();
  syncChoiceControls();
  setPlayIcon();
  paintAllSliders();
  updatePlayheadUI();
  if (window.__catcapV041Render) window.__catcapV041Render();
  if (window.__catcapV05Render) window.__catcapV05Render();
  if (window.__catcapTracksRender) window.__catcapTracksRender();
}
buildChoiceControls();

// Demo state used only for the automated screenshot check.

// ---------- updates, settings, Donate (Patreon) ----------
let appInfoCache = null;
let pendingUpdate = null;
let donateUrl = window.CatcapDonate.resolveDonateUrl();
function refreshDonateUI() {
  donateUrl = window.CatcapDonate.resolveDonateUrl(donateUrl);
  $('btn-donate-patreon').disabled = false;
  $('input-donate-url').value = donateUrl;
  $('donate-url-text').textContent = donateUrl;
  $('donate-status').textContent =
    'Donations open our Patreon page in your browser.';
}
async function openDonateModal() {
  refreshDonateUI();
  $('donate-modal').classList.remove('hidden');
  // Re-resolve from main in case settings changed; never blocks opening.
  try {
    const info = await window.catcap.appInfo();
    if (info && info.donateUrl) { donateUrl = info.donateUrl; refreshDonateUI(); }
  } catch (_) {}
}
$('btn-donate').addEventListener('click', openDonateModal);
$('btn-donate-close').addEventListener('click', () =>
  $('donate-modal').classList.add('hidden'));
$('donate-modal').addEventListener('mousedown', (e) => {
  if (e.target === $('donate-modal')) $('donate-modal').classList.add('hidden');
});
$('btn-donate-patreon').addEventListener('click', async () => {
  donateUrl = window.CatcapDonate.resolveDonateUrl(donateUrl);
  try {
    const res = await window.catcap.openExternal(donateUrl);
    if (res && res.opened) {
      $('donate-status').textContent = 'Opening Patreon in your browser…';
    } else {
      $('donate-status').textContent =
        'Could not open the browser — use Copy link and paste it there.';
      toast('Could not open Patreon. Copy the link instead.', true);
    }
  } catch (e) {
    $('donate-status').textContent =
      'Could not open the browser — use Copy link and paste it there.';
  }
});
$('btn-donate-owner-toggle').addEventListener('click', () => {
  const box = $('donate-owner-settings');
  const open = box.classList.toggle('hidden') === false;
  $('btn-donate-owner-toggle').setAttribute('aria-expanded', String(open));
});
$('btn-donate-copy').addEventListener('click', async () => {
  donateUrl = window.CatcapDonate.resolveDonateUrl(donateUrl);
  let copied = false;
  try { await window.catcap.copyText(donateUrl); copied = true; }
  catch (_) { try { await navigator.clipboard.writeText(donateUrl); copied = true; } catch (__) {} }
  $('donate-status').textContent = copied ? 'Patreon link copied: ' + donateUrl
    : 'Copy failed — select and copy manually: ' + donateUrl;
  toast(copied ? 'Patreon link copied.' : 'Copy failed — copy the link manually.', !copied);
});
$('btn-save-donate-url').addEventListener('click', async () => {
  const url = window.CatcapDonate.normalizeDonateUrl(
    $('input-donate-url').value);
  if (url && !window.CatcapDonate.isValidDonateUrl(url)) {
    $('donate-status').textContent =
      'That does not look like a valid https:// link.';
    return;
  }
  try {
    const res = await window.catcap.setSettings({ donateUrl: url });
    if (res && res.error) { $('donate-status').textContent = res.error; return; }
    donateUrl = (res && res.donateUrl) || url;
    refreshDonateUI();
    toast(url ? 'Patreon donate link saved.' : 'Reset to the default Patreon link.');
  } catch (e) { toast('Could not save donate link: ' + e.message, true); }
});

let queuedUpdateResult = null;
let updateRetryTimer = null;
function setUpdateBadge(on) {
  ['btn-help', 'btn-update'].forEach((id) => {
    const b = $(id);
    if (b) b.classList.toggle('has-update', Boolean(on));
  });
  const u = $('btn-update');
  if (u) u.title = on && pendingUpdate
    ? `Catcap ${pendingUpdate.version} is available — click to download`
    : 'Check for updates';
}
function blockingModalOpen() {
  return ['welcome-modal', 'whatsnew-modal'].some((id) => {
    const el = $(id);
    return el && !el.classList.contains('hidden');
  });
}
function showUpdateModal(result) {
  pendingUpdate = result.release;
  setUpdateBadge(true);
  // Never fight the welcome / What's New popup: queue and show after it
  // closes instead of stacking or silently losing the update offer.
  if (blockingModalOpen()) {
    if (!queuedUpdateResult) {
      queuedUpdateResult = result;
      const poll = setInterval(() => {
        if (!blockingModalOpen()) {
          clearInterval(poll);
          const queued = queuedUpdateResult;
          queuedUpdateResult = null;
          if (queued) showUpdateModal(queued);
        }
      }, 500);
    } else {
      queuedUpdateResult = result;
    }
    return;
  }
  $('update-title').textContent =
    `Catcap ${result.release.version} is available`;
  $('update-subtitle').textContent =
    `You have ${result.currentVersion}. Download the new version from GitHub.`;
  $('update-notes').textContent =
    result.release.notes || 'See the GitHub release page for what changed.';
  $('update-modal').classList.remove('hidden');
}
async function checkForUpdates(manual, isRetry) {
  try {
    const result = await window.catcap.checkUpdate(manual);
    if (result.status === 'available') {
      showUpdateModal(result);
      if (manual) toast(`Catcap ${result.release.version} is available!`);
    } else if (result.status === 'skipped') {
      // A manual check overrides Skip: the user explicitly asked.
      pendingUpdate = result.release;
      setUpdateBadge(true);
      if (manual) {
        showUpdateModal(result);
        toast(`Catcap ${result.release.version} is available (was skipped).`);
      }
    } else if (result.status === 'current') {
      setUpdateBadge(false);
      if (manual) {
        toast(`Catcap is up to date (${result.currentVersion}).`);
      }
    } else if (result.status === 'error') {
      if (manual) {
        toast('Could not check for updates: ' +
          (result.error || 'network error') +
          ' — check internet/VPN and try again.', true);
      }
      // One quiet retry: startup network/VPN may not be ready at 1.2s.
      if (!isRetry && !updateRetryTimer) {
        updateRetryTimer = setTimeout(() => {
          updateRetryTimer = null;
          checkForUpdates(false, true);
        }, 30000);
      }
    } else if (manual) {
      toast(result.status === 'unconfigured'
        ? 'Set your GitHub repo below first, then check again.'
        : 'Catcap is up to date.');
      if (result.status === 'unconfigured') {
        pendingUpdate = null;
        $('update-title').textContent = 'Check for updates';
        $('update-subtitle').textContent =
          'Catcap checks GitHub Releases for new versions.';
        $('update-notes').textContent =
          'Set the GitHub repo (owner/name) that publishes Catcap releases, ' +
          'then press Check for updates again.';
        $('update-modal').classList.remove('hidden');
      }
    }
    return result;
  } catch (e) {
    if (manual) {
      toast('Could not check for updates: ' + (e.message || e), true);
    }
    if (!isRetry && !updateRetryTimer) {
      updateRetryTimer = setTimeout(() => {
        updateRetryTimer = null;
        checkForUpdates(false, true);
      }, 30000);
    }
    return { status: 'error', error: String(e && e.message || e) };
  }
}
$('btn-update').addEventListener('click', () => checkForUpdates(true));
$('btn-update-later').addEventListener('click', () =>
  $('update-modal').classList.add('hidden'));
$('btn-update-skip').addEventListener('click', async () => {
  if (pendingUpdate) {
    try { await window.catcap.skipUpdate(pendingUpdate.version); } catch (_) {}
    toast(`Skipped Catcap ${pendingUpdate.version}. ` +
      'Manual Check for updates will still show it.');
    setUpdateBadge(false);
  }
  $('update-modal').classList.add('hidden');
});
$('btn-update-download').addEventListener('click', async () => {
  const url = pendingUpdate &&
    (pendingUpdate.downloadUrl || pendingUpdate.pageUrl);
  if (url) {
    const res = await window.catcap.openExternal(url);
    if (res && !res.opened) {
      toast('Could not open browser. Go to github.com/jealousjellyfish09/catcap/releases', true);
      return;
    }
  }
  $('update-modal').classList.add('hidden');
});
$('btn-save-repo').addEventListener('click', async () => {
  const repo = $('input-update-repo').value.trim();
  try {
    const res = await window.catcap.setSettings({ updateRepo: repo });
    if (res && res.error) { toast(res.error, true); return; }
    if (res && res.updateRepo) $('input-update-repo').value = res.updateRepo;
    toast(repo ? `Update repo saved: ${repo}` : 'Update repo cleared.');
    checkForUpdates(true);
  } catch (e) { toast('Could not save repo: ' + e.message, true); }
});

// ---------- What's new / Recommended popup (v0.6.1) ----------
const WHATS_NEW = [
  { id: 'captions', label: 'Auto captions',
    title: 'Generate captions from videos and audios',
    desc: 'Offline auto-captions on your own PC — no account, no upload, ' +
      'no Pro paywall. Styled, editable, Bengali-friendly, burned into ' +
      'export or saved as SRT.',
    action: () => document.querySelector('[data-browser-tab="captions"]').click() },
  { id: 'effects', label: 'Effects',
    title: 'Effects, grades and glitch in one click',
    desc: 'Glitch, RGB split, film grain, light leak, shake, chroma key ' +
      'and color grades — preview live, export exact. All free.',
    action: () => document.querySelector('[data-browser-tab="effects"]').click() },
  { id: 'transitions', label: 'Transitions',
    title: 'Whip pans, zooms and flash cuts',
    desc: 'Pick a transition for the selected clip and Catcap blends it ' +
      'exactly on export — fade, whip pan, zoom, glitch, dip to black.',
    action: () => {
      document.querySelector('[data-browser-tab="effects"]').click();
      const q = $('effects-search'); q.value = 'transition';
      q.dispatchEvent(new Event('input', { bubbles: true }));
    } },
  { id: 'audio', label: 'Audio',
    title: 'Clean voice, duck music, remove silence',
    desc: 'Noise reduction, voice enhance, loudness normalize, music ' +
      'ducking, silence and filler-word removal for talking videos.',
    action: () => $('btn-tools').click() },
  { id: 'enhance', label: 'Enhance',
    title: 'One-click Polish',
    desc: 'Audio cleanup, loudness, color grade, ducking and Bold Pop ' +
      'captions in a single button. Undoable with Ctrl+Z.',
    action: () => $('btn-tools').click() },
  { id: 'tracks', label: 'Multi-track',
    title: 'More tracks, more freedom',
    desc: 'Add video tracks up to V5 and audio tracks up to A5. Drag ' +
      'clips between tracks, leave gaps, hide, mute and lock lanes.',
    action: () => setStatus('Use + Video track / + Audio track above the timeline.', false, true) },
  { id: 'mcp', label: 'AI / MCP',
    title: 'Let your AI edit with Catcap',
    desc: 'Connect Claude, Cursor, VS Code, Windsurf or any MCP client ' +
      'and tell your AI to build and export your video.',
    action: () => $('btn-mcp').click() },
];
let whatsNewCurrent = WHATS_NEW[0];
function renderWhatsNew() {
  const wrap = $('whatsnew-items');
  wrap.innerHTML = '';
  WHATS_NEW.forEach((item) => {
    const b = document.createElement('button');
    b.className = 'whatsnew-item' + (item === whatsNewCurrent ? ' active' : '');
    b.textContent = item.label;
    b.onclick = () => { whatsNewCurrent = item; renderWhatsNew(); };
    wrap.appendChild(b);
  });
  $('whatsnew-title').textContent = whatsNewCurrent.title;
  $('whatsnew-desc').textContent = whatsNewCurrent.desc;
  const v = (appInfoCache && appInfoCache.version) || '';
  $('whatsnew-version').textContent = v ? 'Catcap ' + v : '';
}
async function closeWhatsNew() {
  $('whatsnew-modal').classList.add('hidden');
  const patch = {};
  if (appInfoCache && appInfoCache.version) {
    patch.lastSeenVersion = appInfoCache.version;
  }
  if ($('whatsnew-never').checked) patch.whatsNewDisabled = true;
  try { await window.catcap.setSettings(patch); } catch (_) {}
}
function showWhatsNew() {
  renderWhatsNew();
  $('whatsnew-modal').classList.remove('hidden');
}
window.__catcapShowWhatsNew = showWhatsNew;
$('btn-whatsnew-close').addEventListener('click', closeWhatsNew);
$('whatsnew-modal').addEventListener('mousedown', (e) => {
  if (e.target === $('whatsnew-modal')) closeWhatsNew();
});
$('btn-whatsnew-try').addEventListener('click', async () => {
  const item = whatsNewCurrent;
  await closeWhatsNew();
  try { item.action(); } catch (_) {}
});
$('btn-help-whatsnew').addEventListener('click', () => {
  $('help-modal').classList.add('hidden');
  showWhatsNew();
});

async function initV3() {
  try {
    appInfoCache = await window.catcap.appInfo();
    $('input-update-repo').value = appInfoCache.updateRepo || '';
    const settings = await window.catcap.getSettings();
    donateUrl = window.CatcapDonate.resolveDonateUrl(
      settings && settings.donateUrl,
      appInfoCache && appInfoCache.donateUrl);
  } catch (_) {
    donateUrl = window.CatcapDonate.resolveDonateUrl(donateUrl);
  }
  refreshDonateUI();
  // What's new: first launch of a new version (not first ever launch —
  // the welcome screen covers that), unless user disabled it.
  try {
    const settings2 = await window.catcap.getSettings();
    const version = appInfoCache && appInfoCache.version;
    let welcomed = false;
    try { welcomed = Boolean(localStorage.getItem('catcap-welcomed')); } catch (_) {}
    if (version && !welcomed) {
      await window.catcap.setSettings({ lastSeenVersion: version });
    } else if (M.shouldShowWhatsNew(settings2 && settings2.lastSeenVersion,
        version, settings2 && settings2.whatsNewDisabled)) {
      setTimeout(showWhatsNew, 900);
    }
  } catch (_) {}
  // Quiet startup check: popup only when a newer release exists.
  setTimeout(() => checkForUpdates(false), 1200);
}

window.__catcapDemo = function () {
  project = M.newProject();
  const scene = (c1, c2, sun) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>` +
    `</linearGradient></defs><rect width="640" height="360" fill="url(#g)"/>` +
    `<circle cx="480" cy="92" r="42" fill="${sun}" opacity="0.9"/>` +
    `<path d="M0 300 L170 190 L320 275 L470 175 L640 290 L640 360 L0 360 Z" fill="rgba(10,16,20,0.55)"/>` +
    `<path d="M0 335 L220 255 L420 325 L640 260 L640 360 L0 360 Z" fill="rgba(6,10,13,0.75)"/></svg>`);
  const thumbs = {
    'birthday-clip.mp4': scene('#f7b267', '#e76f51', '#ffe8c2'),
    'cat-photo.jpg': scene('#a8dadc', '#457b9d', '#ffffff'),
    'beach.mp4': scene('#8ecae6', '#219ebc', '#fff3b0'),
  };
  const mk = (name, kind, dur) => {
    const m = { id: project.nextId++, path: name, name, kind, duration: dur,
                width: kind === 'audio' ? 0 : 1280, height: kind === 'audio' ? 0 : 720,
                hasAudio: kind === 'video', url: '',
                thumbnail: thumbs[name] || null };
    project.media.push(m); return m;
  };
  const a = mk('birthday-clip.mp4', 'video', 8);
  const b = mk('cat-photo.jpg', 'image', 3);
  const c = mk('beach.mp4', 'video', 6);
  const music = mk('happy-music.mp3', 'audio', 30);
  project.musicMediaId = music.id;
  const c1 = M.newClip(project.nextId++, a);
  c1.trimEnd = 5; c1.filter = 'Vivid';
  c1.transitionToNext = 'Fade'; c1.transitionDuration = 0.6;
  const c2 = M.newClip(project.nextId++, b);
  c2.effects.zoom = true; c2.transitionToNext = 'SlideLeft';
  const c3 = M.newClip(project.nextId++, c);
  c3.trimStart = 1; c3.trimEnd = 5; c3.speed = 1.25;
  project.clips = [c1, c2, c3];
  project.texts = [{ id: project.nextId++, text: 'Happy Birthday!',
    start: 0.5, end: 4, size: 0.07, color: '#ffffff', position: 'Bottom' }];
  selectedClipId = c1.id;
  playhead = 1.2;
  showApp();
  history.reset(snapshotProject());
  savedSnapshot = snapshotProject();
  updateHistoryButtons(); updateDirtyUI();
  // Stand-in preview frame so the screenshot shows a real stage.
  $('preview-placeholder').classList.add('hidden');
  const img = $('preview-image');
  img.src = scene('#f7b267', '#e76f51', '#ffe8c2');
  img.style.filter = 'brightness(1.03) contrast(1.08) saturate(1.25)';
  img.classList.remove('hidden');
  renderPreviewTexts();
};

window.__catcapDemoPortrait = function (url) {
  project = M.newProject(); project.aspect = '9:16';
  const m = { id: project.nextId++, path: 'portrait.mp4', name: 'portrait.mp4',
    kind: 'video', duration: 4, width: 720, height: 1280, hasAudio: true,
    url: url || '', thumbnail: null };
  project.media.push(m);
  const c = M.newClip(project.nextId++, m);
  project.clips = [c]; selectedClipId = c.id; playhead = 0;
  localStorage.setItem('catcap-welcomed', '1');
  $('welcome-modal').classList.add('hidden');
  showApp(); applyAspect(); renderAll(); syncPreview(true); updatePlayheadUI();
};
window.__catcapDemoEffects = function () {
  window.__catcapDemo();
  const c1 = project.clips[0];
  c1.filter = 'TealOrange';
  Object.assign(c1.effects, { glitch: true, filmGrain: true, lightLeak: true });
  c1.transitionToNext = 'WhipPan';
  project.captions = [
    { id: project.nextId++, start: 0.4, end: 2.6, text: 'Welcome to Catcap captions' },
    { id: project.nextId++, start: 2.7, end: 4.6, text: 'Free forever, no watermark' },
  ];
  project.texts[0].animation = 'Pop';
  playhead = 1.4;
  renderAll();
  renderPreviewTexts();
};

// catcap-no-page-scroll: toggling inspector switches focuses a checkbox;
// Chromium may scroll the page to reveal it, pushing topbar/preview away.
window.addEventListener('scroll', () => window.scrollTo(0, 0), true);
document.addEventListener('focusin', () => {
  requestAnimationFrame(() => window.scrollTo(0, 0));
}, true);
init();

// ---------- v0.4.1: FCP-inspired workspace + MCP panel ----------
// Browser tabs (Media / Effects / Titles / Captions / Index), Inspector
// tabs (Video / Audio / Color), skimming, role lanes, viewer zoom,
// audio meters, and the top-bar MCP button/panel. Original code;
// Final Cut Pro / Dribbble were layout inspiration only (UI_RESEARCH.md).
(function v041() {
  // Move the existing captions box into the Browser Captions tab.
  const capBox = document.querySelector('.captions-box');
  const capSlot = $('captions-slot');
  if (capBox && capSlot) capSlot.appendChild(capBox);

  // --- Browser tabs ---
  document.querySelectorAll('.browser-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.browser-tab').forEach((t) =>
        t.classList.toggle('active', t === tab));
      document.querySelectorAll('.browser-page').forEach((page) =>
        page.classList.toggle('hidden',
          page.dataset.browserPage !== tab.dataset.browserTab));
    });
  });
  // --- Inspector tabs ---
  document.querySelectorAll('.inspector-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.inspector-tab').forEach((t) =>
        t.classList.toggle('active', t === tab));
      const kind = tab.dataset.inspectorTab;
      document.querySelectorAll('[data-inspector]').forEach((sec) => {
        sec.classList.toggle('hidden', sec.dataset.inspector !== kind);
      });
    });
  });

  // Initial inspector filter: Video tab only.
  document.querySelectorAll('[data-inspector]').forEach((sec) => {
    sec.classList.toggle('hidden', sec.dataset.inspector !== 'video');
  });

  // --- Effects browser: searchable, click-to-apply presets ---
  const EFFECT_PRESETS = [
    { group: 'Grades', label: 'Teal & Orange', apply: (c) => { c.filter = 'TealOrange'; },
      active: (c) => c.filter === 'TealOrange' },
    { group: 'Grades', label: 'Cinematic', apply: (c) => { c.filter = 'Cinematic'; },
      active: (c) => c.filter === 'Cinematic' },
    { group: 'Grades', label: 'Faded Film', apply: (c) => { c.filter = 'FadedFilm'; },
      active: (c) => c.filter === 'FadedFilm' },
    { group: 'Grades', label: 'Vivid', apply: (c) => { c.filter = 'Vivid'; },
      active: (c) => c.filter === 'Vivid' },
    { group: 'Grades', label: 'Warm', apply: (c) => { c.filter = 'Warm'; },
      active: (c) => c.filter === 'Warm' },
    { group: 'Grades', label: 'Cool', apply: (c) => { c.filter = 'Cool'; },
      active: (c) => c.filter === 'Cool' },
    { group: 'Grades', label: 'Mono', apply: (c) => { c.filter = 'Mono'; },
      active: (c) => c.filter === 'Mono' },
    { group: 'Grades', label: 'Vintage', apply: (c) => { c.filter = 'Vintage'; },
      active: (c) => c.filter === 'Vintage' },
    { group: 'Grades', label: 'No grade', apply: (c) => { c.filter = 'None'; },
      active: (c) => c.filter === 'None' },
  ];
  [['glitch', 'Glitch'], ['rgbSplit', 'RGB split'], ['filmGrain', 'Film grain'],
   ['lightLeak', 'Light leak'], ['shake', 'Camera shake'],
   ['zoomPunch', 'Zoom punch'], ['zoom', 'Slow zoom'], ['vignette', 'Vignette'],
   ['sepia', 'Sepia'], ['invert', 'Invert'], ['pixelate', 'Pixelate'],
   ['sharpen', 'Sharpen'], ['reverse', 'Reverse'], ['freeze', 'Freeze frame'],
   ['bgBlur', 'Background blur fill'], ['smoothSlow', 'Smooth slow-mo'],
   ['chromaKey', 'Chroma key (green screen)'],
  ].forEach(([key, label]) => EFFECT_PRESETS.push({
    group: 'Effects', label,
    apply: (c) => { c.effects[key] = !c.effects[key]; },
    active: (c) => Boolean(c.effects[key]),
  }));
  [['Fade', 'Fade'], ['WhipPan', 'Whip pan'], ['Zoom', 'Zoom'],
   ['Glitch', 'Glitch cut'], ['DipWhite', 'Flash white'],
   ['DipBlack', 'Dip to black'], ['Dissolve', 'Dissolve'],
   ['SlideLeft', 'Slide left'], ['SlideRight', 'Slide right'],
   ['Circle', 'Circle'], ['Radial', 'Radial'], ['Diagonal', 'Diagonal'],
   ['BlurDissolve', 'Blur dissolve'],
   ['DreamyGlow', 'Dreamy glow'],
   ['FilmBurn', 'Film burn'],
   ['SplitScreen', 'Split screen'],
   ['Kaleidoscope', 'Kaleidoscope'],
   ['SlideDiagonal', 'Slide diagonal'],
   ['WipeCircle', 'Circle wipe'],
   ['PixelBlocks', 'Pixel blocks'],
   ['WhipUp', 'Whip up'],
   ['WhipDown', 'Whip down'],
   ['RevealLeft', 'Reveal left'],
   ['RevealRight', 'Reveal right'],
   ['CoverUp', 'Cover up'],
   ['CoverDown', 'Cover down'],
   ['SliceH', 'Slice horizontal'],
   ['SliceV', 'Slice vertical'],
   ['Squeeze', 'Squeeze'],
   ['WipeUp', 'Wipe up'],
   ['WipeDown', 'Wipe down'],
   ['CornerWipe', 'Corner wipe'],
   ['DoorOpen', 'Door open'],
   ['CurtainClose', 'Curtain close'],
   ['WindLeft', 'Wind left'],
   ['WindRight', 'Wind right'],
   ['FastFade', 'Fast fade'],
   ['SlowFade', 'Slow fade'],
   ['None', 'Hard cut'],
  ].forEach(([value, label]) => EFFECT_PRESETS.push({
    group: 'Transitions', label,
    apply: (c) => { c.transitionToNext = value; },
    active: (c) => c.transitionToNext === value,
  }));

  function renderEffectsBrowser() {
    const wrap = $('effects-browser');
    if (!wrap) return;
    const query = ($('effects-search').value || '').trim().toLowerCase();
    const c = selectedClip();
    wrap.innerHTML = '';
    let lastGroup = null;
    EFFECT_PRESETS.forEach((preset) => {
      if (query && !(preset.label + ' ' + preset.group).toLowerCase().includes(query)) return;
      if (preset.group !== lastGroup) {
        lastGroup = preset.group;
        const h = document.createElement('h3');
        h.className = 'browser-group'; h.textContent = preset.group;
        wrap.appendChild(h);
      }
      const b = document.createElement('button');
      b.className = 'effect-card' + (c && preset.active(c) ? ' active' : '');
      b.innerHTML = '<span class="effect-swatch"></span><span class="effect-label"></span>';
      b.querySelector('.effect-label').textContent = preset.label;
      b.title = c ? `Apply ${preset.label} to selected clip`
                  : 'Select a clip first';
      b.onclick = () => {
        const clipNow = selectedClip();
        if (!clipNow) { setStatus('Select a clip on the timeline first.', true, true); return; }
        preset.apply(clipNow);
        setStatus(`${preset.label} applied.`);
        renderAll(); syncPreview(true);
      };
      wrap.appendChild(b);
    });
    if (!wrap.children.length) {
      wrap.innerHTML = '<p class="muted small">No presets match your search.</p>';
    }
  }
  $('effects-search').addEventListener('input', renderEffectsBrowser);

  // --- Titles browser: one-click presets at the playhead ---
  const TITLE_PRESETS = [
    { label: 'Big title', text: 'Your Title', size: 0.11, position: 'Center',
      color: '#ffffff', animation: 'Pop', dur: 3 },
    { label: 'Lower third', text: 'Name — Title', size: 0.055, position: 'Bottom',
      color: '#ffffff', animation: 'SlideUp', dur: 4 },
    { label: 'Typewriter', text: 'Typing this out…', size: 0.06, position: 'Bottom',
      color: '#ffd9a0', animation: 'Typewriter', dur: 4 },
    { label: 'Fade quote', text: '“A quiet moment.”', size: 0.065, position: 'Center',
      color: '#ffffff', animation: 'Fade', dur: 4 },
    { label: 'Top banner', text: 'NEW VIDEO', size: 0.07, position: 'Top',
      color: '#ffb020', animation: 'Pop', dur: 2.5 },
    { label: 'End card', text: 'Thanks for watching!', size: 0.08, position: 'Center',
      color: '#ffffff', animation: 'Fade', dur: 3.5 },
  ];
  function renderTitlesBrowser() {
    const wrap = $('titles-browser');
    wrap.innerHTML = '';
    TITLE_PRESETS.forEach((preset) => {
      const b = document.createElement('button');
      b.className = 'title-card';
      b.innerHTML = '<span class="title-preview"></span><span class="title-label"></span>';
      const prev = b.querySelector('.title-preview');
      prev.textContent = preset.text;
      prev.style.color = preset.color;
      b.querySelector('.title-label').textContent =
        `${preset.label} · ${preset.animation}`;
      b.onclick = () => {
        const text = {
          id: project.nextId++, text: preset.text,
          start: Math.round(playhead * 10) / 10,
          end: Math.round((playhead + preset.dur) * 10) / 10,
          size: preset.size, color: preset.color,
          position: preset.position, animation: preset.animation,
        };
        project.texts.push(text);
        selectedTextId = text.id;
        setStatus(`Title added: ${preset.label}. Edit it in the Inspector.`);
        renderAll(); syncPreview(true);
      };
      wrap.appendChild(b);
    });
  }

  // --- Timeline index + role lanes ---
  function renderIndexAndLanes() {
    const t = Math.max(total(), 0.001);
    const starts = M.clipStarts(project);
    const index = $('timeline-index');
    index.innerHTML = '';
    const addRow = (kind, label, time, onClick) => {
      const b = document.createElement('button');
      b.className = 'index-row role-' + kind;
      b.innerHTML = '<span class="index-kind"></span><span class="index-label"></span>' +
        `<span class="index-time">${M.fmtTime(time)}</span>`;
      b.querySelector('.index-kind').textContent = kind;
      b.querySelector('.index-label').textContent = label;
      b.onclick = onClick;
      index.appendChild(b);
    };
    project.clips.forEach((clip, i) => {
      const media = M.mediaById(project, clip.mediaId);
      addRow(media && media.kind === 'image' ? 'image' : 'video',
        media ? media.name : 'Missing media', starts[i], () => {
          selectedClipId = clip.id; selectedTextId = null;
          renderAll(); seek(starts[i]);
        });
    });
    project.texts.forEach((text) => addRow('title', text.text, text.start, () => {
      selectedTextId = text.id; renderAll(); seek(text.start);
    }));
    (project.overlays || []).forEach((ov) => {
      const media = M.mediaById(project, ov.mediaId);
      addRow('overlay', media ? media.name : 'Overlay', ov.start,
        () => seek(ov.start));
    });
    (project.captions || []).slice(0, 60).forEach((cap) =>
      addRow('caption', cap.text, cap.start, () => seek(cap.start)));
    if (!index.children.length) {
      index.innerHTML = '<p class="muted small">Nothing on the timeline yet.</p>';
    }
    const lane = (id, items, kind) => {
      const el = $(id);
      if (!el) return;
      el.innerHTML = '';
      items.forEach((item) => {
        const block = document.createElement('div');
        block.className = 'role-block role-' + kind;
        block.style.left = (item.start / t * 100) + '%';
        block.style.width = (Math.max(0.05, item.end - item.start) / t * 100) + '%';
        block.textContent = item.label;
        block.title = item.label;
        block.addEventListener('mousedown', (e) => {
          e.stopPropagation(); seek(item.start);
        });
        el.appendChild(block);
      });
    };
    lane('titles-lane', project.texts.map((x) =>
      ({ start: x.start, end: x.end, label: x.text })), 'title');
    lane('overlay-lane', (project.overlays || []).filter((ov) => (ov.track || 2) === 2).map((ov) => {
      const media = M.mediaById(project, ov.mediaId);
      return { start: ov.start, end: ov.end,
               label: media ? media.name : 'Overlay' };
    }), 'overlay');
  }
  window.__catcapV041Render = function () {
    renderEffectsBrowser();
    renderTitlesBrowser();
    renderIndexAndLanes();
  };

  // --- Skimming: hover previews frame, playhead stays put ---
  let skimRaf = null;
  $('timeline').addEventListener('mousemove', (e) => {
    if (playing || scrubbing || dragState || !total()) return;
    const rect = $('timeline').getBoundingClientRect();
    const frac = M.clamp((e.clientX - rect.left) / rect.width, 0, 1);
    skimTime = frac * total();
    const line = $('skim-line');
    line.classList.remove('hidden');
    line.style.left = (frac * 100) + '%';
    if (!skimRaf) {
      skimRaf = requestAnimationFrame(() => {
        skimRaf = null;
        if (skimTime !== null) syncPreview(true);
      });
    }
  });
  $('timeline').addEventListener('mouseleave', () => {
    if (skimTime === null) return;
    skimTime = null;
    $('skim-line').classList.add('hidden');
    currentClipIndex = -1;
    syncPreview(true);
  });

  // --- Viewer zoom Fit / 100% ---
  // Viewer zoom is owned by the freedom module (transform scale);
  // the old zoom-100 class system is retired to avoid fighting it.

  // --- Audio meters (preview level from clip/music volume) ---
  const meterBars = document.querySelectorAll('#audio-meters .meter-bar');
  setInterval(() => {
    let level = 0;
    if (playing) {
      const loc = M.locate(project, playhead);
      const clipVol = loc ? M.clamp(loc.clip.volume, 0, 1) : 0;
      const musicVol = project.musicMediaId
        ? M.clamp(project.musicVolume, 0, 1) * 0.7 : 0;
      const wobble = 0.72 + 0.28 * Math.sin(performance.now() / 90) *
        Math.sin(performance.now() / 37);
      level = M.clamp(Math.max(clipVol, musicVol) * wobble, 0, 1);
    }
    meterBars.forEach((bar, i) => {
      bar.style.setProperty('--level',
        (level * (i === 0 ? 1 : 0.86) * 100).toFixed(0) + '%');
    });
  }, 90);

  // --- MCP button + panel (universal: any MCP client, not just Claude) ---
  let mcpConfigText = '';
  let mcpClientName = '';
  function showMcpClient(client, tabsEl) {
    mcpConfigText = client.config;
    mcpClientName = client.name;
    $('mcp-config').value = client.config;
    $('mcp-where').textContent = client.where;
    $('mcp-note').textContent = client.note || '';
    $('btn-mcp-copy').textContent = 'Copy ' + client.name + ' config';
    tabsEl.querySelectorAll('.mcp-client-tab').forEach((t) =>
      t.classList.toggle('active', t.dataset.client === client.id));
  }
  async function openMcpModal() {
    $('mcp-modal').classList.remove('hidden');
    $('mcp-test-result').textContent = '';
    try {
      const info = await window.catcap.mcpInfo();
      const clients = info.clients && info.clients.length
        ? info.clients
        : [{ id: 'generic', name: 'Any MCP client', where: '',
             config: info.config, note: '' }];
      const tabsEl = $('mcp-client-tabs');
      tabsEl.innerHTML = '';
      clients.forEach((client) => {
        const tab = document.createElement('button');
        tab.className = 'mcp-client-tab';
        tab.dataset.client = client.id;
        tab.setAttribute('role', 'tab');
        tab.textContent = client.name;
        tab.addEventListener('click', () => showMcpClient(client, tabsEl));
        tabsEl.appendChild(tab);
      });
      showMcpClient(clients[0], tabsEl);
      $('mcp-status').textContent = info.present
        ? `MCP server ready · Catcap ${info.version} · ${info.tools.length} tools`
        : 'MCP server file is missing from this install.';
      $('mcp-status').classList.toggle('ok', info.present);
      const tools = $('mcp-tools');
      tools.innerHTML = '';
      info.tools.forEach((name) => {
        const chip = document.createElement('span');
        chip.className = 'mcp-tool-chip';
        chip.textContent = name;
        tools.appendChild(chip);
      });
    } catch (e) {
      $('mcp-status').textContent = 'Could not read MCP info: ' + e.message;
    }
  }
  $('btn-mcp').addEventListener('click', openMcpModal);
  $('btn-mcp-close').addEventListener('click', () =>
    $('mcp-modal').classList.add('hidden'));
  $('mcp-modal').addEventListener('mousedown', (e) => {
    if (e.target === $('mcp-modal')) $('mcp-modal').classList.add('hidden');
  });
  $('btn-mcp-copy').addEventListener('click', async () => {
    const text = mcpConfigText || $('mcp-config').value;
    if (!text) { toast('Config is still loading — try again in a second.', true); return; }
    let copied = false;
    try { await window.catcap.copyText(text); copied = true; }
    catch (_) { try { await navigator.clipboard.writeText(text); copied = true; } catch (__) {} }
    toast(copied ? 'MCP config copied. Paste it into ' + (mcpClientName || 'your AI app') + ', then restart that app.'
      : 'Copy failed — select the config text and copy manually.', !copied);
    $('mcp-test-result').textContent = copied
      ? (mcpClientName || 'MCP') + ' config copied to clipboard.'
      : 'Copy failed — select the config text above and copy manually.';
  });
  $('btn-mcp-test').addEventListener('click', async () => {
    const btn = $('btn-mcp-test');
    btn.disabled = true; btn.textContent = 'Testing…';
    try {
      const res = await window.catcap.mcpTest();
      $('mcp-test-result').textContent = res.ok
        ? `MCP test passed — server answered with ${res.tools.length} tools: ${res.tools.join(', ')}`
        : 'MCP test failed: ' + (res.error || 'unknown error');
      if (res.ok) toast('MCP server is working.');
    } catch (e) {
      $('mcp-test-result').textContent = 'MCP test failed: ' + e.message;
    }
    btn.disabled = false; btn.textContent = 'Test MCP';
  });

  renderEffectsBrowser();
  renderTitlesBrowser();
  renderIndexAndLanes();
})();

// ---------- v0.5 creator tools ----------
(function initV05() {
  const F = window.CatcapFeatures;
  let foundSilences = null;
  let foundClipId = null;

  function renderV05Props() {
    const c = selectedClip();
    const at = (c && c.audioTools) || {};
    $('at-noise').checked = Boolean(at.noiseReduce);
    $('at-voice').checked = Boolean(at.voiceEnhance);
    $('at-normalize').checked = Boolean(at.normalize);
    $('at-ducking').checked = Boolean(project.musicDucking);
    $('prop-reframe').value = (c && c.reframe) || 'Fit';
    $('lut-name').textContent = c && c.lutPath
      ? 'LUT: ' + c.lutPath.split(/[\\/]/).pop() : 'No LUT applied.';
    renderMarkers(); renderGraphics();
  }
  window.__catcapV05Render = renderV05Props;

  [['at-noise', 'noiseReduce'], ['at-voice', 'voiceEnhance'],
   ['at-normalize', 'normalize']].forEach(([id, key]) => {
    $(id).addEventListener('change', (e) => {
      const c = selectedClip(); if (!c) return;
      c.audioTools = c.audioTools || {};
      c.audioTools[key] = e.target.checked; afterEdit();
    });
  });
  $('at-ducking').addEventListener('change', (e) => {
    project.musicDucking = e.target.checked; scheduleHistory();
    setStatus(project.musicDucking
      ? 'Music will duck under the voice on export.' : 'Music ducking off.');
  });
  $('prop-reframe').addEventListener('change', (e) => {
    const c = selectedClip(); if (!c) return;
    c.reframe = e.target.value; afterEdit();
  });
  document.querySelectorAll('[data-ramp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const i = project.clips.findIndex((c) => c.id === selectedClipId);
      if (i < 0) { setStatus('Select a clip first.', true, true); return; }
      const n = F.applySpeedRamp(project, i, btn.dataset.ramp);
      if (!n) { setStatus('Clip is too short for a speed ramp (needs 0.9s+).', true, true); return; }
      setStatus('Speed ramp applied: ' + btn.textContent + ' (' + n + ' segments). Undo with Ctrl+Z.', false, true);
      renderAll(); syncPreview(true);
    });
  });
  $('btn-lut').addEventListener('click', async () => {
    const c = selectedClip(); if (!c) return;
    try {
      const res = await window.catcap.lutPick();
      if (res.path) { c.lutPath = res.path; afterEdit(); renderV05Props();
        setStatus('LUT applied to clip.', false, true); }
    } catch (e) { setStatus(e.message, true, true); }
  });
  $('btn-lut-clear').addEventListener('click', () => {
    const c = selectedClip(); if (!c) return;
    c.lutPath = ''; afterEdit(); renderV05Props();
  });

  // Tools modal
  $('btn-tools').addEventListener('click', () => {
    foundSilences = null; foundClipId = null;
    const sa = $('btn-silence-apply'); if (sa) sa.disabled = true;
    renderMarkers(); renderGraphics();
    $('tools-modal').classList.remove('hidden');
  });
  $('btn-tools-close').addEventListener('click', () =>
    $('tools-modal').classList.add('hidden'));
  $('tools-modal').addEventListener('mousedown', (e) => {
    if (e.target === $('tools-modal')) $('tools-modal').classList.add('hidden');
  });

  // Silence removal: find (preview list) then apply.
  $('btn-silence-find').addEventListener('click', async () => {
    const c = selectedClip();
    if (!c) { $('silence-result').textContent = 'Select a clip first.'; return; }
    const media = M.mediaById(project, c.mediaId);
    if (!media || !media.hasAudio) {
      $('silence-result').textContent = 'Selected clip has no audio.'; return;
    }
    $('silence-result').textContent = 'Listening for silence…';
    try {
      const res = await window.catcap.silenceDetect(media.path,
        parseFloat($('silence-db').value), parseFloat($('silence-min').value));
      foundSilences = res.silences; foundClipId = c.id;
      const inside = foundSilences.filter((x) =>
        x.end > c.trimStart && x.start < c.trimEnd);
      const keeps = F.keepRanges(foundSilences, c.trimStart, c.trimEnd);
      $('silence-result').textContent = inside.length
        ? `Found ${inside.length} silent part(s): ` +
          inside.map((x) => M.fmtTime(Math.max(x.start, c.trimStart)) + '–' +
            M.fmtTime(Math.min(x.end, c.trimEnd))).join(', ') +
          `. Removing keeps ${keeps.length} part(s).`
        : 'No silence found at these settings. Try a higher threshold (e.g. -30 dB).';
      $('btn-silence-apply').disabled = !inside.length;
    } catch (e) { $('silence-result').textContent = e.message; }
  });
  $('btn-silence-apply').addEventListener('click', () => {
    const i = project.clips.findIndex((c) => c.id === foundClipId);
    if (i < 0 || !foundSilences) return;
    const n = F.applySilenceRemoval(project, i, foundSilences);
    $('btn-silence-apply').disabled = true;
    $('silence-result').textContent = n
      ? `Silence removed — clip is now ${n} part(s). Undo with Ctrl+Z.`
      : 'Nothing to remove.';
    if (n) { renderAll(); syncPreview(true); }
  });

  // Templates
  const tplWrap = $('template-buttons');
  Object.entries(F.TEMPLATES).forEach(([key, tpl]) => {
    const b = document.createElement('button');
    b.className = 'btn btn-subtle'; b.textContent = tpl.name;
    b.addEventListener('click', () => {
      F.applyTemplate(project, key);
      $('sel-aspect').value = project.aspect; applyAspect();
      setStatus('Template applied: ' + tpl.name +
        (tpl.captionHint ? '. Press Auto-captions for the caption track.' : ''),
        false, true);
      renderAll(); syncPreview(true);
    });
    tplWrap.appendChild(b);
  });

  // Graphics
  document.querySelectorAll('[data-graphic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      project.graphics = project.graphics || [];
  project.audioTracks = project.audioTracks || [];
  project.extraVideoTracks = project.extraVideoTracks || 1;
  project.extraAudioTracks = project.extraAudioTracks || 1;
  project.trackState = project.trackState || {};
      const kind = btn.dataset.graphic;
      project.graphics.push({
        id: project.nextId++, kind,
        text: kind === 'subscribe' ? 'SUBSCRIBE'
          : kind === 'lowerThird' ? 'Your name' : '',
        start: Math.round(playhead * 10) / 10,
        end: Math.round((playhead + 4) * 10) / 10,
      });
      setStatus('Graphic added at playhead — preview shows it.', false, true); renderPreviewTexts();
      renderAll();
    });
  });
  function renderGraphics() {
    const list = $('graphic-list'); if (!list) return;
    list.innerHTML = '';
    (project.graphics || []).forEach((g, i) => {
      const row = document.createElement('div'); row.className = 'graphic-row';
      row.innerHTML = `<span></span><span class="muted small">${M.fmtTime(g.start)}–${M.fmtTime(g.end)}</span>` +
        '<button class="cap-del" title="Delete graphic">×</button>';
      row.querySelector('span').textContent =
        g.kind + (g.text ? ': ' + g.text : '');
      row.querySelector('.cap-del').onclick = () => {
        project.graphics.splice(i, 1); renderAll();
      };
      list.appendChild(row);
    });
  }

  // Markers / chapters / beats
  function renderMarkers() {
    const list = $('marker-list'); if (!list) return;
    list.innerHTML = '';
    const markers = [...(project.markers || [])]
      .sort((a, b) => a.time - b.time);
    if (!markers.length) {
      list.innerHTML = '<p class="muted small">No markers yet.</p>'; return;
    }
    markers.forEach((m) => {
      const row = document.createElement('div'); row.className = 'marker-row';
      row.innerHTML = `<span>${M.fmtTime(m.time)}</span>` +
        '<input type="text"><button class="cap-del" title="Delete marker">×</button>';
      const input = row.querySelector('input');
      input.value = m.label || '';
      input.disabled = m.kind === 'beat';
      input.addEventListener('input', () => { m.label = input.value; scheduleHistory(); });
      row.querySelector('.cap-del').onclick = () => {
        project.markers = project.markers.filter((x) => x.id !== m.id);
        renderAll();
      };
      list.appendChild(row);
    });
  }
  $('btn-marker-add').addEventListener('click', () => {
    project.markers = project.markers || [];
    project.markers.push({ id: project.nextId++, kind: 'chapter',
      time: Math.round(playhead * 10) / 10,
      label: 'Chapter ' + (project.markers.filter((m) => m.kind !== 'beat').length + 1) });
    renderAll();
  });
  $('btn-chapters-copy').addEventListener('click', async () => {
    const text = F.chaptersText(project.markers || []);
    let copied = false;
    try { await window.catcap.copyText(text); copied = true; } catch (_) {}
    setStatus((copied ? 'YouTube chapters copied:\n' : 'Copy failed — chapters:\n') + text, !copied, true);
  });
  $('btn-beats').addEventListener('click', async () => {
    const music = project.musicMediaId != null
      ? M.mediaById(project, project.musicMediaId) : null;
    const c = selectedClip();
    const media = music || (c && M.mediaById(project, c.mediaId));
    if (!media) { setStatus('Add music or select a clip first.', true, true); return; }
    setStatus('Detecting beats…');
    try {
      const res = await window.catcap.beatsDetect(media.path);
      project.markers = (project.markers || []).filter((m) => m.kind !== 'beat');
      (res.beats || []).forEach((t) => project.markers.push(
        { id: project.nextId++, kind: 'beat', time: t, label: 'Beat' }));
      setStatus(`Found ${res.beats.length} beat marker(s) in Tools → Markers. Cut clips on beats for rhythm.`, false, true);
      renderAll();
    } catch (e) { setStatus(e.message, true, true); }
  });

  // Snapshot + GIF
  $('btn-snapshot').addEventListener('click', async () => {
    try {
      const loc = M.locate(project, previewTime());
      const media = loc && M.mediaById(project, loc.clip.mediaId);
      if (!media || media.kind === 'audio') { setStatus('Seek to a video or image frame first.', true, true); return; }
      const canvas = document.createElement('canvas');
      const [cw, ch] = M.aspectSize(project.aspect, 1280);
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cw, ch);
      const srcEl = media.kind === 'image' ? image : video;
      const sw = srcEl.videoWidth || srcEl.naturalWidth, sh = srcEl.videoHeight || srcEl.naturalHeight;
      if (!sw || !sh) { setStatus('Frame not ready yet — seek again.', true, true); return; }
      const scale = Math.min(cw / sw, ch / sh);
      ctx.drawImage(srcEl, (cw - sw * scale) / 2, (ch - sh * scale) / 2, sw * scale, sh * scale);
      const res = await window.catcap.snapshotSave(canvas.toDataURL('image/png'));
      if (res.saved) setStatus('Snapshot saved: ' + res.path, false, true);
    } catch (e) { setStatus(e.message, true, true); }
  });
  $('btn-export-gif').addEventListener('click', async () => {
    if (!project.clips.length) { setStatus('Add a clip first.', true, true); return; }
    $('tools-modal').classList.add('hidden');
    pause();
    $('export-progress-bar').style.width = '0%'; $('export-pct').textContent = '0%';
    $('export-bar').classList.remove('hidden');
    try {
      const res = await window.catcap.exportStart(serializableProject(), 'gif');
      setStatus(res.exported ? 'GIF exported: ' + res.path : 'GIF export cancelled.',
        false, true);
    } catch (e) { setStatus(e.message, true, true); }
    $('export-bar').classList.add('hidden');
  });

  // Overlay keyframes-lite: add kf controls to each overlay row via title
  // button injected after render (kept simple: one-click animate preset).
  const origRenderOverlays = renderOverlays;
  renderOverlays = function () {
    origRenderOverlays();
    document.querySelectorAll('#overlay-list .overlay-row').forEach((row, i) => {
      const ov = (project.overlays || [])[i]; if (!ov) return;
      const b = document.createElement('button');
      b.className = 'btn btn-subtle';
      b.textContent = ov.kf ? 'Keyframe: on' : 'Animate (keyframes)';
      b.title = 'Scale + fade keyframes from start to end of the overlay';
      b.onclick = () => {
        ov.kf = ov.kf ? null : {
          scaleFrom: (ov.scale || 0.32) * 0.6, scaleTo: ov.scale || 0.32,
          opacityFrom: 0, opacityTo: 1,
        };
        renderAll();
      };
      row.appendChild(b);
    });
  };
})();

// ---------- v0.5 wedge: why people choose Catcap ----------
(function initWedge() {
  const F = window.CatcapFeatures;
  let foundFillers = null;

  $('btn-polish').addEventListener('click', () => {
    if (!project.clips.length) {
      $('polish-result').textContent = 'Add a clip first.'; return;
    }
    const done = F.polishProject(project);
    $('polish-result').textContent = 'Polished: ' + done.join('; ') +
      '. Undo with Ctrl+Z.';
    renderAll(); syncPreview(true);
  });

  const capWrap = $('caption-preset-buttons');
  Object.keys(F.CAPTION_PRESETS).forEach((name) => {
    const b = document.createElement('button');
    b.className = 'btn btn-subtle';
    b.textContent = name.replace(/([A-Z])/g, ' $1').trim();
    b.addEventListener('click', () => {
      project.captionStyle = Object.assign({}, project.captionStyle,
        F.CAPTION_PRESETS[name]);
      setStatus('Caption style: ' + b.textContent +
        ((project.captions || []).length ? '' : ' — run Auto-captions to see it.'),
        false, true);
      renderAll(); syncPreview(true);
    });
    capWrap.appendChild(b);
  });

  $('btn-filler-find').addEventListener('click', () => {
    if (!(project.captions || []).length) {
      $('filler-result').textContent =
        'Run Auto-captions first — fillers are found in the transcript.';
      return;
    }
    foundFillers = F.findFillers(project.captions);
    $('filler-result').textContent = foundFillers.length
      ? `Found ${foundFillers.length}: ` +
        foundFillers.slice(0, 12).map((f) =>
          `"${f.word}" ${M.fmtTime(f.start)}`).join(', ') +
        (foundFillers.length > 12 ? '…' : '') +
        '. Timing is estimated from the transcript — check the cuts.'
      : 'No filler words found. Clean take!';
    $('btn-filler-apply').disabled = !foundFillers.length;
  });
  $('btn-filler-apply').addEventListener('click', () => {
    if (!foundFillers || !foundFillers.length) return;
    const cut = F.cutTimelineRanges(project, foundFillers, M);
    $('btn-filler-apply').disabled = true;
    $('filler-result').textContent = cut
      ? 'Fillers cut. Undo with Ctrl+Z if a cut feels tight.'
      : 'Nothing cut.';
    if (cut) { renderAll(); syncPreview(true); }
  });
  $('btn-punchins').addEventListener('click', () => {
    if (!(project.captions || []).length) {
      $('filler-result').textContent =
        'Run Auto-captions first — punch-ins land on speech boundaries.';
      return;
    }
    const n = F.applyPunchIns(project, M);
    $('filler-result').textContent =
      `Punch-in zooms added (${n} cut(s), alternating segments). Undo with Ctrl+Z.`;
    renderAll(); syncPreview(true);
  });

  const presetWrap = $('export-preset-buttons');
  Object.entries(F.EXPORT_PRESETS).forEach(([key, preset]) => {
    const b = document.createElement('button');
    b.className = 'btn btn-subtle'; b.textContent = preset.name;
    b.addEventListener('click', () => {
      project.aspect = preset.aspect;
      project.exportLongSide = preset.longSide;
      $('sel-aspect').value = preset.aspect;
      $('sel-quality').value = String(Math.min(2160, preset.longSide));
      applyAspect(); renderAll();
      setStatus('Export preset set: ' + preset.name + '. Press Export.',
        false, true);
    });
    presetWrap.appendChild(b);
  });

  async function runBatch(kind) {
    if (!project.clips.length) { setStatus('Add a clip first.', true, true); return; }
    $('tools-modal').classList.add('hidden');
    pause();
    $('export-progress-bar').style.width = '0%'; $('export-pct').textContent = '0%';
    $('export-bar').classList.remove('hidden');
    try {
      const res = kind === 'shorts'
        ? await window.catcap.exportShorts(serializableProject())
        : await window.catcap.exportBatch(serializableProject());
      setStatus(res.exported
        ? `Exported ${res.outputs.length} file(s):\n` + res.outputs.join('\n')
        : 'Export cancelled.', false, true);
    } catch (e) { setStatus(e.message, true, true); }
    $('export-bar').classList.add('hidden');
  }
  $('btn-export-batch').addEventListener('click', () => runBatch('batch'));
  $('btn-export-shorts').addEventListener('click', () => runBatch('shorts'));

  $('btn-thumbnail').addEventListener('click', async () => {
    try {
      if (!video.videoWidth) {
        setStatus('Seek to a good frame first.', true, true); return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 1280; canvas.height = 720;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1280, 720);
      const tScale = Math.min(1280 / video.videoWidth, 720 / video.videoHeight);
      ctx.drawImage(video, (1280 - video.videoWidth * tScale) / 2,
        (720 - video.videoHeight * tScale) / 2,
        video.videoWidth * tScale, video.videoHeight * tScale);
      const text = ($('thumb-text').value || 'WATCH THIS').toUpperCase();
      ctx.font = '900 110px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 16; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(text, 640, 640, 1200);
      ctx.fillStyle = '#ffb020';
      ctx.fillText(text, 640, 640, 1200);
      const res = await window.catcap.snapshotSave(canvas.toDataURL('image/png'));
      if (res.saved) setStatus('Thumbnail saved: ' + res.path, false, true);
    } catch (e) { setStatus(e.message, true, true); }
  });

  // First-run welcome (once; sample project = Shorts template scaffold).
  function showWelcome() { $('welcome-modal').classList.remove('hidden'); }
  window.__catcapShowWelcome = showWelcome;
  function closeWelcome() {
    $('welcome-modal').classList.add('hidden');
    try { localStorage.setItem('catcap-welcomed', '1'); } catch (_) {}
  }
  $('btn-welcome-start').addEventListener('click', closeWelcome);
  $('btn-welcome-sample').addEventListener('click', () => {
    F.applyTemplate(project, 'ShortsHook');
    project.name = 'Sample Short';
    $('sel-aspect').value = project.aspect; applyAspect();
    closeWelcome(); renderAll(); syncPreview(true);
    setStatus('Sample project loaded. Import your video, run Auto-captions, press Polish, export.', false, true);
  });
  try {
    if (!localStorage.getItem('catcap-welcomed')) {
      const waitApp = () => {
        if (!$('app').classList.contains('hidden')) showWelcome();
        else setTimeout(waitApp, 500);
      };
      setTimeout(waitApp, 600);
    }
  } catch (_) {}
})();

// ---------- multi-track freedom (v0.6): V2/V3 overlay layers, A2/A3 audio ----------
(function () {
  function ensure() {
    project.audioTracks = project.audioTracks || [];
    project.extraVideoTracks = project.extraVideoTracks || 1;
    project.extraAudioTracks = project.extraAudioTracks || 1;
    project.trackState = project.trackState || {};
    (project.overlays || []).forEach((o) => { if (!o.track) o.track = 2; });
  }
  function state(key) {
    ensure();
    project.trackState[key] = project.trackState[key] || {};
    return project.trackState[key];
  }
  function dragBlock(block, item, laneKind) {
    block.classList.add('draggable');
    block.addEventListener('mousedown', (e) => {
      e.stopPropagation(); e.preventDefault();
      const tl = $('timeline').getBoundingClientRect();
      const t = Math.max(total(), 0.001);
      const startX = e.clientX, origStart = item.start, dur = item.end - item.start;
      const move = (ev) => {
        const dt = (ev.clientX - startX) / tl.width * t;
        item.start = Math.max(0, Math.round((origStart + dt) * 20) / 20);
        item.end = item.start + dur;
        block.style.left = (item.start / t * 100) + '%';
        // Drag between tracks of the same kind.
        const laneEl = document.elementFromPoint(ev.clientX, ev.clientY);
        const lane = laneEl && laneEl.closest ? laneEl.closest('[data-track]') : null;
        if (lane && lane.dataset.kind === laneKind) {
          item.track = parseInt(lane.dataset.track, 10);
        }
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        renderAll(); syncPreview(true);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }
  function makeLane(kind, num) {
    const key = (kind === 'video' ? 'V' : 'A') + num;
    const st = state(key);
    const lane = document.createElement('div');
    lane.className = 'extra-lane';
    lane.dataset.track = num; lane.dataset.kind = kind; lane.dataset.key = key;
    lane.title = `Drop ${kind === 'video' ? 'video/image' : 'audio'} here (${key})`;
    const t = Math.max(total(), 0.001);
    const items = kind === 'video'
      ? (project.overlays || []).filter((o) => (o.track || 2) === num)
      : (project.audioTracks || []).filter((a) => (a.track || 2) === num);
    items.forEach((item) => {
      const media = M.mediaById(project, item.mediaId);
      const block = document.createElement('div');
      block.className = 'role-block draggable role-' + (kind === 'video' ? 'overlay' : 'audio');
      block.style.left = (item.start / t * 100) + '%';
      block.style.width = (Math.max(0.05, item.end - item.start) / t * 100) + '%';
      block.style.opacity = (st.hidden || st.muted) ? '0.35' : '1';
      block.textContent = media ? media.name : key;
      block.title = (media ? media.name : '') + ' — drag to move, right-click to delete';
      block.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (st.locked) return;
        const arr = kind === 'video' ? project.overlays : project.audioTracks;
        const i = arr.indexOf(item); if (i >= 0) arr.splice(i, 1);
        renderAll(); syncPreview(true);
        toast('Track item deleted — Ctrl+Z to undo.');
      });
      if (!st.locked) dragBlock(block, item, kind);
      lane.appendChild(block);
    });
    lane.addEventListener('dragover', (e) => {
      if ([...e.dataTransfer.types].includes('application/x-catcap-media')) {
        e.preventDefault(); e.stopPropagation(); lane.classList.add('drop-target');
      }
    });
    lane.addEventListener('dragleave', () => lane.classList.remove('drop-target'));
    lane.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation(); lane.classList.remove('drop-target');
      if (st.locked) { setStatus(key + ' is locked.', true, true); return; }
      const id = parseInt(e.dataTransfer.getData('application/x-catcap-media'), 10);
      const media = M.mediaById(project, id);
      if (!media) return;
      const rect = $('timeline').getBoundingClientRect();
      const at = Math.max(0, (e.clientX - rect.left) / rect.width * Math.max(total(), 0.001));
      const dur = Math.min(media.duration || 3, 10);
      if (kind === 'video') {
        if (media.kind === 'audio') { setStatus('Audio goes on an A track.', true, true); return; }
        project.overlays.push({ id: project.nextId++, mediaId: media.id, track: num,
          start: at, end: at + dur, trimStart: 0, position: 'BottomRight',
          scale: 0.32, chromaKey: false, chromaColor: '#00ff00' });
      } else {
        if (media.kind === 'image') { setStatus('Images go on a V track.', true, true); return; }
        project.audioTracks.push({ id: project.nextId++, mediaId: media.id, track: num,
          start: at, end: at + dur, trimStart: 0, volume: 0.8 });
      }
      renderAll(); syncPreview(true);
      setStatus(`Added to ${key} at ${M.fmtTime(at)}. Drag to move it.`, false, true);
    });
    const head = document.createElement('div');
    head.className = 'track-head extra-head';
    const label = document.createElement('span'); label.textContent = key;
    head.appendChild(label);
    const toggle = (prop, txt, title) => {
      const b = document.createElement('button');
      b.textContent = txt; b.title = title;
      if (st[prop]) b.classList.add('off');
      b.onclick = () => { st[prop] = !st[prop]; renderAll(); syncPreview(true); };
      head.appendChild(b);
    };
    if (kind === 'video') toggle('hidden', 'H', 'Hide/show ' + key);
    else toggle('muted', 'M', 'Mute/unmute ' + key);
    toggle('locked', 'L', 'Lock/unlock ' + key);
    return { lane, head };
  }
  window.__catcapTracksRender = function () {
    ensure();
    const lanes = $('extra-lanes'), heads = $('extra-heads');
    if (!lanes || !heads) return;
    lanes.innerHTML = ''; heads.innerHTML = '';
    for (let n = 3; n <= 1 + project.extraVideoTracks; n++) {
      const { lane, head } = makeLane('video', n);
      lanes.appendChild(lane); heads.appendChild(head);
    }
    for (let n = 2; n <= 1 + project.extraAudioTracks; n++) {
      const { lane, head } = makeLane('audio', n);
      lanes.appendChild(lane); heads.appendChild(head);
    }
    // Existing V2 overlay lane blocks become draggable too.
    document.querySelectorAll('#overlay-lane .role-block').forEach((block, i) => {
      const ov = (project.overlays || []).filter((o) => (o.track || 2) === 2)[i];
      if (ov && !state('V2').locked) dragBlock(block, ov, 'video');
    });
  };
  $('btn-add-vtrack').addEventListener('click', () => {
    ensure();
    if (project.extraVideoTracks >= 4) { setStatus('Maximum 5 video tracks (V1–V5).', true, true); return; }
    project.extraVideoTracks = Math.min(4, project.extraVideoTracks + 1);
    renderAll();
    setStatus('Video track V' + (1 + project.extraVideoTracks) +
      ' added. Drag video/image media onto it.', false, true);
  });
  $('btn-add-atrack').addEventListener('click', () => {
    ensure();
    if (project.extraAudioTracks >= 4) { setStatus('Maximum 5 audio tracks (A1–A5).', true, true); return; }
    project.extraAudioTracks = Math.min(4, project.extraAudioTracks + 1);
    renderAll();
    setStatus('Audio track A' + (1 + project.extraAudioTracks) +
      ' added. Drag audio media onto it.', false, true);
  });
  // Demo hook for screenshots: V2 overlay + A2 audio visible.
  window.__catcapDemoTracks = function () {
    if (window.__catcapDemo) window.__catcapDemo();
    ensure();
    project.extraVideoTracks = 2; project.extraAudioTracks = 1;
    const vid = project.media.find((m) => m.kind !== 'audio');
    const aud = project.media.find((m) => m.kind === 'audio') || vid;
    if (vid) {
      project.overlays = [
        { id: project.nextId++, mediaId: vid.id, track: 2, start: 0.5, end: 3,
          trimStart: 0, position: 'BottomRight', scale: 0.32 },
        { id: project.nextId++, mediaId: vid.id, track: 3, start: 2, end: 4.5,
          trimStart: 0, position: 'TopLeft', scale: 0.25 }];
    }
    if (aud) {
      project.audioTracks = [{ id: project.nextId++, mediaId: aud.id, track: 2,
        start: 1, end: 4, trimStart: 0, volume: 0.8 }];
    }
    localStorage.setItem('catcap-welcomed', '1');
    const w = $('welcome-modal'); if (w) w.classList.add('hidden');
    renderAll(); syncPreview(true);
    const img = $('preview-image');
    if (img && img.src) { img.classList.remove('hidden'); video.classList.add('hidden'); }
  };
})();

window.addEventListener('beforeunload', () => { try { flushHistory(); } catch (_) {} });

// ---------- preview + media + resize freedom (v0.6.1) ----------
(function freedom() {
  const stage = $('stage'), wrap = document.querySelector('.stage-wrap');
  let zoom = 1, panX = 0, panY = 0;
  function applyZoom() {
    stage.style.transform =
      `translate(${panX}px, ${panY}px) scale(${zoom})`;
    document.querySelectorAll('[data-zoom]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.zoom) === zoom));
    $('btn-zoom-fit').classList.toggle('active', zoom === 1 && !panX && !panY);
  }
  function setZoom(z) {
    zoom = M.clamp(z, 0.25, 4);
    if (zoom <= 1) { panX = 0; panY = 0; }
    applyZoom(); renderPreviewTexts();
  }
  $('btn-zoom-fit').onclick = () => setZoom(1);
  document.querySelectorAll('[data-zoom]').forEach((b) => {
    b.onclick = () => setZoom(Number(b.dataset.zoom));
  });
  wrap.addEventListener('wheel', (e) => {
    if (e.target.closest('.preview-text')) return;
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.12 : 0.89));
  }, { passive: false });
  wrap.addEventListener('pointerdown', (e) => {
    if (zoom <= 1 || e.target.closest('.preview-text,#preview-overlay,#preview-overlay-img,#overlay-handle')) return;
    const sx = e.clientX, sy = e.clientY, ox = panX, oy = panY;
    const move = (ev) => { const r = wrap.getBoundingClientRect(); panX = M.clamp(ox + ev.clientX - sx, -r.width * 0.8, r.width * 0.8); panY = M.clamp(oy + ev.clientY - sy, -r.height * 0.8, r.height * 0.8); applyZoom(); };
    const up = () => { document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  $('btn-fullscreen').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
  };
  $('btn-guides').onclick = () => {
    const g = $('safe-guides');
    g.classList.toggle('hidden');
    $('btn-guides').classList.toggle('active', !g.classList.contains('hidden'));
  };
  // Click preview selects current clip.
  [video, image].forEach((el) => el.addEventListener('click', () => {
    const loc = M.locate(project, previewTime());
    if (loc) { selectedClipId = loc.clip.id; selectedTextId = null;
      selectedOverlayId = null; renderAll(); }
  }));
  // Drag overlay in preview + corner resize handle.
  function activeOverlay() {
    const t = previewTime();
    return (project.overlays || []).filter((o) => t >= o.start && t < o.end)
      .sort((a, b) => (b.track || 2) - (a.track || 2))[0] || null;
  }
  stage.addEventListener('pointerdown', (e) => {
    const isHandle = e.target.id === 'overlay-handle';
    const isOv = ['preview-overlay', 'preview-overlay-img'].includes(e.target.id);
    if (!isHandle && !isOv) return;
    const ov = activeOverlay();
    if (!ov) return;
    e.preventDefault(); e.stopPropagation();
    selectedOverlayId = ov.id; selectedTextId = null;
    const rect = stage.getBoundingClientRect();
    const xy = M.overlayXY(ov);
    const startX = e.clientX, startScale = xy.scale;
    const move = (ev) => {
      if (isHandle) {
        ov.scale = M.clamp(startScale + (ev.clientX - startX) / rect.width, 0.08, 1);
      } else {
        ov.x = M.clamp((ev.clientX - rect.left) / rect.width, 0.02, 0.98);
        ov.y = M.clamp((ev.clientY - rect.top) / rect.height, 0.02, 0.98);
        ov.position = 'Custom';
      }
      renderPreviewOverlay();
    };
    const up = () => { document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      scheduleHistory(); renderAll(); syncPreview(true); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    renderPreviewOverlay();
  });
  // Drop media from bin onto preview = overlay at drop point.
  stage.addEventListener('dragover', (e) => {
    if ([...e.dataTransfer.types].includes('application/x-catcap-media')) {
      e.preventDefault(); e.stopPropagation();
    }
  });
  stage.addEventListener('drop', (e) => {
    const id = parseInt(e.dataTransfer.getData('application/x-catcap-media'), 10);
    const media = M.mediaById(project, id);
    if (!media) return;
    e.preventDefault(); e.stopPropagation();
    if (media.kind === 'audio') { setStatus('Audio cannot be an overlay.', true, true); return; }
    const rect = stage.getBoundingClientRect();
    project.overlays = project.overlays || [];
    const ov = { id: project.nextId++, mediaId: media.id, track: 2,
      start: playhead, end: playhead + Math.min(media.duration || 3, 5),
      trimStart: 0, position: 'Custom',
      x: M.clamp((e.clientX - rect.left) / rect.width, 0.02, 0.98),
      y: M.clamp((e.clientY - rect.top) / rect.height, 0.02, 0.98),
      scale: 0.4, chromaKey: false, chromaColor: '#00ff00' };
    project.overlays.push(ov);
    selectedOverlayId = ov.id;
    renderAll(); syncPreview(true);
    setStatus('Overlay added. Drag it in the preview to position.', false, true);
  });
  // Arrow-key nudge selected text/overlay (1px, Shift 10px).
  window.__catcapNudge = (e) => {
    const rect = stage.getBoundingClientRect();
    const step = e.shiftKey ? 10 : 1;
    const dx = (e.code === 'ArrowRight' ? step : e.code === 'ArrowLeft' ? -step : 0) / rect.width;
    const dy = (e.code === 'ArrowDown' ? step : e.code === 'ArrowUp' ? -step : 0) / rect.height;
    const text = project.texts.find((t) => t.id === selectedTextId);
    const ov = (project.overlays || []).find((o) => o.id === selectedOverlayId);
    if (text) {
      M.normalizeText(text);
      text.x = M.clamp(text.x + dx, 0.05, 0.95);
      text.y = M.clamp(text.y + dy, 0.05, 0.95);
      text.position = 'Custom';
    } else if (ov) {
      const xy = M.overlayXY(ov);
      ov.x = M.clamp(xy.x + dx, 0.02, 0.98);
      ov.y = M.clamp(xy.y + dy, 0.02, 0.98);
      ov.position = 'Custom';
    } else return false;
    scheduleHistory(); renderPreviewTexts();
    return true;
  };

  // --- Media bin freedom ---
  $('media-search').addEventListener('input', renderMediaBin);
  $('media-sort').addEventListener('change', renderMediaBin);
  $('btn-media-view').onclick = () => {
    const bin = $('media-bin');
    bin.classList.toggle('grid');
    $('btn-media-view').textContent = bin.classList.contains('grid') ? 'List' : 'Grid';
    saveLayout();
  };
  $('btn-import-folder').onclick = async () => {
    try { addImported(await window.catcap.importFolder()); }
    catch (err) { setStatus(err.message, true, true); }
  };
  $('btn-media-addall').onclick = () => {
    const list = project.media.filter((m) => mediaSel.has(m.id));
    if (!list.length) { setStatus('Select media first (Ctrl/Shift click).', true, true); return; }
    list.forEach((m) => {
      if (m.kind === 'audio') project.musicMediaId = m.id;
      else addClipForMedia(m);
    });
    renderAll(); syncPreview(true); syncMusic(true);
    setStatus(list.length + ' media added to timeline.', false, true);
  };
  $('btn-media-delete').onclick = () => {
    if (!mediaSel.size) { setStatus('Select media first.', true, true); return; }
    if (!confirm(`Remove ${mediaSel.size} media from the bin? Clips using it will be removed too.`)) return;
    const ids = mediaSel;
    project.media = project.media.filter((m) => !ids.has(m.id));
    project.clips = project.clips.filter((c) => !ids.has(c.mediaId));
    project.overlays = (project.overlays || []).filter((o) => !ids.has(o.mediaId));
    project.audioTracks = (project.audioTracks || []).filter((a) => !ids.has(a.mediaId));
    if (ids.has(project.musicMediaId)) project.musicMediaId = null;
    mediaSel.clear();
    renderAll(); syncPreview(true);
  };

  // --- Resize freedom: splitters, card size, track height, persisted ---
  const layout = { mediaW: 264, inspectorW: 304, timelineH: 0,
    thumbW: 72, trackH: 58 };
  let layoutLoaded = false;
  function applyLayout() {
    document.querySelector('.media-panel').style.width = layout.mediaW + 'px';
    document.querySelector('.media-panel').style.flex = 'none';
    document.querySelector('.inspector-panel').style.width = layout.inspectorW + 'px';
    document.querySelector('.inspector-panel').style.flex = 'none';
    if (layout.timelineH) {
      document.querySelector('.timeline-wrap').style.height = layout.timelineH + 'px';
      document.querySelector('.timeline-wrap').style.maxHeight = 'none';
    }
    document.documentElement.style.setProperty('--thumb-w', layout.thumbW + 'px');
    document.documentElement.style.setProperty('--track-h', layout.trackH + 'px');
    $('media-thumb-size').value = layout.thumbW;
    $('track-height').value = layout.trackH;
  }
  let saveTimer = null;
  function saveLayout() {
    if (!layoutLoaded) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      window.catcap.setSettings({ layout: Object.assign({}, layout,
        { mediaGrid: $('media-bin').classList.contains('grid') }) }).catch(() => {});
    }, 300);
  }
  window.__catcapSaveLayout = saveLayout;
  function splitter(beforeEl, onDrag, horizontal) {
    const sp = document.createElement('div');
    sp.className = 'splitter' + (horizontal ? ' splitter-h' : '');
    sp.title = 'Drag to resize';
    beforeEl.parentNode.insertBefore(sp, beforeEl.nextSibling);
    sp.addEventListener('pointerdown', (e) => {
      e.preventDefault(); sp.classList.add('active');
      const sx = e.clientX, sy = e.clientY;
      const move = (ev) => onDrag(ev.clientX - sx, ev.clientY - sy);
      const up = () => { sp.classList.remove('active');
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up); saveLayout(); };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
    return sp;
  }
  const mediaPanel = document.querySelector('.media-panel');
  const inspector = document.querySelector('.inspector-panel');
  const previewPanel = document.querySelector('.preview-panel');
  let startMediaW = 0, startInspW = 0, startTlH = 0;
  splitter(mediaPanel, (dx) => {
    if (!startMediaW) startMediaW = layout.mediaW;
    layout.mediaW = M.clamp(startMediaW + dx, 180, 480); applyLayout();
  }).addEventListener('pointerdown', () => { startMediaW = layout.mediaW; });
  splitter(previewPanel, (dx) => {
    if (!startInspW) startInspW = layout.inspectorW;
    layout.inspectorW = M.clamp(startInspW - dx, 220, 520); applyLayout();
  }).addEventListener('pointerdown', () => { startInspW = layout.inspectorW; });
  const tlWrap = document.querySelector('.timeline-wrap');
  const tlSplitter = document.createElement('div');
  tlSplitter.className = 'splitter splitter-h';
  tlSplitter.title = 'Drag to resize timeline';
  tlWrap.parentNode.insertBefore(tlSplitter, tlWrap);
  tlSplitter.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const sy = e.clientY;
    startTlH = tlWrap.offsetHeight;
    const move = (ev) => {
      layout.timelineH = M.clamp(startTlH - (ev.clientY - sy), 120, 520);
      applyLayout();
    };
    const up = () => { document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up); saveLayout(); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  $('media-thumb-size').addEventListener('input', (e) => {
    layout.thumbW = Number(e.target.value); applyLayout(); saveLayout();
  });
  $('track-height').addEventListener('input', (e) => {
    layout.trackH = Number(e.target.value); applyLayout(); saveLayout();
  });
  $('btn-reset-layout').onclick = async () => {
    Object.assign(layout, { mediaW: 264, inspectorW: 304, timelineH: 0,
      thumbW: 72, trackH: 58 });
    document.querySelector('.timeline-wrap').style.height = '';
    document.querySelector('.timeline-wrap').style.maxHeight = '';
    $('media-bin').classList.remove('grid');
    $('btn-media-view').textContent = 'Grid';
    applyLayout(); saveLayout();
    $('help-modal').classList.add('hidden');
    setStatus('Layout reset.', false, true);
  };
  (async () => {
    try {
      const settings = await window.catcap.getSettings();
      if (settings && settings.layout) {
        const L = settings.layout;
        layout.mediaW = M.clamp(L.mediaW, 180, 480) || 264;
        layout.inspectorW = M.clamp(L.inspectorW, 220, 520) || 304;
        layout.timelineH = L.timelineH ? M.clamp(L.timelineH, 120, 420) : 0;
        layout.thumbW = M.clamp(L.thumbW, 48, 160) || 72;
        layout.trackH = M.clamp(L.trackH, 36, 100) || 58;
        if (settings.layout.mediaGrid) {
          $('media-bin').classList.add('grid');
          $('btn-media-view').textContent = 'List';
        }
      }
    } catch (_) {}
    layoutLoaded = true;
    applyLayout();
  })();
})();
