// Catcap MCP tool implementations. Reuses the app's model + exporter so
// AI agents edit exactly the same project format as the desktop app.
'use strict';
const fs = require('fs');
const path = require('path');
const model = require('../src/model');
const exporter = require('../src/exporter');
const ffmpegSetup = require('../src/ffmpeg-setup');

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
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  return Object.assign(model.newProject(), project);
}
function saveProject(projectPath, project) {
  const copy = JSON.parse(JSON.stringify(project));
  copy.media.forEach((m) => { delete m.thumbnail; delete m.url; });
  fs.mkdirSync(path.dirname(path.resolve(projectPath)), { recursive: true });
  fs.writeFileSync(projectPath, JSON.stringify(copy, null, 2));
  return copy;
}
function summarize(project) {
  return {
    name: project.name, aspect: project.aspect,
    exportLongSide: project.exportLongSide,
    media: project.media.length, clips: project.clips.length,
    texts: project.texts.length,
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
      features: ['timeline editing', 'transitions', 'effects', 'text overlays',
        'background music', 'MP4 export (720p/1080p free, 2160p Pro)'],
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
    if (exportLongSide) project.exportLongSide = exportLongSide;
    if (projectPath) saveProject(projectPath, project);
    return { projectPath: projectPath || null, project: summarize(project) };
  },

  async add_clip({ projectPath, mediaPath, trimStart, trimEnd, speed, volume,
                   filter, position }) {
    const { ffprobe } = toolPaths();
    if (!ffprobe) throw new Error('ffprobe not found. Set FFPROBE_PATH.');
    const project = loadProject(projectPath);
    const media = await exporter.probe(ffprobe, mediaPath);
    media.id = project.nextId++;
    project.media.push(media);
    if (media.kind === 'audio') {
      project.musicMediaId = media.id;
      saveProject(projectPath, project);
      return { addedAs: 'music', media, project: summarize(project) };
    }
    const clip = model.newClip(project.nextId++, media);
    if (trimStart != null) clip.trimStart = trimStart;
    if (trimEnd != null) clip.trimEnd = trimEnd;
    if (speed != null) clip.speed = model.clamp(speed, 0.5, 2);
    if (volume != null) clip.volume = volume;
    if (filter) clip.filter = filter;
    if (position != null && position >= 0 && position <= project.clips.length) {
      project.clips.splice(position, 0, clip);
    } else project.clips.push(clip);
    saveProject(projectPath, project);
    return { addedAs: 'clip', clipId: clip.id, media, project: summarize(project) };
  },

  async add_text_overlay({ projectPath, text, start, end, size, color, position }) {
    const project = loadProject(projectPath);
    const overlay = {
      id: project.nextId++, text: String(text || 'Text'),
      start: start ?? 0,
      end: end ?? Math.max(1, model.totalDuration(project)),
      size: size ?? 0.07, color: color || '#ffffff',
      position: ['Top', 'Center', 'Bottom'].includes(position) ? position : 'Bottom',
    };
    project.texts.push(overlay);
    saveProject(projectPath, project);
    return { textId: overlay.id, overlay, project: summarize(project) };
  },

  async set_clip_effects({ projectPath, clipId, clipIndex, filter, effects,
                           transitionToNext, transitionDuration,
                           brightness, contrast, saturation, speed, volume }) {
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
    if (volume != null) clip.volume = volume;
    saveProject(projectPath, project);
    return { clip, project: summarize(project) };
  },

  async export_project({ projectPath, outputPath, quality }) {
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
    const out = outputPath || projectPath.replace(/\.catcap\.json$/i, '') + '.mp4';
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const { promise } = exporter.exportProject(ffmpeg, project, out, null);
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
      filter: { type: 'string' }, position: { type: 'number' } } } },
  { name: 'add_text_overlay', description: 'Add a timed text overlay.',
    inputSchema: { type: 'object', required: ['projectPath', 'text'], properties: {
      projectPath: { type: 'string' }, text: { type: 'string' },
      start: { type: 'number' }, end: { type: 'number' },
      size: { type: 'number' }, color: { type: 'string' },
      position: { type: 'string', enum: ['Top', 'Center', 'Bottom'] } } } },
  { name: 'set_clip_effects', description: 'Set filter/effects/transition/adjustments on a clip.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, clipId: { type: 'number' },
      clipIndex: { type: 'number' }, filter: { type: 'string' },
      effects: { type: 'object' },
      transitionToNext: { type: 'string',
        enum: ['None', 'Fade', 'SlideLeft', 'SlideRight', 'Circle'] },
      transitionDuration: { type: 'number' },
      brightness: { type: 'number' }, contrast: { type: 'number' },
      saturation: { type: 'number' }, speed: { type: 'number' },
      volume: { type: 'number' } } } },
  { name: 'export_project', description: 'Export a project to MP4 with FFmpeg.',
    inputSchema: { type: 'object', required: ['projectPath'], properties: {
      projectPath: { type: 'string' }, outputPath: { type: 'string' },
      quality: { type: 'string', enum: ['720p', '1080p', '2160p'] } } } },
];

module.exports = { tools, toolDefinitions, toolPaths, loadProject, saveProject, summarize };
