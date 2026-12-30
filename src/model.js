// Catcap shared model: timeline math + ffmpeg export graph generation.
// Pure logic, no Electron/Node dependencies, so it runs in the renderer,
// in the main process, and under `node --test`. Original code.
(function (global) {
  'use strict';

  const FILTER_PRESETS = {
    None:    { brightness: 0,    contrast: 1,    saturation: 1,    hue: 0 },
    Vivid:   { brightness: 0.02, contrast: 1.15, saturation: 1.45, hue: 0 },
    Warm:    { brightness: 0.03, contrast: 1.05, saturation: 1.15, hue: -8 },
    Cool:    { brightness: 0,    contrast: 1.05, saturation: 1.1,  hue: 8 },
    Mono:    { brightness: 0,    contrast: 1.1,  saturation: 0,    hue: 0 },
    Vintage: { brightness: 0.06, contrast: 0.9,  saturation: 0.7,  hue: -5 },
  };

  const XFADE_NAMES = {
    Fade: 'fade',
    SlideLeft: 'slideleft',
    SlideRight: 'slideright',
    Circle: 'circleopen',
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const f3 = (v) => Number(v).toFixed(3);

  function defaultEffects() {
    return { blur: 0, sharpen: false, sepia: false, invert: false,
             pixelate: false, vignette: false, zoom: false };
  }

  function newClip(id, media) {
    return {
      id, mediaId: media.id,
      trimStart: 0, trimEnd: Math.max(0.1, media.duration || 3),
      speed: 1, volume: 1,
      brightness: 0, contrast: 0, saturation: 0,
      filter: 'None',
      transitionToNext: 'None', transitionDuration: 0.5,
      effects: defaultEffects(),
      audioFadeIn: 0, audioFadeOut: 0,
    };
  }

  function newProject() {
    return {
      format: 'catcap-electron', version: 1, name: 'Untitled',
      media: [], clips: [], texts: [],
      musicMediaId: null, musicVolume: 0.5, musicFadeIn: 0, musicFadeOut: 0,
      aspect: '16:9', exportLongSide: 1080, nextId: 1,
    };
  }

  function mediaById(project, id) {
    return project.media.find((m) => m.id === id) || null;
  }

  function clipDuration(clip) {
    const src = Math.max(0, clip.trimEnd - clip.trimStart);
    return src / clamp(clip.speed || 1, 0.1, 4);
  }

  // Effective transition overlap after clip i (0 = hard cut). Requested
  // duration is clamped to 0.2..1.5s and to just under the shorter
  // neighbouring clip so xfade/acrossfade always have material.
  function effectiveTransition(project, i) {
    if (i + 1 >= project.clips.length) return 0;
    const clip = project.clips[i];
    if (!clip.transitionToNext || clip.transitionToNext === 'None') return 0;
    const shorter = Math.min(clipDuration(clip), clipDuration(project.clips[i + 1]));
    if (shorter <= 0.02) return 0;
    return Math.min(clamp(clip.transitionDuration || 0.5, 0.2, 1.5), shorter * 0.95);
  }

  function totalDuration(project) {
    let total = 0;
    project.clips.forEach((c, i) => { total += clipDuration(c) - effectiveTransition(project, i); });
    return Math.max(0, total);
  }

  function clipStarts(project) {
    const starts = [];
    let t = 0;
    project.clips.forEach((c, i) => {
      starts.push(t);
      t += clipDuration(c) - effectiveTransition(project, i);
    });
    return starts;
  }

  // Which clip is under timeline time t, and the source time inside it.
  // Inside a transition overlap the incoming clip wins for preview;
  // the export blends both.
  function locate(project, t) {
    if (!project.clips.length) return null;
    const starts = clipStarts(project);
    let idx = 0;
    starts.forEach((s, i) => { if (t >= s) idx = i; });
    const clip = project.clips[idx];
    const local = clamp(t - starts[idx], 0, clipDuration(clip));
    return { index: idx, clip, local, sourceTime: clip.trimStart + local * clip.speed,
             start: starts[idx] };
  }

  // Split clip under timeline time t. Mutates project; returns index of the
  // new second clip or -1 if t is not strictly inside a clip.
  function splitAt(project, t) {
    const loc = locate(project, t);
    if (!loc) return -1;
    const clip = loc.clip;
    const margin = 0.05;
    if (loc.sourceTime <= clip.trimStart + margin ||
        loc.sourceTime >= clip.trimEnd - margin) return -1;
    const second = JSON.parse(JSON.stringify(clip));
    second.id = project.nextId++;
    second.trimStart = loc.sourceTime;
    second.audioFadeIn = 0;
    clip.trimEnd = loc.sourceTime;
    clip.transitionToNext = 'None';
    clip.audioFadeOut = 0;
    project.clips.splice(loc.index + 1, 0, second);
    return loc.index + 1;
  }

  function aspectSize(aspect, longSide) {
    const even = (v) => Math.floor(Math.round(v) / 2) * 2;
    if (aspect === '9:16') return [even(longSide * 9 / 16), even(longSide)];
    if (aspect === '1:1') return [even(longSide), even(longSide)];
    return [even(longSide), even(longSide * 9 / 16)];
  }

  function combinedEq(clip) {
    const p = FILTER_PRESETS[clip.filter] || FILTER_PRESETS.None;
    return {
      brightness: clamp(p.brightness + (clip.brightness || 0), -1, 1),
      contrast: clamp(p.contrast + (clip.contrast || 0), 0, 2),
      saturation: clamp(p.saturation + (clip.saturation || 0), 0, 3),
      hue: p.hue,
    };
  }

  function effectFilters(clip, w, h) {
    const fx = clip.effects || {};
    const out = [];
    if (fx.sepia) out.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131');
    if (fx.invert) out.push('negate');
    if (fx.blur > 0.05) out.push(`gblur=sigma=${clamp(fx.blur, 0, 30).toFixed(2)}`);
    if (fx.sharpen) out.push('unsharp=5:5:1.0:5:5:0.0');
    if (fx.pixelate) {
      out.push(`scale=${Math.max(8, Math.floor(w / 12))}:${Math.max(8, Math.floor(h / 12))}:flags=neighbor`);
      out.push(`scale=${w}:${h}:flags=neighbor`);
    }
    if (fx.vignette && clip.filter !== 'Vintage') out.push('vignette=PI/5');
    if (fx.zoom) out.push(`zoompan=z='min(pzoom+0.0015,1.5)':d=1:s=${w}x${h}:fps=30`);
    return out;
  }

  function audioFadeFilters(fadeIn, fadeOut, dur) {
    const out = [];
    const fi = clamp(fadeIn || 0, 0, Math.max(0, dur));
    const fo = clamp(fadeOut || 0, 0, Math.max(0, dur));
    if (fi > 0.01) out.push(`afade=t=in:st=0:d=${f3(fi)}`);
    if (fo > 0.01) out.push(`afade=t=out:st=${f3(Math.max(0, dur - fo))}:d=${f3(fo)}`);
    return out;
  }

  function atempoChain(speed) {
    let remaining = speed;
    const parts = [];
    while (remaining > 2.0) { parts.push('atempo=2.0'); remaining /= 2.0; }
    while (remaining < 0.5) { parts.push('atempo=0.5'); remaining /= 0.5; }
    parts.push(`atempo=${remaining.toFixed(4)}`);
    return parts.join(',');
  }

  function drawtextEscape(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/:/g, '\\:')
      .replace(/'/g, "\\'").replace(/%/g, '\\%')
      .replace(/\[/g, '\\[').replace(/\]/g, '\\]')
      .replace(/,/g, '\\,').replace(/;/g, '\\;')
      .replace(/[\n\r]/g, ' ');
  }

  // Build ffmpeg args (without program name) for exporting project to
  // outputPath. options.fontFile: path or null. Returns {args, graph, total}.
  function buildExport(project, outputPath, options) {
    options = options || {};
    if (!project.clips.length) throw new Error('Timeline is empty. Add at least one clip first.');
    const [w, h] = aspectSize(project.aspect, project.exportLongSide);
    const total = totalDuration(project);
    const args = ['-y', '-v', 'error', '-progress', 'pipe:1', '-nostats'];
    let graph = '';

    project.clips.forEach((clip) => {
      const media = mediaById(project, clip.mediaId);
      if (!media) throw new Error('A clip refers to missing media.');
      if (media.kind === 'image') {
        args.push('-loop', '1', '-t', f3(Math.max(0.1, clip.trimEnd)));
      }
      args.push('-i', media.path);
    });
    let musicInput = -1;
    if (project.musicMediaId != null) {
      const media = mediaById(project, project.musicMediaId);
      if (!media) throw new Error('Music refers to missing media.');
      args.push('-i', media.path);
      musicInput = project.clips.length;
    }

    project.clips.forEach((clip, i) => {
      const media = mediaById(project, clip.mediaId);
      const eq = combinedEq(clip);
      let v = `[${i}:v]trim=start=${f3(clip.trimStart)}:end=${f3(clip.trimEnd)},` +
        `setpts=(PTS-STARTPTS)/${clip.speed.toFixed(4)},fps=30,` +
        `scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,` +
        `eq=brightness=${eq.brightness.toFixed(3)}:contrast=${eq.contrast.toFixed(3)}:saturation=${eq.saturation.toFixed(3)}`;
      if (Math.abs(eq.hue) > 0.01) v += `,hue=h=${eq.hue.toFixed(1)}`;
      if (clip.filter === 'Vintage') v += ',vignette=PI/5';
      effectFilters(clip, w, h).forEach((fx) => { v += ',' + fx; });
      v += `,fps=30,settb=AVTB,format=yuv420p[v${i}];\n`;
      graph += v;

      const dur = clipDuration(clip);
      const fades = audioFadeFilters(clip.audioFadeIn, clip.audioFadeOut, dur);
      const fadePart = fades.length ? ',' + fades.join(',') : '';
      if (media.hasAudio && media.kind === 'video') {
        graph += `[${i}:a]atrim=start=${f3(clip.trimStart)}:end=${f3(clip.trimEnd)},` +
          `asetpts=PTS-STARTPTS,${atempoChain(clip.speed)},volume=${clip.volume.toFixed(3)}${fadePart},` +
          `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}];\n`;
      } else {
        graph += `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${f3(dur)},` +
          `asetpts=PTS-STARTPTS${fadePart},aresample=48000,` +
          `aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}];\n`;
      }
    });

    // Join clips sequentially: xfade+acrossfade where a transition is set,
    // plain concat elsewhere. Accumulation keeps offsets correct.
    let vAcc = 'v0', aAcc = 'a0';
    let accDur = clipDuration(project.clips[0]);
    for (let i = 1; i < project.clips.length; i++) {
      const overlap = effectiveTransition(project, i - 1);
      const kind = project.clips[i - 1].transitionToNext;
      const vOut = `vx${i}`, aOut = `ax${i}`;
      if (overlap > 0.01 && kind && kind !== 'None') {
        const offset = Math.max(0, accDur - overlap);
        graph += `[${vAcc}][v${i}]xfade=transition=${XFADE_NAMES[kind] || 'fade'}:` +
          `duration=${f3(overlap)}:offset=${f3(offset)},fps=30,settb=AVTB,format=yuv420p[${vOut}];\n` +
          `[${aAcc}][a${i}]acrossfade=d=${f3(overlap)},aresample=48000,` +
          `aformat=sample_fmts=fltp:channel_layouts=stereo[${aOut}];\n`;
        accDur += clipDuration(project.clips[i]) - overlap;
      } else {
        graph += `[${vAcc}][v${i}]concat=n=2:v=1:a=0,fps=30,settb=AVTB,format=yuv420p[${vOut}];\n` +
          `[${aAcc}][a${i}]concat=n=2:v=0:a=1,aresample=48000,` +
          `aformat=sample_fmts=fltp:channel_layouts=stereo[${aOut}];\n`;
        accDur += clipDuration(project.clips[i]);
      }
      vAcc = vOut; aAcc = aOut;
    }
    graph += `[${vAcc}]null[vcat];\n[${aAcc}]anull[acat];\n`;

    let vLabel = 'vcat';
    (project.texts || []).forEach((text, j) => {
      const out = `vt${j}`;
      const fontsize = Math.round(h * clamp(text.size || 0.06, 0.02, 0.2));
      const y = text.position === 'Top' ? 'h*0.06'
        : text.position === 'Center' ? '(h-text_h)/2' : 'h-text_h-h*0.08';
      const color = typeof text.color === 'string'
        ? text.color.replace('#', '0x')
        : '0x' + text.color.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
      const fontPart = options.fontFile
        ? `fontfile='${String(options.fontFile).replace(/:/g, '\\:')}':` : '';
      graph += `[${vLabel}]drawtext=${fontPart}text='${drawtextEscape(text.text)}':` +
        `fontsize=${fontsize}:fontcolor=${color}:borderw=2:bordercolor=black@0.6:` +
        `box=1:boxcolor=black@0.35:boxborderw=14:x=(w-text_w)/2:y=${y}:` +
        `enable='between(t,${f3(text.start)},${f3(text.end)})'[${out}];\n`;
      vLabel = out;
    });

    let aLabel = 'acat';
    if (musicInput >= 0) {
      const fades = audioFadeFilters(project.musicFadeIn, project.musicFadeOut, total);
      const fadePart = fades.length ? ',' + fades.join(',') : '';
      graph += `[${musicInput}:a]atrim=0:${f3(total)},asetpts=PTS-STARTPTS,` +
        `volume=${(project.musicVolume ?? 0.5).toFixed(3)}${fadePart},aresample=48000,` +
        `aformat=sample_fmts=fltp:channel_layouts=stereo[mus];\n` +
        `[acat][mus]amix=inputs=2:duration=first:dropout_transition=0,volume=1.0[aout];\n`;
      aLabel = 'aout';
    }

    args.push('-filter_complex', graph,
      '-map', `[${vLabel}]`, '-map', `[${aLabel}]`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
      outputPath);
    return { args, graph, total };
  }

  function fmtTime(secs) {
    if (!isFinite(secs) || secs < 0) secs = 0;
    const m = Math.floor(secs / 60);
    const s = secs - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  }

  const api = {
    FILTER_PRESETS, XFADE_NAMES, clamp, defaultEffects, newClip, newProject,
    mediaById, clipDuration, effectiveTransition, totalDuration, clipStarts,
    locate, splitAt, aspectSize, combinedEq, effectFilters, audioFadeFilters,
    atempoChain, drawtextEscape, buildExport, fmtTime,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
