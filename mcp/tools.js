// Catcap MCP tool implementations. Reuses the app's model + exporter so
// AI agents edit exactly the same project format as the desktop app.
'use strict';
const fs = require('fs');
const path = require('path');
const model = require('../src/model');
const exporter = require('../src/exporter');
const ffmpegSetup = require('../src/ffmpeg-setup');
const captionsEngine = require('../src/captions');
const features = require('../src/features');
const { execFile } = require('child_process');

const pkg = require('../package.json');

function toolPaths() {
  const dirs = [];
  if (process.env.FFMPEG_PATH) dirs.push(path.dirname(process.env.FFMPEG_PATH));
  if (process.env.FFPROBE_PATH) dirs.push(path.dirname(process.env.FFPROBE_PATH));
  // Bundled layout: <app>/resources/ffmpeg, MCP lives in resources/app/mcp.
  dirs.push(path.join(__dirname, '..', '..', 'ffmpeg'));
  dirs.push(path.join(__dirname, '..', 'vendor', 'ffmpeg'));
  dirs.push(path.dirname(process.execPath));
  const status = ffmpegSetup.toolsStatus(dirs);
  return {
    ffmpeg: process.env.FFMPEG_PATH || status.ffmpeg,
    ffprobe: process.env.FFPROBE_PATH || status.ffprobe,
  };
}

function loadProject(projectPath) {
  if (!projectPath || typeof projectPath !== 'string') {
    throw new Error('projectPath is required.');
  }
  let raw;
  try { raw = fs.readFileSync(projectPath, 'utf8').replace(/^\uFEFF/, ''); }
  catch (e) { throw new Error(`Project file not found: ${projectPath}`); }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (_) { throw new Error('Project file is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object' ||
      !Array.isArray(parsed.media) || !Array.isArray(parsed.clips)) {
    throw new Error('That file is not a Catcap project.');
  }
  const project = Object.assign(model.newProject(), parsed);
  ['texts','captions','overlays','markers','graphics','audioTracks']
    .forEach((k) => { if (!Array.isArray(project[k])) project[k] = []; });
  let maxId = 0;
  [...project.media, ...project.clips, ...project.texts, ...project.overlays]
    .forEach((x) => { if (x && Number.isFinite(x.id)) maxId = Math.max(maxId, x.id); });
  if (!Number.isFinite(project.nextId) || project.nextId <= maxId) {
    project.nextId = maxId + 1;
  }
  if (![720,1080,1440,1920,2160].includes(project.exportLongSide)) {
    project.exportLongSide = 1080;
  }
  return project;
}
const numArg = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
function saveProject(projectPath, project) {
  const copy = JSON.parse(JSON.stringify(project));
  copy.media.forEach((m) => { delete m.thumbnail; delete m.url; });
  fs.mkdirSync(path.dirname(path.resolve(projectPath)), { recursive: true });
  const tmp = projectPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(copy, null, 2));
  fs.renameSync(tmp, projectPath);
  return copy;
}
function summarize(project) {
  return {
    name: project.name, aspect: project.aspect,
    exportLongSide: project.exportLongSide,
    media: project.media.length, clips: project.clips.length,
    texts: project.texts.length,
    captions: (project.captions || []).length,
    overlays: (project.overlays || []).length,
    durationSeconds: Number(model.totalDuration(project).toFixed(3)),
    hasMusic: project.musicMediaId != null,
  };
}

const tools = {
  async get_app_info() {
    const paths = toolPaths();
    return {
      name: 'Catcap', version: pkg.version,
      description: pkg.description,
      ffmpeg: paths.ffmpeg, ffprobe: paths.ffprobe,
      projectFormat: 'catcap-electron JSON (.catcap.json)',
      features: ['timeline editing', 'transitions', 'effects pack (glitch, RGB split, film grain, light leak, shake, zoom punch, reverse, freeze, chroma key, background blur, smooth slow-mo)',
        'auto-captions offline (whisper.cpp) + SRT import/export',
        'text overlays with animation', 'overlay/PiP track',
        'background music', 'MP4 export (720p/1080p/2160p, all free, no watermark)',
        'silence removal', 'audio tools (noise reduction, voice enhance, loudnorm, music ducking)',
        'speed ramp presets', 'templates', 'auto-reframe crop', 'LUT (.cube) import',
        'graphic overlays', 'markers + YouTube chapters', 'GIF export',
        'overlay scale/opacity keyframes'],
    };
  },

  async probe_media({ path: mediaPath }) {
    const { ffprobe } = toolPaths();
    if (!ffprobe) throw new Error('ffprobe not found. Set FFPROBE_PATH.');
    if (!mediaPath || !fs.existsSync(mediaPath)) {
      throw new Error(`Media file not found: ${mediaPath}`);
    }
    const item = await exporter.probe(ffprobe, mediaPath);
    return item;
  },

  async create_project({ name, aspect, projectPath, exportLongSide }) {
    const project = model.newProject();
    if (name) project.name = String(name);
    if (aspect) {
      if (!['16:9', '9:16', '1:1'].includes(aspect)) {
        throw new Error('aspect must be 16:9, 9:16 or 1:1');
      }
      project.aspect = aspect;
    }
    if (exportLongSide) project.exportLongSide = [720,1080,1440,1920,2160].includes(Number(exportLongSide)) ? Number(exportLongSide) : 1080;
    if (projectPath) {
      if (fs.existsSync(projectPath)) {
        throw new Error('File already exists; refusing to overwrite: ' + projectPath);
      }
      saveProject(projectPath, project);
    }
    return { projectPath: projectPath || null, project: summarize(project) };
  },

  async add_clip({ projectPath, mediaPath, trimStart, trimEnd, speed, volume,
                   filter, position, track, start }) {
    const { ffprobe } = toolPaths();
    if (!ffprobe) throw new Error('ffprobe not found. Set FFPROBE_PATH.');
    const project = loadProject(projectPath);
    const media = await exporter.probe(ffprobe, mediaPath);
    media.id = project.nextId++;
    project.media.push(media);
    if (media.kind === 'audio') {
      if (track && track >= 2) {
        project.audioTracks = project.audioTracks || [];
        const at = { id: project.nextId++, mediaId: media.id,
          track: Math.min(5, track), start: start ?? 0,
          end: (start ?? 0) + Math.min(media.duration || 3, 30),
          trimStart: trimStart ?? 0, volume: volume ?? 0.8 };
        project.audioTracks.push(at);
        saveProject(projectPath, project);
        return { addedAs: 'audioTrack', audioTrack: at, media, project: summarize(project) };
      }
      project.musicMediaId = media.id;
      saveProject(projectPath, project);
      return { addedAs: 'music', media, project: summarize(project) };
    }
    if (track && track >= 2) {
      project.overlays = project.overlays || [];
      const ov = { id: project.nextId++, mediaId: media.id, track: Math.min(5, track),
        start: start ?? 0, end: (start ?? 0) + Math.min(media.duration || 3, 10),
        trimStart: trimStart ?? 0, position: 'BottomRight', scale: 0.32,
        chromaKey: false, chromaColor: '#00ff00' };
      project.overlays.push(ov);
      saveProject(projectPath, project);
      return { addedAs: 'overlay', overlay: ov, media, project: summarize(project) };
    }
    const clip = model.newClip(project.nextId++, media);
    if (trimStart != null) clip.trimStart = Math.max(0, numArg(trimStart, 0));
    if (trimEnd != null) clip.trimEnd = Math.max(clip.trimStart + 0.1, numArg(trimEnd, clip.trimEnd));
    if (speed != null) clip.speed = model.clamp(speed, 0.5, 2);
    if (volume != null) clip.volume = model.clamp(numArg(volume, 1), 0, 2);
    if (filter) clip.filter = filter;
    if (position != null && position >= 0 && position <= project.clips.length) {
      project.clips.splice(position, 0, clip);
    } else project.clips.push(clip);
    saveProject(projectPath, project);
    return { addedAs: 'clip', clipId: clip.id, media, project: summarize(project) };
  },

  async list_effects() {
    return {
      filters: Object.keys(model.FILTER_PRESETS),
      effects: model.EFFECT_NAMES,
      transitions: model.TRANSITION_NAMES,
      textAnimations: model.TEXT_ANIMATIONS,
      note: 'set_clip_effects effects object: booleans per effect name, ' +
        'blur is a number 0-20, chromaColor is #rrggbb for chromaKey.',
    };
  },

  async add_captions({ projectPath, captions, srt, style }) {
    const project = loadProject(projectPath);
    if (!srt && !Array.isArray(captions)) {
      throw new Error('Provide captions array or srt text.');
    }
    let cues = [];
    if (srt) cues = model.parseSrt(srt);
    else {
      cues = captions.filter((c) => c && typeof c === 'object')
        .map((c) => ({ start: Math.max(0, numArg(c.start, 0)),
          end: Math.max(0.1, numArg(c.end, numArg(c.start, 0) + 2)),
          text: String(c.text || '') }))
        .filter((c) => c.text && c.end > c.start);
    }
    project.captions = cues.map((c) => ({ id: project.nextId++, ...c }));
    if (style) {
      project.captionStyle = Object.assign(
        model.defaultCaptionStyle(), project.captionStyle, style);
    }
    saveProject(projectPath, project);
    return { captions: project.captions.length, project: summarize(project) };
  },

  async auto_captions({ projectPath, language }) {
    const { ffmpeg } = toolPaths();
    if (!ffmpeg) throw new Error('ffmpeg not found. Set FFMPEG_PATH.');
    const dirs = [
      path.join(__dirname, '..', '..', 'whisper'),
      path.join(__dirname, '..', 'vendor',
        process.platform === 'win32' ? 'whisper' : 'whisper-linux'),
      path.join(__dirname, '..', 'vendor', 'whisper'),
    ];
    const w = captionsEngine.whisperPaths(dirs);
    if (!w.ready) {
      throw new Error('whisper.cpp captions engine not found next to the app.');
    }
    const project = loadProject(projectPath);
    const starts = model.clipStarts(project);
    const cues = [];
    for (let i = 0; i < project.clips.length; i++) {
      const clip = project.clips[i];
      const media = model.mediaById(project, clip.mediaId);
      if (!media || media.kind !== 'video' || !media.hasAudio) continue;
      const src = await captionsEngine.transcribeFile({
        ffmpeg, whisperCli: w.cli, modelFile: w.modelFile,
        mediaPath: media.path, language: language || 'auto',
      });
      src.forEach((cue) => {
        const a = Math.max(cue.start, clip.trimStart);
        const b = Math.min(cue.end, clip.trimEnd);
        if (b <= a) return;
        cues.push({ start: starts[i] + (a - clip.trimStart) / clip.speed,
                    end: starts[i] + (b - clip.trimStart) / clip.speed,
                    text: cue.text });
      });
    }
    cues.sort((x, y) => x.start - y.start);
    project.captions = cues.map((c) => ({ id: project.nextId++, ...c }));
    saveProject(projectPath, project);
    return { captions: project.captions, project: summarize(project) };
  },

  async add_overlay({ projectPath, mediaPath, start, end, scale, position,
                      chromaKey, chromaColor, track }) {
    const { ffprobe } = toolPaths();
    if (!ffprobe) throw new Error('ffprobe not found. Set FFPROBE_PATH.');
    const project = loadProject(projectPath);
    const media = await exporter.probe(ffprobe, mediaPath);
    if (media.kind === 'audio') throw new Error('Overlay needs video/image; use add_clip with track for audio.');
    media.id = project.nextId++;
    project.media.push(media);
    project.overlays = project.overlays || [];
    const overlay = {
      id: project.nextId++, mediaId: media.id,
      start: start ?? 0, end: end ?? (start ?? 0) + 3,
      scale: scale ?? 0.32,
      position: ['BottomRight', 'BottomLeft', 'TopRight', 'TopLeft', 'Center']
        .includes(position) ? position : 'BottomRight',
      chromaKey: Boolean(chromaKey), chromaColor: chromaColor || '#00ff00',
      trimStart: 0, track: Math.max(2, Math.min(5, track || 2)),
    };
    project.overlays.push(overlay);
    saveProject(projectPath, project);
    return { overlayId: overlay.id, overlay, project: summarize(project) };
  },

  async add_text_overlay({ projectPath, text, start, end, size, color, position, animation }) {
    const project = loadProject(projectPath);
    const overlay = {
      id: project.nextId++, text: String(text || 'Text'),
      start: start ?? 0,
      end: end ?? Math.max(1, model.totalDuration(project)),
      size: size ?? 0.07, color: color || '#ffffff',
      position: ['Top', 'Center', 'Bottom'].includes(position) ? position : 'Bottom',
      animation: model.TEXT_ANIMATIONS.includes(animation) ? animation : 'None',
    };
    project.texts.push(overlay);
    saveProject(projectPath, project);
    return { textId: overlay.id, overlay, project: summarize(project) };
  },

  async set_clip_effects({ projectPath, clipId, clipIndex, filter, effects,
                           transitionToNext, transitionDuration,
                           brightness, contrast, saturation, speed, volume, reframe, lutPath, audioTools }) {
    const project = loadProject(projectPath);
    const clip = clipId != null
      ? project.clips.find((c) => c.id === clipId)
      : project.clips[clipIndex ?? 0];
    if (!clip) throw new Error('Clip not found (check clipId/clipIndex)');
    if (filter) clip.filter = filter;
    if (effects) clip.effects = Object.assign(model.defaultEffects(), clip.effects, effects);
    if (transitionToNext) clip.transitionToNext = transitionToNext;
    if (transitionDuration != null) clip.transitionDuration = transitionDuration;
    if (brightness != null) clip.brightness = brightness;
    if (contrast != null) clip.contrast = contrast;
    if (saturation != null) clip.saturation = saturation;
    if (speed != null) clip.speed = model.clamp(speed, 0.5, 2);
    if (volume != null) clip.volume = model.clamp(numArg(volume, 1), 0, 2);
    if (reframe) clip.reframe = reframe;
    if (lutPath != null) clip.lutPath = lutPath;
    if (audioTools) clip.audioTools = Object.assign(
      { noiseReduce: false, normalize: false, voiceEnhance: false },
      clip.audioTools, audioTools);
    saveProject(projectPath, project);
    return { clip, project: summarize(project) };
  },

  async remove_silence({ projectPath, clipIndex, thresholdDb, minDuration }) {
    const { ffmpeg } = toolPaths();
    if (!ffmpeg) throw new Error('ffmpeg not found. Set FFMPEG_PATH.');
    const project = loadProject(projectPath);
    const idx = clipIndex ?? 0;
    const clip = project.clips[idx];
    if (!clip) throw new Error('Clip not found');
    const media = model.mediaById(project, clip.mediaId);
    if (!media || !media.hasAudio) throw new Error('Clip has no audio');
    const db = Math.min(-10, Math.max(-60, numArg(thresholdDb, -35)));
    const dur = Math.min(5, Math.max(0.1, numArg(minDuration, 0.5)));
    const stderr = await new Promise((resolve, reject) => {
      execFile(ffmpeg, ['-v', 'info', '-i', media.path,
        '-af', `silencedetect=noise=${db}dB:d=${dur}`, '-f', 'null', '-'],
        { maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, errOut) => err ? reject(new Error('Silence detection failed: ' + String(errOut || err.message).slice(-300))) : resolve(errOut));
    });
    const silences = features.parseSilencedetect(stderr, media.duration);
    const parts = features.applySilenceRemoval(project, idx, silences);
    saveProject(projectPath, project);
    return { silencesFound: silences.length, partsKept: parts,
             project: summarize(project) };
  },

  async apply_template({ projectPath, template }) {
    const project = loadProject(projectPath);
    if (!features.applyTemplate(project, template)) {
      throw new Error('template must be one of: ' +
        Object.keys(features.TEMPLATES).join(', '));
    }
    saveProject(projectPath, project);
    return { template, project: summarize(project) };
  },

  async apply_speed_ramp({ projectPath, clipIndex, preset }) {
    const project = loadProject(projectPath);
    const parts = features.applySpeedRamp(project, clipIndex ?? 0, preset);
    if (!parts) throw new Error('Could not apply ramp (clip too short or bad preset: ' +
      Object.keys(features.RAMP_PRESETS).join(', ') + ')');
    saveProject(projectPath, project);
    return { preset, segments: parts, project: summarize(project) };
  },

  async add_marker({ projectPath, time, label }) {
    const project = loadProject(projectPath);
    project.markers = project.markers || [];
    project.markers.push({ id: project.nextId++, kind: 'chapter',
      time: time ?? 0, label: label || 'Chapter' });
    saveProject(projectPath, project);
    return { chapters: features.chaptersText(project.markers),
             project: summarize(project) };
  },

  async add_graphic({ projectPath, kind, text, start, end }) {
    const project = loadProject(projectPath);
    if (!features.GRAPHIC_KINDS.includes(kind)) {
      throw new Error('kind must be one of: ' + features.GRAPHIC_KINDS.join(', '));
    }
    project.graphics = project.graphics || [];
    const graphic = { id: project.nextId++, kind, text: text || '',
      start: start ?? 0, end: end ?? (start ?? 0) + 4 };
    project.graphics.push(graphic);
    saveProject(projectPath, project);
    return { graphic, project: summarize(project) };
  },


  async polish_project({ projectPath }) {
    const project = loadProject(projectPath);
    const done = features.polishProject(project);
    saveProject(projectPath, project);
    return { polished: done, project: summarize(project) };
  },

  async set_caption_style({ projectPath, preset }) {
    const project = loadProject(projectPath);
    const style = features.CAPTION_PRESETS[preset];
    if (!style) throw new Error('preset must be one of: ' +
      Object.keys(features.CAPTION_PRESETS).join(', '));
    project.captionStyle = Object.assign({}, project.captionStyle, style);
    saveProject(projectPath, project);
    return { preset, project: summarize(project) };
  },


  async export_project({ projectPath, outputPath, quality, format }) {
    const { ffmpeg } = toolPaths();
    if (!ffmpeg) throw new Error('ffmpeg not found. Set FFMPEG_PATH.');
    const project = loadProject(projectPath);
    const qualityMap = { '720p': 720, '1080p': 1080, '2160p': 2160,
                         720: 720, 1080: 1080, 2160: 2160 };
    if (quality != null) {
      const side = qualityMap[quality];
      if (!side) throw new Error('quality must be 720p, 1080p or 2160p');
      project.exportLongSide = side;
    }
    const out = outputPath || projectPath.replace(/\.catcap\.json$/i, '') + (format === 'gif' ? '.gif' : '.mp4');
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const { promise } = exporter.exportProject(ffmpeg, project, out, null, { format });
    await promise;
    const stat = fs.statSync(out);
    return { outputPath: out, bytes: stat.size, project: summarize(project) };
  },
};

const toolDefinitions = [
  { name: 'get_app_info', description: 'Catcap version, FFmpeg paths and capabilities.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'probe_media', description: 'Probe a media file (kind, duration, size, audio).',
    inputSchema: { type: 'object', required: ['path'],
      properties: { path: { type: 'string' } } } },
  { name: 'create_project', description: 'Create a new Catcap project file.',
    inputSchema: { type: 'object', properties: {
      name: { type: 'string' },
      aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
      projectPath: { type: 'string' },
      exportLongSide: { type: 'number' } } } },
  { name: 'add_clip', description: 'Add a video/image clip to the timeline (audio becomes background music).',
    inputSchema: { type: 'object', required: ['projectPath', 'mediaPath'], properties: {
      projectPath: { type: 'string' }, mediaPath: { type: 'string' },
      trimStart: { type: 'number' }, trimEnd: { type: 'number' },
      speed: { type: 'number' }, volume: { type: 'number' },
      filter: { type: 'string' }, position: { type: 'number' },
      track: { type: 'number', description: '2+ = overlay video track / audio track' }, start: { type: 'number' } } } },
  { name: 'add_text_overlay', description: 'Add a timed text overlay.',
    inputSchema: { type: 'object', required: ['projectPath', 'text'], properties: {
      projectPath: { type: 'string' }, text: { type: 'string' },
      start: { type: 'number' }, end: { type: 'number' },
      size: { type: 'number' }, color: { type: 'string' },
      position: { type: 'string', enum: ['Top', 'Center', 'Bottom'] },
      animation: { type: 'string',
        enum: ['None', 'Typewriter', 'Fade', 'Pop', 'SlideUp'] } } } },
  { name: 'list_effects',
    description: 'List all filters, effects, transitions and text animations Catcap supports.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'add_captions',
    description: 'Set project captions from cue list or raw SRT text; optional style {size,color,highlightColor,position,wordHighlight}.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' },
      captions: { type: 'array', items: { type: 'object', properties: {
        start: { type: 'number' }, end: { type: 'number' },
        text: { type: 'string' } } } },
      srt: { type: 'string' }, style: { type: 'object' } } } },
  { name: 'auto_captions',
    description: 'Generate captions offline with bundled whisper.cpp from timeline clip audio.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, language: { type: 'string' } } } },
  { name: 'add_overlay',
    description: 'Add picture-in-picture overlay media, optional chroma key.',
    inputSchema: { type: 'object', required: ['projectPath', 'mediaPath'], properties: {
      projectPath: { type: 'string' }, mediaPath: { type: 'string' },
      start: { type: 'number' }, end: { type: 'number' },
      scale: { type: 'number' },
      position: { type: 'string',
        enum: ['BottomRight', 'BottomLeft', 'TopRight', 'TopLeft', 'Center'] },
      chromaKey: { type: 'boolean' }, chromaColor: { type: 'string' }, track: { type: 'number' } } } },
  { name: 'set_clip_effects', description: 'Set filter/effects/transition/adjustments on a clip.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, clipId: { type: 'number' },
      clipIndex: { type: 'number' }, filter: { type: 'string' },
      effects: { type: 'object' },
      transitionToNext: { type: 'string',
        enum: ['None', 'Fade', 'SlideLeft', 'SlideRight', 'SlideUp', 'SlideDown',
          'Circle', 'CircleClose', 'WhipPan', 'WhipPanRight', 'Zoom', 'Glitch',
          'DipBlack', 'DipWhite', 'WipeLeft', 'WipeRight', 'Dissolve',
          'Radial', 'Diagonal', 'BlurDissolve', 'DreamyGlow', 'FilmBurn', 'SplitScreen', 'Kaleidoscope', 'SlideDiagonal', 'WipeCircle', 'PixelBlocks', 'WhipUp', 'WhipDown', 'RevealLeft', 'RevealRight', 'CoverUp', 'CoverDown', 'SliceH', 'SliceV', 'Squeeze', 'WipeUp', 'WipeDown', 'CornerWipe', 'DoorOpen', 'CurtainClose', 'WindLeft', 'WindRight', 'FastFade', 'SlowFade'] },
      transitionDuration: { type: 'number' },
      brightness: { type: 'number' }, contrast: { type: 'number' },
      saturation: { type: 'number' }, speed: { type: 'number' },
      volume: { type: 'number' },
      reframe: { type: 'string', enum: ['Fit', 'Center', 'Left', 'Right'] },
      lutPath: { type: 'string' }, audioTools: { type: 'object' } } } },
  { name: 'remove_silence',
    description: 'Detect and cut silent parts from a timeline clip (FFmpeg silencedetect).',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, clipIndex: { type: 'number' },
      thresholdDb: { type: 'number' }, minDuration: { type: 'number' } } } },
  { name: 'apply_template',
    description: 'Apply a built-in template: ShortsHook, ProductAd, TravelMontage, PodcastClip.',
    inputSchema: { type: 'object', required: ['projectPath', 'template'], properties: {
      projectPath: { type: 'string' },
      template: { type: 'string',
        enum: ['ShortsHook', 'ProductAd', 'TravelMontage', 'PodcastClip'] } } } },
  { name: 'apply_speed_ramp',
    description: 'Speed ramp preset on a clip: RampIn, RampOut, SlowMiddle, FastMiddle.',
    inputSchema: { type: 'object', required: ['projectPath', 'preset'], properties: {
      projectPath: { type: 'string' }, clipIndex: { type: 'number' },
      preset: { type: 'string',
        enum: ['RampIn', 'RampOut', 'SlowMiddle', 'FastMiddle'] } } } },
  { name: 'add_marker',
    description: 'Add a chapter marker; returns YouTube chapters text.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, time: { type: 'number' },
      label: { type: 'string' } } } },
  { name: 'add_graphic',
    description: 'Add a drawn graphic overlay: subscribe, lowerThird, arrow, circle.',
    inputSchema: { type: 'object', required: ['projectPath', 'kind'], properties: {
      projectPath: { type: 'string' },
      kind: { type: 'string', enum: ['subscribe', 'lowerThird', 'arrow', 'circle'] },
      text: { type: 'string' }, start: { type: 'number' },
      end: { type: 'number' } } } },
  { name: 'polish_project',
    description: 'One-click Polish: clean+normalize audio, color grade, music ducking, Bold Pop captions.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' } } } },
  { name: 'set_caption_style',
    description: 'Viral caption preset: BoldPop, KaraokeHighlight, MinimalClean, NeonGlow, TypewriterCaption.',
    inputSchema: { type: 'object', required: ['projectPath', 'preset'], properties: {
      projectPath: { type: 'string' },
      preset: { type: 'string', enum: ['BoldPop', 'KaraokeHighlight',
        'MinimalClean', 'NeonGlow', 'TypewriterCaption'] } } } },
  { name: 'export_project', description: 'Export a project to MP4 (or GIF with format=gif) with FFmpeg.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, outputPath: { type: 'string' },
      quality: { type: 'string', enum: ['720p', '1080p', '2160p'] },
      format: { type: 'string', enum: ['mp4', 'gif'] } } } },
];

module.exports = { tools, toolDefinitions, toolPaths, loadProject, saveProject, summarize };
