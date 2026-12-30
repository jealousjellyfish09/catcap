// Catcap renderer: editor UI + real <video> preview playback.
'use strict';
const M = window.CatcapModel;
const $ = (id) => document.getElementById(id);

let project = M.newProject();
let selectedClipId = null;
let selectedTextId = null;
let playhead = 0;          // timeline seconds
let playing = false;
let playClockStart = 0;    // performance.now() when play pressed
let playheadAtStart = 0;
let currentClipIndex = -1;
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
  const thumbs = {};
  project.media.forEach((m) => { if (m.thumbnail) thumbs[m.id] = m.thumbnail; });
  restoring = true;
  project = Object.assign(M.newProject(), JSON.parse(snap));
  project.media.forEach((m) => { if (thumbs[m.id]) m.thumbnail = thumbs[m.id]; });
  project.clips.forEach((c) => {
    c.effects = Object.assign(M.defaultEffects(), c.effects || {});
    if (!c.transitionToNext) c.transitionToNext = 'None';
    if (!c.transitionDuration) c.transitionDuration = 0.5;
  });
  if (!project.clips.some((c) => c.id === selectedClipId)) {
    selectedClipId = project.clips.length ? project.clips[0].id : null;
  }
  if (!project.texts.some((t) => t.id === selectedTextId)) selectedTextId = null;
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
          savedSnapshot = null;
          updateHistoryButtons(); updateDirtyUI();
          setStatus('Recovered your autosaved project.', false, true);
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
async function addImported(result) {
  (result.errors || []).forEach((e) => setStatus(e, true));
  for (const item of result.items || []) {
    item.id = project.nextId++;
    project.media.push(item);
    if (item.kind !== 'audio') addClipForMedia(item);
  }
  if ((result.items || []).length) {
    setStatus(`Imported ${result.items.length} file(s).`, false, true);
    renderAll(); syncPreview(true);
  }
}
function addClipForMedia(media) {
  const clip = M.newClip(project.nextId++, media);
  project.clips.push(clip);
  selectedClipId = clip.id;
}
$('btn-import').addEventListener('click', async () => {
  try { addImported(await window.catcap.importDialog()); }
  catch (e) { setStatus(e.message, true); }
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

function renderMediaBin() {
  const bin = $('media-bin');
  bin.innerHTML = '';
  const count = $('media-count');
  count.textContent = project.media.length;
  count.classList.toggle('hidden', !project.media.length);
  if (!project.media.length) {
    bin.innerHTML = `<div class="drop-zone">${ICONS.upload}
      <p><b>Drop media here</b><br>or use Import to add video,<br>images and music.</p></div>`;
  }
  project.media.forEach((media) => {
    const row = document.createElement('div');
    row.className = 'media-item';
    const thumb = media.thumbnail
      ? `<img src="${media.thumbnail}" alt="">`
      : `<div class="thumb-fallback">${ICONS[media.kind] || ICONS.video}</div>`;
    row.innerHTML = `<div class="media-thumb">${thumb}
        <span class="duration-badge">${M.fmtTime(media.duration)}</span></div>
      <div class="meta"><div class="name"></div>
      <div class="sub">${media.kind}${
        media.width ? ` · ${media.width}×${media.height}` : ''}</div></div>`;
    row.querySelector('.name').textContent = media.name;
    row.title = media.name;
    const b = document.createElement('button');
    b.className = 'media-add';
    if (media.kind === 'audio') {
      const isMusic = project.musicMediaId === media.id;
      b.textContent = isMusic ? 'Music' : 'Set music';
      if (isMusic) b.classList.add('is-music');
      b.title = 'Use as background music';
      b.onclick = () => { project.musicMediaId = media.id; renderAll(); syncMusic(true); };
    } else {
      b.textContent = '+ Add';
      b.title = 'Add to timeline';
      b.onclick = () => { addClipForMedia(media); renderAll(); syncPreview(true); };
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
    row.addEventListener('dblclick', () => {
      if (media.kind === 'audio') {
        project.musicMediaId = media.id; renderAll(); syncMusic(true);
      } else { addClipForMedia(media); renderAll(); syncPreview(true); }
    });
    bin.appendChild(row);
  });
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
  // Snap to clip boundaries within ~8px.
  if (total() > 0) {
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
      d.clip.trimStart = M.clamp(d.origTrimStart + dt, 0, d.clip.trimEnd - 0.1);
    } else {
      d.clip.trimEnd = M.clamp(d.origTrimEnd + dt, d.clip.trimStart + 0.1, maxEnd);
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
    let target = project.clips.length - 1;
    for (let i = 0; i < project.clips.length; i++) {
      const mid = starts[i] + M.clipDuration(project.clips[i]) / 2;
      if (t < mid) { target = i; break; }
    }
    d.targetIndex = target;
    let ind = document.querySelector('.insertion-indicator');
    if (!ind) {
      ind = document.createElement('div');
      ind.className = 'insertion-indicator';
      $('timeline-track').appendChild(ind);
    }
    const indTime = target >= project.clips.length - 1 && t > starts[target]
      ? starts[target] + M.clipDuration(project.clips[target]) -
        M.effectiveTransition(project, target)
      : starts[target];
    ind.style.left = (indTime / Math.max(total(), 0.001) * 100) + '%';
  }
}
function finishClipDrag() {
  const d = dragState;
  dragState = null;
  $('trim-tooltip').classList.add('hidden');
  if (!d.moved) return;
  if (d.mode === 'reorder' && d.targetIndex !== d.origIndex) {
    const [moved] = project.clips.splice(d.origIndex, 1);
    project.clips.splice(d.targetIndex, 0, moved);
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
  return parts.join(' ');
}

function syncPreview(force) {
  const loc = M.locate(project, playhead);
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

  const filter = cssFilterFor(clip);
  $('preview-vignette').classList.toggle('hidden',
    !(clip.effects && clip.effects.vignette) && clip.filter !== 'Vintage');

  if (media.kind === 'image' || media.kind === 'audio') {
    video.pause(); video.classList.add('hidden');
    if (media.kind === 'image' && media.url) {
      if (image.dataset.clipId !== String(clip.id)) {
        image.src = media.url; image.dataset.clipId = String(clip.id);
      }
      image.style.filter = filter;
      const dur = Math.max(0.001, M.clipDuration(clip));
      const zoomScale = clip.effects && clip.effects.zoom
        ? 1 + 0.25 * M.clamp(loc.local / dur, 0, 1) : 1;
      image.style.transform = `scale(${zoomScale.toFixed(3)})`;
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
    video.style.transform = `scale(${zoomScale.toFixed(3)})`;
    if (video.dataset.clipId !== String(clip.id) || !video.src) {
      video.src = media.url || '';
      video.dataset.clipId = String(clip.id);
      video.currentTime = sourceTime;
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

function renderPreviewTexts() {
  const wrap = $('preview-texts');
  wrap.innerHTML = '';
  const stageH = $('stage').clientHeight || 400;
  project.texts.forEach((text) => {
    if (playhead < text.start || playhead > text.end) return;
    const el = document.createElement('div');
    el.className = 'preview-text';
    el.textContent = text.text;
    el.style.fontSize = Math.max(12, stageH * (text.size || 0.06)) + 'px';
    el.style.color = typeof text.color === 'string' ? text.color : '#ffffff';
    if (text.position === 'Top') el.style.top = '6%';
    else if (text.position === 'Center') { el.style.top = '50%'; el.style.transform = 'translate(-50%,-50%)'; }
    else el.style.bottom = '8%';
    wrap.appendChild(el);
  });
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
  else if (e.code === 'ArrowLeft') { e.preventDefault(); seek(playhead - (e.shiftKey ? 5 : 1)); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); seek(playhead + (e.shiftKey ? 5 : 1)); }
  else if (e.code === 'Home') { e.preventDefault(); seek(0); }
  else if (e.code === 'End') { e.preventDefault(); seek(total()); }
  else if (e.code === 'Escape') { $('help-modal').classList.add('hidden'); $('update-modal').classList.add('hidden'); $('pro-modal').classList.add('hidden'); }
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
    (v) => { if (clip()) clip().trimEnd = Math.max(clip().trimStart + 0.1, v); }),
  bindRange('prop-speed', () => clip() ? clip().speed : 1,
    (v) => { if (clip()) clip().speed = v; }, 'prop-speed-val', (v) => v.toFixed(2) + 'x'),
  bindRange('prop-volume', () => clip() ? clip().volume : 1,
    (v) => { if (clip()) clip().volume = v; }, 'prop-volume-val', (v) => Math.round(v * 100) + '%'),
  bindNumber('prop-fade-in', () => clip() ? clip().audioFadeIn : 0,
    (v) => { if (clip()) clip().audioFadeIn = Math.max(0, v); }),
  bindNumber('prop-fade-out', () => clip() ? clip().audioFadeOut : 0,
    (v) => { if (clip()) clip().audioFadeOut = Math.max(0, v); }),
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
['sharpen', 'sepia', 'invert', 'pixelate', 'vignette', 'zoom'].forEach((fx) => {
  $('fx-' + fx).addEventListener('change', (e) => {
    if (clip()) { clip().effects[fx] = e.target.checked; afterEdit(); }
  });
});
function moveClip(dir) {
  const i = project.clips.findIndex((c) => c.id === selectedClipId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= project.clips.length) return;
  [project.clips[i], project.clips[j]] = [project.clips[j], project.clips[i]];
  renderAll(); syncPreview(true);
}
$('btn-clip-left').addEventListener('click', () => moveClip(-1));
$('btn-clip-right').addEventListener('click', () => moveClip(1));
$('btn-clip-dupe').addEventListener('click', () => {
  const i = project.clips.findIndex((c) => c.id === selectedClipId);
  if (i < 0) return;
  const copy = JSON.parse(JSON.stringify(project.clips[i]));
  copy.id = project.nextId++;
  project.clips.splice(i + 1, 0, copy);
  selectedClipId = copy.id;
  renderAll(); syncPreview(true);
});
$('btn-clip-delete').addEventListener('click', () => {
  project.clips = project.clips.filter((c) => c.id !== selectedClipId);
  selectedClipId = project.clips.length ? project.clips[0].id : null;
  currentClipIndex = -1;
  renderAll(); syncPreview(true);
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
    ['sharpen', 'sepia', 'invert', 'pixelate', 'vignette', 'zoom'].forEach((fx) => {
      $('fx-' + fx).checked = Boolean(c.effects[fx]);
    });
  }
  renderTextProps();
}

// ---------- text overlays ----------
$('btn-add-text').addEventListener('click', () => {
  const text = {
    id: project.nextId++, text: 'Your text',
    start: Math.round(playhead * 10) / 10,
    end: Math.round((playhead + 3) * 10) / 10,
    size: 0.06, color: '#ffffff', position: 'Bottom',
  };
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
  }
  const list = $('text-list');
  list.innerHTML = '';
  project.texts.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'text-chip' + (t.id === selectedTextId ? ' selected' : '');
    b.innerHTML = '<span class="t-badge">T</span><span class="t-label"></span>' +
      `<span class="t-time">${M.fmtTime(t.start)}–${M.fmtTime(t.end)}</span>`;
    b.querySelector('.t-label').textContent = t.text;
    b.onclick = () => { selectedTextId = t.id; renderAll(); seek(t.start); };
    list.appendChild(b);
  });
}
[['text-content', 'text', (v) => v], ['text-start', 'start', parseFloat],
 ['text-end', 'end', parseFloat], ['text-size', 'size', parseFloat],
 ['text-color', 'color', (v) => v], ['text-position', 'position', (v) => v],
].forEach(([id, key, conv]) => {
  $(id).addEventListener('input', (e) => {
    const t = selectedText();
    if (!t) return;
    const v = conv(e.target.value);
    if (typeof v === 'number' && !isFinite(v)) return;
    t[key] = v;
    renderTimeline(); renderPreviewTexts();
  });
});
$('btn-text-delete').addEventListener('click', () => {
  project.texts = project.texts.filter((t) => t.id !== selectedTextId);
  selectedTextId = null;
  renderAll(); syncPreview(true);
});

// ---------- music / format ----------
$('music-volume').addEventListener('input', (e) => {
  project.musicVolume = parseFloat(e.target.value); syncMusic(false);
});
$('music-fade-in').addEventListener('input', (e) => {
  project.musicFadeIn = Math.max(0, parseFloat(e.target.value) || 0);
});
$('music-fade-out').addEventListener('input', (e) => {
  project.musicFadeOut = Math.max(0, parseFloat(e.target.value) || 0);
});
$('btn-music-clear').addEventListener('click', () => {
  project.musicMediaId = null; musicAudio.pause(); renderAll();
});
$('sel-aspect').addEventListener('change', (e) => {
  project.aspect = e.target.value; applyAspect();
});
$('sel-quality').addEventListener('change', (e) => {
  const side = parseInt(e.target.value, 10);
  if (side >= 2160 && !isProUser()) {
    e.target.value = String(project.exportLongSide);
    openProModal('4K (2160p) export is a Catcap Pro feature.');
    return;
  }
  project.exportLongSide = side;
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
    project = Object.assign(M.newProject(), res.project);
    project.clips.forEach((c) => {
      c.effects = Object.assign(M.defaultEffects(), c.effects || {});
      if (!c.transitionToNext) c.transitionToNext = 'None';
      if (!c.transitionDuration) c.transitionDuration = 0.5;
    });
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
  } catch (e) { setStatus(e.message, true, true); }
  $('export-bar').classList.add('hidden');
  $('btn-export').disabled = false;
});
$('btn-export-cancel').addEventListener('click', () => window.catcap.exportCancel());

// Filter preset chips + transition segments mirror the (hidden) selects,
// which remain the single source of truth for the existing logic.
function buildChoiceControls() {
  const chips = $('filter-chips');
  chips.innerHTML = '';
  ['None', 'Vivid', 'Warm', 'Cool', 'Mono', 'Vintage'].forEach((name) => {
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
  [['None', 'None'], ['Fade', 'Fade'], ['SlideLeft', 'Slide ←'],
   ['SlideRight', 'Slide →'], ['Circle', 'Circle']].forEach(([value, label]) => {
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

function renderAll() {
  scheduleHistory();
  renderMediaBin();
  renderTimeline();
  renderProps();
  syncChoiceControls();
  setPlayIcon();
  paintAllSliders();
  updatePlayheadUI();
}
buildChoiceControls();

// Demo state used only for the automated screenshot check.

// ---------- v3: updates, settings, Catcap Pro ----------
let appInfoCache = null;
let pendingUpdate = null;
function isProUser() {
  const key = localStorage.getItem('catcap-license-key') || '';
  return window.CatcapPro && window.CatcapPro.isPro(key);
}
function refreshProUI() {
  $('btn-pro').textContent = isProUser() ? 'Pro ✓' : 'Pro';
  $('pro-status').textContent = isProUser()
    ? 'Pro is active on this PC. Thank you for supporting Catcap!'
    : 'You are on the free plan. Everything you already use stays free.';
}
function openProModal(message) {
  refreshProUI();
  if (message) $('pro-status').textContent = message;
  $('pro-modal').classList.remove('hidden');
}
$('btn-pro').addEventListener('click', () => openProModal());
$('btn-pro-close').addEventListener('click', () =>
  $('pro-modal').classList.add('hidden'));
$('pro-modal').addEventListener('mousedown', (e) => {
  if (e.target === $('pro-modal')) $('pro-modal').classList.add('hidden');
});
$('btn-activate-pro').addEventListener('click', async () => {
  const key = window.CatcapPro.normalizeKey($('input-license').value);
  if (!window.CatcapPro.isValidKeyFormat(key)) {
    $('pro-status').textContent =
      'That key does not look right. It should look like CATCAP-PRO-XXXX-XXXX-XXXX.';
    return;
  }
  localStorage.setItem('catcap-license-key', key);
  try { await window.catcap.setSettings({ licenseKey: key }); } catch (_) {}
  refreshProUI();
  toast('Catcap Pro activated. 4K export unlocked!');
});

function showUpdateModal(result) {
  pendingUpdate = result.release;
  $('update-title').textContent =
    `Catcap ${result.release.version} is available`;
  $('update-subtitle').textContent =
    `You have ${result.currentVersion}. Download the new version from GitHub.`;
  $('update-notes').textContent =
    result.release.notes || 'See the GitHub release page for what changed.';
  $('update-modal').classList.remove('hidden');
}
async function checkForUpdates(manual) {
  try {
    const result = await window.catcap.checkUpdate();
    if (result.status === 'available') showUpdateModal(result);
    else if (manual) {
      toast(result.status === 'unconfigured'
        ? 'Set your GitHub repo below first, then check again.'
        : result.status === 'error'
          ? 'Could not check for updates (offline?).'
          : 'Catcap is up to date.');
      if (result.status === 'unconfigured') {
        // Reuse the update modal as the settings surface.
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
    if (manual) toast('Could not check for updates.', true);
    return { status: 'error' };
  }
}
$('btn-update').addEventListener('click', () => checkForUpdates(true));
$('btn-update-later').addEventListener('click', () =>
  $('update-modal').classList.add('hidden'));
$('btn-update-skip').addEventListener('click', async () => {
  if (pendingUpdate) {
    try { await window.catcap.skipUpdate(pendingUpdate.version); } catch (_) {}
    toast(`Skipped Catcap ${pendingUpdate.version}.`);
  }
  $('update-modal').classList.add('hidden');
});
$('btn-update-download').addEventListener('click', async () => {
  const url = pendingUpdate &&
    (pendingUpdate.downloadUrl || pendingUpdate.pageUrl);
  if (url) await window.catcap.openExternal(url);
  $('update-modal').classList.add('hidden');
});
$('btn-save-repo').addEventListener('click', async () => {
  const repo = $('input-update-repo').value.trim();
  try {
    await window.catcap.setSettings({ updateRepo: repo });
    toast(repo ? `Update repo saved: ${repo}` : 'Update repo cleared.');
    checkForUpdates(true);
  } catch (e) { toast('Could not save repo: ' + e.message, true); }
});
async function initV3() {
  try {
    appInfoCache = await window.catcap.appInfo();
    $('input-update-repo').value = appInfoCache.updateRepo || '';
    const settings = await window.catcap.getSettings();
    if (settings && settings.licenseKey &&
        !localStorage.getItem('catcap-license-key')) {
      localStorage.setItem('catcap-license-key', settings.licenseKey);
    }
  } catch (_) {}
  refreshProUI();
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

init();
