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
  return model.sanitizeProject(project);
}
const numArg = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function reqStr(v, name, hint) {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} is required: ${hint || 'a non-empty string'}.`);
  return v;
}
function optNum(v, name, lo, hi, dflt) {
  if (v == null) return dflt;
  if (!isNum(v)) throw new Error(`${name} must be a number between ${lo} and ${hi} (got ${JSON.stringify(v)}).`);
  if (v < lo || v > hi) throw new Error(`${name} must be between ${lo} and ${hi} (got ${v}).`);
  return v;
}
function optEnum(v, name, allowed, dflt) {
  if (v == null) return dflt;
  if (!allowed.includes(v)) throw new Error(`${name} must be one of: ${allowed.join(', ')} (got ${JSON.stringify(v)}).`);
  return v;
}
function optHex(v, name, dflt) {
  if (v == null) return dflt;
  if (!/^#[0-9a-fA-F]{6}$/.test(String(v))) throw new Error(`${name} must be a hex color like #ffffff (got ${JSON.stringify(v)}).`);
  return v;
}
function optTimes(start, end, dfltDur) {
  const st = optNum(start, 'start', 0, 86400, 0);
  const en = end == null ? st + (dfltDur || 3) : optNum(end, 'end', 0, 86400, st + 3);
  if (en <= st) throw new Error(`end (${en}) must be after start (${st}).`);
  return [st, en];
}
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
      ffmpeg: paths.ffmpeg && fs.existsSync(paths.ffmpeg) ? paths.ffmpeg : null,
      ffprobe: paths.ffprobe && fs.existsSync(paths.ffprobe) ? paths.ffprobe : null,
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
    reqStr(mediaPath, 'path', 'the full path to a video, image or audio file');
    if (!fs.existsSync(mediaPath)) throw new Error(`Media file not found: ${mediaPath}. Check the path and try again.`);
    if (fs.statSync(mediaPath).isDirectory()) throw new Error(`That path is a folder, not a media file: ${mediaPath}`);
    const item = await exporter.probe(ffprobe, mediaPath);
    return item;
  },

  async create_project({ name, aspect, projectPath, exportLongSide }) {
    reqStr(projectPath, 'projectPath', 'where to save the project, e.g. /path/to/my-video.catcap.json');
    const project = model.newProject();
    if (name != null) project.name = reqStr(name, 'name', 'a project name').slice(0, 120);
    if (aspect) {
      if (!['16:9', '9:16', '1:1'].includes(aspect)) {
        throw new Error('aspect must be 16:9, 9:16 or 1:1');
      }
      project.aspect = aspect;
    }
    if (exportLongSide != null) {
      if (![720,1080,1440,1920,2160].includes(exportLongSide)) throw new Error('exportLongSide must be one of: 720, 1080, 1440, 1920, 2160.');
      project.exportLongSide = exportLongSide;
    }
    if (fs.existsSync(projectPath)) throw new Error('File already exists; refusing to overwrite: ' + projectPath + '. Choose a new name.');
    saveProject(projectPath, project);
    return { projectPath, project: summarize(project) };
  },

  async add_clip({ projectPath, mediaPath, trimStart, trimEnd, speed, volume,
                   filter, position, track, start }) {
    const { ffprobe } = toolPaths();
    if (!ffprobe) throw new Error('ffprobe not found. Set FFPROBE_PATH.');
    reqStr(mediaPath, 'mediaPath', 'the full path to the media file');
    const project = loadProject(projectPath);
    const media = await exporter.probe(ffprobe, mediaPath);
    if (filter != null && !model.FILTER_PRESETS[filter] && !model.GRADE_FILTERS[filter]) throw new Error('filter must be one of: ' + [...Object.keys(model.FILTER_PRESETS), ...Object.keys(model.GRADE_FILTERS)].join(', '));
    if (track != null && (!Number.isInteger(track) || track < 1 || track > 5)) throw new Error('track must be a whole number 1-5 (1 = main timeline, 2-5 = extra tracks).');
    optNum(start, 'start', 0, 86400, 0); optNum(speed, 'speed', 0.1, 4, 1); optNum(volume, 'volume', 0, 2, 1);
    if (position != null && (!Number.isInteger(position) || position < 0)) throw new Error('position must be a whole number 0 or more (0 = first clip).');
    if (trimStart != null) optNum(trimStart, 'trimStart', 0, 86400, 0);
    if (trimEnd != null) optNum(trimEnd, 'trimEnd', 0, 86400, 3);
    if (media.kind !== 'image' && trimEnd != null && trimEnd > media.duration + 0.05) throw new Error(`trimEnd ${trimEnd}s is past the end of ${media.name} (${media.duration.toFixed(1)}s). Use trimEnd ≤ ${media.duration.toFixed(1)}.`);
    if (media.kind === 'image' && trimEnd != null && trimEnd - (trimStart || 0) > 60) throw new Error('Image clips are capped at 60s. Use a shorter trimEnd.');
    media.id = project.nextId++;
    project.media.push(media);
    if (media.kind === 'audio') {
      if (track && track >= 2) {
        project.audioTracks = project.audioTracks || [];
        const at = { id: project.nextId++, mediaId: media.id,
          track, start: start ?? 0,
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
      const ov = { id: project.nextId++, mediaId: media.id, track,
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
    if (speed != null) clip.speed = speed;
    if (volume != null) clip.volume = volume;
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
    if (style != null && (typeof style !== 'object' || Array.isArray(style))) throw new Error('style must be an object like {size:0.06,color:"#ffffff"} — or use set_caption_style with a preset name.');
    let cues = [];
    if (srt) { cues = model.parseSrt(srt);
      if (!cues.length) throw new Error('No captions found in that SRT text — existing captions were kept. Check the format: 00:00:01,000 --> 00:00:03,000 then the line.'); }
    else {
      cues = captions.filter((c) => c && typeof c === 'object');
      if (!cues.length) throw new Error('captions array is empty — existing captions were kept.');
      cues = cues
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
    const lang = language == null ? 'auto' : String(language);
    if (!/^(auto|[a-z]{2,3})$/.test(lang)) throw new Error(`Whisper doesn't know language ${JSON.stringify(language)}. Use a code like "en", "bn", or "auto".`);
    const project = loadProject(projectPath);
    if (!project.clips.some((c) => { const m = model.mediaById(project, c.mediaId); return m && m.hasAudio; })) {
      throw new Error('No clip with audio to transcribe — existing captions were kept. Add a clip with speech first.');
    }
    const starts = model.clipStarts(project);
    const cues = [];
    for (let i = 0; i < project.clips.length; i++) {
      const clip = project.clips[i];
      const media = model.mediaById(project, clip.mediaId);
      if (!media || media.kind !== 'video' || !media.hasAudio) continue;
      const src = await captionsEngine.transcribeFile({
        ffmpeg, whisperCli: w.cli, modelFile: w.modelFile,
        mediaPath: media.path, language: lang,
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
    if (!cues.length) throw new Error('No speech was recognized — existing captions were kept. Check the clip has clear speech, or try language "en"/"bn".');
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
    const [ovStart, ovEnd] = optTimes(start, end, 3);
    const overlay = {
      id: project.nextId++, mediaId: media.id,
      start: ovStart, end: ovEnd,
      scale: optNum(scale, 'scale', 0.08, 1, 0.32),
      position: optEnum(position, 'position', ['BottomRight','BottomLeft','TopRight','TopLeft','Center'], 'BottomRight'),
      chromaKey: Boolean(chromaKey), chromaColor: optHex(chromaColor, 'chromaColor', '#00ff00'),
      trimStart: 0, track: track == null ? 2 : optNum(track, 'track', 2, 5, 2),
    };
    project.overlays.push(overlay);
    saveProject(projectPath, project);
    return { overlayId: overlay.id, overlay, project: summarize(project) };
  },

  async add_text_overlay({ projectPath, text, start, end, size, color, position, animation }) {
    const project = loadProject(projectPath);
    reqStr(text, 'text', 'the words to show on screen');
    const [tStart, tEnd] = optTimes(start, end, Math.max(1, model.totalDuration(project)));
    let tSize = size == null ? 0.07 : optNum(size, 'size', 0.01, 500, 0.07);
    if (tSize > 1) tSize = tSize / 1080; // accept px-at-1080p as well as fraction
    const overlay = {
      id: project.nextId++, text: String(text).slice(0, 200),
      start: tStart, end: tEnd,
      size: model.clamp(tSize, 0.02, 0.2), color: optHex(color, 'color', '#ffffff'),
      position: optEnum(position, 'position', ['Top','Center','Bottom'], 'Bottom'),
      animation: optEnum(animation, 'animation', model.TEXT_ANIMATIONS, 'None'),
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
    if (!clip) throw new Error('Clip not found. Check clipId/clipIndex — indexes start at 0.');
    if (filter != null && !model.FILTER_PRESETS[filter] && !model.GRADE_FILTERS[filter]) throw new Error('filter must be one of: ' + [...Object.keys(model.FILTER_PRESETS), ...Object.keys(model.GRADE_FILTERS)].join(', '));
    if (transitionToNext != null && !model.TRANSITION_NAMES.includes(transitionToNext)) throw new Error('transitionToNext must be one of: ' + model.TRANSITION_NAMES.join(', '));
    if (reframe != null && !['Fit','Center','Left','Right'].includes(reframe)) throw new Error('reframe must be one of: Fit, Center, Left, Right.');
    if (effects != null && (typeof effects !== 'object' || Array.isArray(effects))) throw new Error('effects must be an object like {glitch:true, blur:4}. See list_effects.');
    if (effects) Object.keys(effects).forEach((k) => { if (!model.EFFECT_NAMES.includes(k) && k !== 'chromaColor') throw new Error(`Unknown effect "${k}". Valid effects: ${model.EFFECT_NAMES.join(', ')}.`); });
    optNum(brightness, 'brightness', -1, 1, 0); optNum(contrast, 'contrast', -1, 2, 0);
    optNum(saturation, 'saturation', -1, 3, 0); optNum(transitionDuration, 'transitionDuration', 0, 1.5, 0.5);
    optNum(speed, 'speed', 0.1, 4, 1); optNum(volume, 'volume', 0, 2, 1);
    if (lutPath != null && lutPath !== '' && (typeof lutPath !== 'string' || !fs.existsSync(lutPath))) throw new Error(`LUT file not found: ${lutPath}. Check the .cube path.`);
    if (filter) clip.filter = filter;
    if (effects) clip.effects = Object.assign(model.defaultEffects(), clip.effects, effects);
    if (transitionToNext) clip.transitionToNext = transitionToNext;
    if (transitionDuration != null) clip.transitionDuration = transitionDuration;
    if (brightness != null) clip.brightness = brightness;
    if (contrast != null) clip.contrast = contrast;
    if (saturation != null) clip.saturation = saturation;
    if (speed != null) clip.speed = speed;
    if (volume != null) clip.volume = volume;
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
    const db = optNum(thresholdDb, 'thresholdDb', -60, -10, -35);
    const dur = optNum(minDuration, 'minDuration', 0.1, 5, 0.5);
    const stderr = await new Promise((resolve, reject) => {
      execFile(ffmpeg, ['-v', 'info', '-i', media.path,
        '-af', `silencedetect=noise=${db}dB:d=${dur}`, '-f', 'null', '-'],
        { maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, errOut) => err ? reject(new Error('Silence detection failed: ' + String(errOut || err.message).slice(-300))) : resolve(errOut));
    });
    const silences = features.parseSilencedetect(stderr, media.duration);
    const parts = features.applySilenceRemoval(project, idx, silences);
    saveProject(projectPath, project);
    return { silencesFound: silences.length, partsKept: parts, note: parts ? 'Silence cut; later captions/text shifted to match.' : 'No silence long enough to cut — project unchanged.',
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
    if (!features.RAMP_PRESETS[preset]) throw new Error('preset must be one of: ' + Object.keys(features.RAMP_PRESETS).join(', '));
    if (!project.clips[clipIndex ?? 0]) throw new Error('Clip not found. Check clipIndex — indexes start at 0.');
    const parts = features.applySpeedRamp(project, clipIndex ?? 0, preset);
    if (!parts) throw new Error('Clip is too short for a speed ramp (needs at least 0.9s).');
    saveProject(projectPath, project);
    return { preset, segments: parts, project: summarize(project) };
  },

  async add_marker({ projectPath, time, label }) {
    const project = loadProject(projectPath);
    project.markers = project.markers || [];
    project.markers.push({ id: project.nextId++, kind: 'chapter',
      time: optNum(time, 'time', 0, 86400, 0),
      label: (label == null ? 'Chapter' : reqStr(String(label), 'label')).replace(/[\r\n]+/g, ' ').slice(0, 100) });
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
    const [gStart, gEnd] = optTimes(start, end, 4);
    const graphic = { id: project.nextId++, kind, text: text == null ? '' : String(text).slice(0, 80),
      start: gStart, end: gEnd };
    project.graphics.push(graphic);
    saveProject(projectPath, project);
    return { graphic, project: summarize(project) };
  },


  async polish_project({ projectPath }) {
    const project = loadProject(projectPath);
    if (!project.clips.length) throw new Error('Timeline is empty — add a clip first, then Polish.');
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


  async export_project({ projectPath, outputPath, quality, format, overwrite }) {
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
    const fmt = optEnum(format, 'format', ['mp4', 'gif'], 'mp4');
    if (!project.clips.length) throw new Error('Timeline is empty. Add at least one clip first (music alone cannot export).');
    const out = outputPath || projectPath.replace(/\.catcap\.json$/i, '') + (fmt === 'gif' ? '.gif' : '.mp4');
    if (typeof out !== 'string' || !new RegExp('\\.' + fmt + '$', 'i').test(out)) throw new Error(`outputPath must end in .${fmt} to match format "${fmt}" (got ${JSON.stringify(out)}).`);
    const outAbs = path.resolve(out);
    if (outAbs === path.resolve(projectPath)) throw new Error('outputPath is the project file itself — choose a different name so your project is not overwritten.');
    if ((project.media || []).some((m) => m.path && path.resolve(m.path) === outAbs)) throw new Error('outputPath would overwrite a source media file — choose a different name.');
    if (fs.existsSync(out) && !overwrite) throw new Error(`Output already exists: ${out}. Pass overwrite:true or choose another name.`);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const { promise } = exporter.exportProject(ffmpeg, project, out, null, { format: fmt, timeoutMs: 30 * 60 * 1000 });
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
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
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
      format: { type: 'string', enum: ['mp4', 'gif'] }, overwrite: { type: 'boolean' } } } },
];

module.exports = { tools, toolDefinitions, toolPaths, loadProject, saveProject, summarize };
