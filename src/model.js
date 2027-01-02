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
    TealOrange: { brightness: 0.01, contrast: 1.12, saturation: 1.25, hue: 0 },
    Cinematic: { brightness: -0.02, contrast: 1.18, saturation: 0.85, hue: 0 },
    FadedFilm: { brightness: 0.08, contrast: 0.82, saturation: 0.65, hue: -4 },
  };

  // LUT-style grades applied after eq (colorbalance/curves approximations).
  const GRADE_FILTERS = {
    TealOrange: 'colorbalance=rs=-0.08:gs=0.02:bs=0.12:rh=0.10:gh=0.02:bh=-0.10',
    Cinematic: 'curves=all=0/0.03 0.25/0.22 0.75/0.80 1/0.97,colorbalance=bs=0.06:bh=-0.04',
    FadedFilm: 'curves=all=0/0.10 0.5/0.52 1/0.92,colorbalance=rh=0.06:bh=-0.05',
    Vintage: 'curves=all=0/0.06 1/0.94',
  };

  const XFADE_NAMES = {
    Fade: 'fade',
    SlideLeft: 'slideleft',
    SlideRight: 'slideright',
    SlideUp: 'slideup',
    SlideDown: 'slidedown',
    Circle: 'circleopen',
    CircleClose: 'circleclose',
    WhipPan: 'smoothleft',
    WhipPanRight: 'smoothright',
    Zoom: 'zoomin',
    Glitch: 'pixelize',
    DipBlack: 'fadeblack',
    DipWhite: 'fadewhite',
    WipeLeft: 'wipeleft',
    WipeRight: 'wiperight',
    Dissolve: 'dissolve',
    Radial: 'radial',
    Diagonal: 'diagtl',
    BlurDissolve: 'hblur',
    DreamyGlow: 'fadegrays',
    FilmBurn: 'distance',
    SplitScreen: 'rectcrop',
    Kaleidoscope: 'squeezev',
    SlideDiagonal: 'diagbr',
    WipeCircle: 'circlecrop',
    PixelBlocks: 'pixelize',
    WhipUp: 'smoothup',
    WhipDown: 'smoothdown',
    RevealLeft: 'revealleft',
    RevealRight: 'revealright',
    CoverUp: 'coverup',
    CoverDown: 'coverdown',
    SliceH: 'hlslice',
    SliceV: 'vuslice',
    Squeeze: 'squeezeh',
    WipeUp: 'wipeup',
    WipeDown: 'wipedown',
    CornerWipe: 'wipetr',
    DoorOpen: 'vertopen',
    CurtainClose: 'horzclose',
    WindLeft: 'hlwind',
    WindRight: 'hrwind',
    FastFade: 'fadefast',
    SlowFade: 'fadeslow',
  };
  const TRANSITION_LABELS = {
    BlurDissolve: 'Blur dissolve',
    DreamyGlow: 'Dreamy glow',
    FilmBurn: 'Film burn',
    SplitScreen: 'Split screen',
    Kaleidoscope: 'Kaleidoscope',
    SlideDiagonal: 'Slide diagonal',
    WipeCircle: 'Circle wipe',
    PixelBlocks: 'Pixel blocks',
    WhipUp: 'Whip up',
    WhipDown: 'Whip down',
    RevealLeft: 'Reveal left',
    RevealRight: 'Reveal right',
    CoverUp: 'Cover up',
    CoverDown: 'Cover down',
    SliceH: 'Slice horizontal',
    SliceV: 'Slice vertical',
    Squeeze: 'Squeeze',
    WipeUp: 'Wipe up',
    WipeDown: 'Wipe down',
    CornerWipe: 'Corner wipe',
    DoorOpen: 'Door open',
    CurtainClose: 'Curtain close',
    WindLeft: 'Wind left',
    WindRight: 'Wind right',
    FastFade: 'Fast fade',
    SlowFade: 'Slow fade',
  };
  const TRANSITION_NAMES = ['None', ...Object.keys(XFADE_NAMES)];
  const TEXT_ANIMATIONS = ['None', 'Typewriter', 'Fade', 'Pop', 'SlideUp'];
  const EFFECT_NAMES = ['blur', 'sharpen', 'sepia', 'invert', 'pixelate',
    'vignette', 'zoom', 'glitch', 'rgbSplit', 'filmGrain', 'lightLeak',
    'shake', 'zoomPunch', 'reverse', 'freeze', 'chromaKey', 'bgBlur',
    'smoothSlow'];

  const clamp = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
  const f3 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0).toFixed(3);
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  function defaultEffects() {
    return { blur: 0, sharpen: false, sepia: false, invert: false,
             pixelate: false, vignette: false, zoom: false,
             glitch: false, rgbSplit: false, filmGrain: false,
             lightLeak: false, shake: false, zoomPunch: false,
             reverse: false, freeze: false, chromaKey: false,
             chromaColor: '#00ff00', bgBlur: false, smoothSlow: false };
  }
  function defaultCaptionStyle() {
    return { size: 0.055, color: '#ffffff', highlightColor: '#ffb020',
             boxColor: '#000000', boxOpacity: 0.55, position: 'Bottom',
             wordHighlight: true };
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
      reframe: 'Fit', lutPath: '',
      audioTools: { noiseReduce: false, normalize: false, voiceEnhance: false },
    };
  }

  function newProject() {
    return {
      format: 'catcap-electron', version: 1, name: 'Untitled',
      media: [], clips: [], texts: [], captions: [],
      captionStyle: defaultCaptionStyle(), overlays: [],
      musicMediaId: null, musicVolume: 0.5, musicFadeIn: 0, musicFadeOut: 0,
      markers: [], graphics: [], musicDucking: false,
      audioTracks: [], extraVideoTracks: 1, extraAudioTracks: 1, trackState: {},
      aspect: '16:9', exportLongSide: 1080, nextId: 1,
    };
  }

  function mediaById(project, id) {
    return project.media.find((m) => m.id === id) || null;
  }

  function clipDuration(clip) {
    const src = Math.max(0, num(clip.trimEnd, 0) - Math.max(0, num(clip.trimStart, 0)));
    return src / clamp(num(clip.speed, 1) || 1, 0.1, 4);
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
    const req = clip.transitionDuration == null ? 0.5 : num(clip.transitionDuration, 0.5);
    if (req <= 0) return 0;
    return Math.min(clamp(req, 0.05, 1.5), shorter * 0.95);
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


  const TEXT_POSITIONS = ['Top', 'Center', 'Bottom', 'Custom'];
  function textXY(text) {
    const pos = TEXT_POSITIONS.includes(text && text.position) ? text.position : 'Bottom';
    const defY = pos === 'Top' ? 0.1 : pos === 'Center' ? 0.5 : 0.88;
    return {
      x: clamp(num(text && text.x, 0.5), 0.05, 0.95),
      y: clamp(num(text && text.y, defY), 0.05, 0.95),
    };
  }
  // Sanitize a text overlay in place: timing, size, color, position,
  // animation and free-drag x/y (fractions of frame). Returns it.
  function normalizeText(text, totalSecs) {
    if (!text || typeof text !== 'object') return text;
    text.text = String(text.text == null ? '' : text.text).slice(0, 200);
    text.start = Math.max(0, num(text.start, 0));
    text.end = Math.max(text.start + 0.1, num(text.end, text.start + 3));
    if (Number.isFinite(totalSecs) && totalSecs > 0) {
      text.start = Math.min(text.start, Math.max(0, totalSecs - 0.1));
      text.end = Math.min(Math.max(text.start + 0.1, text.end), totalSecs);
    }
    text.size = clamp(num(text.size, 0.06) || 0.06, 0.02, 0.2);
    if (!/^#[0-9a-fA-F]{6}$/.test(String(text.color || ''))) text.color = '#ffffff';
    if (!TEXT_POSITIONS.includes(text.position)) text.position = 'Bottom';
    if (!TEXT_ANIMATIONS.includes(text.animation)) text.animation = 'None';
    const xy = textXY(text); text.x = xy.x; text.y = xy.y;
    return text;
  }

  // PiP/overlay center position as frame fractions. Presets map to
  // approximate centers; dragged overlays store exact x/y (export uses
  // the same fractions, so preview and export match).
  function overlayXY(ov) {
    const scale = clamp(num(ov && ov.scale, 0.32) || 0.32, 0.08, 1);
    const presets = {
      BottomRight: [0.97 - scale / 2, 0.84], BottomLeft: [0.03 + scale / 2, 0.84],
      TopRight: [0.97 - scale / 2, 0.16], TopLeft: [0.03 + scale / 2, 0.16],
      Center: [0.5, 0.5],
    };
    const def = presets[ov && ov.position] || presets.BottomRight;
    return {
      x: clamp(num(ov && ov.x, def[0]), 0.02, 0.98),
      y: clamp(num(ov && ov.y, def[1]), 0.02, 0.98),
      scale,
    };
  }
  function verParts(v){const m=String(v||'').replace(/^v/i,'').match(/^(\d+)\.(\d+)\.(\d+)/);return m?[+m[1],+m[2],+m[3]]:null;}
  function shouldShowWhatsNew(lastSeenVersion, currentVersion, disabled) {
    if (disabled || !currentVersion) return false;
    if (!lastSeenVersion) return true;
    const a=verParts(lastSeenVersion), b=verParts(currentVersion);
    if (!a || !b) return String(lastSeenVersion) !== String(currentVersion);
    for (let i=0;i<3;i++){ if (b[i]!==a[i]) return b[i]>a[i]; }
    return false;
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
    // Splitting inside a transition overlap would re-clamp and grow total
    // duration; drop the incoming transition on the second part instead.
    const starts0 = clipStarts(project);
    const prevOverlap = loc.index > 0 ? effectiveTransition(project, loc.index - 1) : 0;
    if (prevOverlap > 0 && t < starts0[loc.index] + prevOverlap && project.clips[loc.index-1]) {
      project.clips[loc.index-1].transitionToNext = 'None';
    }
    second.audioFadeIn = 0;
    clip.trimEnd = loc.sourceTime;
    clip.transitionToNext = 'None';
    clip.audioFadeOut = 0;
    project.clips.splice(loc.index + 1, 0, second);
    return loc.index + 1;
  }

  function aspectSize(aspect, longSide) {
    longSide = [720, 1080, 1440, 1920, 2160].includes(Number(longSide)) ? Number(longSide) : 1080;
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
    if (fx.zoomPunch) out.push(`zoompan=z='if(lt(on,12),1+0.35*on/12,1.35)':d=1:s=${w}x${h}:fps=30`);
    if (fx.shake) {
      out.push(`scale=${Math.round(w * 1.06)}:${Math.round(h * 1.06)}`);
      out.push(`crop=${w}:${h}:'(iw-ow)/2+${Math.round(w * 0.012)}*sin(2*PI*t*9)':'(ih-oh)/2+${Math.round(h * 0.012)}*cos(2*PI*t*11)'`);
    }
    if (fx.rgbSplit) out.push('chromashift=cbh=6:crh=-6:cbv=0:crv=0');
    if (fx.glitch) {
      out.push('chromashift=cbh=10:crh=-10:cbv=4:crv=-4');
      out.push('noise=alls=28:allf=t+u');
      out.push(`scale=${Math.round(w * 1.04)}:${Math.round(h * 1.04)}`);
      out.push(`crop=${w}:${h}:'(iw-ow)/2+${Math.round(w * 0.012)}*sin(2*PI*t*23)':'(ih-oh)/2'`);
    }
    if (fx.filmGrain) out.push('noise=alls=14:allf=t+u');
    if (fx.lightLeak) {
      out.push('colorbalance=rh=0.22:gh=0.08:bh=-0.14:rs=0.10:bs=-0.08');
      out.push('eq=brightness=0.05:saturation=1.12');
    }
    if (GRADE_FILTERS[clip.filter]) out.push(GRADE_FILTERS[clip.filter]);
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
    speed = clamp(num(speed, 1) || 1, 0.1, 4);
    let remaining = speed;
    const parts = [];
    while (remaining > 2.0) { parts.push('atempo=2.0'); remaining /= 2.0; }
    while (remaining < 0.5) { parts.push('atempo=0.5'); remaining /= 0.5; }
    parts.push(`atempo=${remaining.toFixed(4)}`);
    return parts.join(',');
  }

  function drawtextEscape(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/:/g, '\\:')
      .replace(/'/g, '\u2019').replace(/%/g, '\\%')
      .replace(/\[/g, '\\[').replace(/\]/g, '\\]')
      .replace(/,/g, '\\,').replace(/;/g, '\\;')
      .replace(/[\n\r]/g, ' ');
  }

  function srtTimeToSecs(t) {
    const str = String(t).trim().split(/\s+/)[0];
    let m = str.match(/^(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/);
    if (m) return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
    m = str.match(/^(\d{1,3}):(\d{1,2})[,.](\d{1,3})$/);
    if (m) return (+m[1]) * 60 + (+m[2]) + (+m[3].padEnd(3, '0')) / 1000;
    return null;
  }
  function secsToSrtTime(s) {
    s = Math.max(0, s || 0);
    s = Math.round(s * 1000) / 1000;
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    const sec = Math.floor(s % 60), ms = Math.round((s - Math.floor(s)) * 1000);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${p2(h)}:${p2(m)}:${p2(sec)},${String(ms).padStart(3, '0')}`;
  }
  function parseSrt(text) {
    const out = [];
    const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    blocks.forEach((b) => {
      const lines = b.split('\n').filter((l) => l.trim() !== '');
      const ti = lines.findIndex((l) => l.includes('-->'));
      if (ti < 0) return;
      const [a, z] = lines[ti].split('-->');
      const body = lines.slice(ti + 1).join(' ')
        .replace(/<[^>]+>/g, '').trim();
      const start = srtTimeToSecs(a), end = srtTimeToSecs(z);
      if (!body || start === null || end === null || end <= start) return;
      out.push({ start, end, text: body });
    });
    return out.sort((x, y) => x.start - y.start);
  }
  function captionsToSrt(captions) {
    const clean = (captions || []).filter((c) => c && typeof c === 'object' &&
      String(c.text || '').trim() && num(c.end, 0) > num(c.start, 0));
    return clean.map((c, i) =>
      `${i + 1}\n${secsToSrtTime(c.start)} --> ${secsToSrtTime(c.end)}\n${String(c.text).trim()}\n`
    ).join('\n');
  }
  function hexToFfmpegColor(c, fallback) {
    if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) {
      return '0x' + c.slice(1).toUpperCase();
    }
    return fallback || '0xFFFFFF';
  }


  // Repair a project from disk/MCP/hand-editing: arrays of objects, numeric
  // fields, unique nextId, trims clamped to source duration (images capped).
  function sanitizeProject(project) {
    if (!project || typeof project !== 'object') throw new Error('That file is not a Catcap project.');
    const base = newProject();
    Object.keys(base).forEach((k) => { if (project[k] === undefined) project[k] = base[k]; });
    ['media','clips','texts','captions','overlays','markers','graphics','audioTracks'].forEach((k) => {
      project[k] = (Array.isArray(project[k]) ? project[k] : []).filter((x) => x && typeof x === 'object');
    });
    if (!['16:9','9:16','1:1'].includes(project.aspect)) project.aspect = '16:9';
    if (![720,1080,1440,1920,2160].includes(Number(project.exportLongSide))) project.exportLongSide = 1080;
    project.captionStyle = Object.assign(defaultCaptionStyle(),
      (project.captionStyle && typeof project.captionStyle === 'object') ? project.captionStyle : {});
    let maxId = 0;
    [...project.media, ...project.clips, ...project.texts, ...project.captions,
     ...project.overlays, ...project.markers, ...project.graphics, ...project.audioTracks]
      .forEach((x) => { if (Number.isFinite(Number(x.id))) maxId = Math.max(maxId, Number(x.id)); });
    if (!Number.isFinite(Number(project.nextId)) || Number(project.nextId) <= maxId) project.nextId = maxId + 1;
    project.clips.forEach((clip) => {
      const media = mediaById(project, clip.mediaId);
      clip.speed = clamp(num(clip.speed, 1) || 1, 0.1, 4);
      clip.volume = clamp(num(clip.volume, 1), 0, 2);
      clip.trimStart = Math.max(0, num(clip.trimStart, 0));
      clip.trimEnd = Math.max(clip.trimStart + 0.05, num(clip.trimEnd, clip.trimStart + 3));
      if (media && media.kind !== 'image' && Number.isFinite(Number(media.duration)) && media.duration > 0) {
        clip.trimStart = Math.min(clip.trimStart, Math.max(0, media.duration - 0.05));
        clip.trimEnd = Math.min(clip.trimEnd, media.duration);
        if (clip.trimEnd <= clip.trimStart) clip.trimEnd = Math.min(media.duration, clip.trimStart + 0.05);
      }
      if (media && media.kind === 'image') clip.trimEnd = Math.min(clip.trimEnd, clip.trimStart + 60);
      if (!FILTER_PRESETS[clip.filter] && !GRADE_FILTERS[clip.filter]) clip.filter = 'None';
      if (!TRANSITION_NAMES.includes(clip.transitionToNext)) clip.transitionToNext = 'None';
      clip.effects = Object.assign(defaultEffects(),
        (clip.effects && typeof clip.effects === 'object') ? clip.effects : {});
    });
    project.texts.forEach((t) => normalizeText(t));
    project.captions = project.captions.filter((c) => String(c.text || '').trim() && num(c.end,0) > num(c.start,0));
    return project;
  }
  // Shift timed items at/after atTime by delta; items inside a removed
  // range [atTime, atTime-delta) when delta<0 are dropped/trimmed.
  function retimeAfter(project, atTime, delta) {
    if (!delta) return project;
    const shift = (item) => {
      if (delta < 0) {
        const cutEnd = atTime - delta;
        if (item.end <= atTime) return true;
        if (item.start >= cutEnd) { item.start += delta; item.end += delta; return true; }
        if (item.start < atTime && item.end > cutEnd) { item.end += delta; return item.end > item.start; }
        if (item.start < atTime) { item.end = atTime; return item.end > item.start; }
        return false;
      }
      if (item.start >= atTime) { item.start += delta; item.end += delta; }
      else if (item.end > atTime) item.end += delta;
      return true;
    };
    ['captions','texts','graphics','overlays','audioTracks'].forEach((k) => {
      if (Array.isArray(project[k])) project[k] = project[k].filter((it) => it && shift(it));
    });
    if (Array.isArray(project.markers)) {
      project.markers = project.markers.filter((m) => {
        if (!m) return false;
        if (delta < 0 && m.time >= atTime && m.time < atTime - delta) return false;
        if (m.time >= atTime) m.time = Math.max(0, m.time + delta);
        return true;
      });
    }
    return project;
  }

  // Build ffmpeg args (without program name) for exporting project to
  // outputPath. options.fontFile: path or null. Returns {args, graph, total}.
  function buildExport(project, outputPath, options) {
    options = options || {};
    sanitizeProject(project);
    if (!project.clips.length) throw new Error('Timeline is empty. Add at least one clip first.');
    project.clips.forEach((c) => {
      if (clipDuration(c) < 0.05) throw new Error('A clip is too short or has invalid trim. Fix or delete it, then export again.');
    });
    const [w, h] = aspectSize(project.aspect, project.exportLongSide);
    const total = totalDuration(project);
    const args = ['-y', '-v', 'error', '-progress', 'pipe:1', '-nostats'];
    let graph = '';
    const fontPart = options.fontFile
      ? `fontfile='${String(options.fontFile).replace(/:/g, '\\:')}':` : '';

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
      if (media.kind === 'image') throw new Error('Music track needs an audio or video file.');
      if (!media.hasAudio) throw new Error('Music file has no audio track. Choose a file with sound, or remove the music.');
      args.push('-i', media.path);
      musicInput = project.clips.length;
    }
    // Overlay / picture-in-picture inputs after music.
    const trackState = project.trackState || {};
    const overlays = (project.overlays || []).filter((o) => {
      const m = mediaById(project, o.mediaId);
      const st = trackState['V' + (o.track || 2)] || {};
      return m && m.kind !== 'audio' && num(o.start, 0) < total && !st.hidden;
    }).sort((a, b) => (a.track || 2) - (b.track || 2));
    let nextInput = project.clips.length + (musicInput >= 0 ? 1 : 0);
    overlays.forEach((ov) => {
      const media = mediaById(project, ov.mediaId);
      if (media.kind === 'image') {
        args.push('-loop', '1', '-t', f3(Math.max(0.1, (ov.end - ov.start) || 3)));
      }
      args.push('-i', media.path);
      ov._input = nextInput++;
    });

    const audioTracks = (project.audioTracks || []).filter((a) => {
      const m = mediaById(project, a.mediaId);
      if (m && m.kind !== 'image' && !m.hasAudio) throw new Error('An audio track file has no audio track. Remove it or relink it to a file with sound.');
      const st = trackState['A' + (a.track || 2)] || {};
      return m && m.kind !== 'image' && num(a.start, 0) < total && !st.muted && !a.muted;
    });
    audioTracks.forEach((a) => { args.push('-i', mediaById(project, a.mediaId).path); a._input = nextInput++; });

    project.clips.forEach((clip, i) => {
      const media = mediaById(project, clip.mediaId);
      const eq = combinedEq(clip);
      const fx = clip.effects || {};
      const dur = clipDuration(clip);
      const speed = clamp(clip.speed || 1, 0.1, 4);
      // Base chain: trim -> speed -> fit -> grade/effects.
      let head;
      if (media.kind === 'audio') {
        head = `color=c=black:s=${w}x${h}:r=30:d=${f3(dur)},setpts=PTS-STARTPTS`;
        graph += `${head},fps=30,setsar=1,format=yuv420p[v${i}];\n`;
        const fadesA = audioFadeFilters(clip.audioFadeIn, clip.audioFadeOut, dur);
        const atA = clip.audioTools || {};
        const atPartA = [atA.noiseReduce ? 'afftdn=nf=-25' : '', atA.voiceEnhance ? 'highpass=f=90,acompressor=threshold=-18dB:ratio=3:attack=5:release=120,equalizer=f=3000:t=q:w=1:g=3' : '', atA.normalize ? 'loudnorm=I=-16:TP=-1.5:LRA=11' : ''].filter(Boolean);
        graph += `[${i}:a]atrim=start=${f3(Math.max(0, num(clip.trimStart,0)))}:end=${f3(num(clip.trimEnd,0))},asetpts=PTS-STARTPTS,${atempoChain(speed)},volume=${clamp(num(clip.volume,1),0,2).toFixed(3)}${atPartA.length ? ',' + atPartA.join(',') : ''}${fadesA.length ? ',' + fadesA.join(',') : ''},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}];\n`;
        return;
      }
      if (fx.freeze && media.kind !== 'image') {
        // Hold the frame at trimStart for the whole clip duration.
        head = `[${i}:v]trim=start=${f3(clip.trimStart)}:end=${f3(clip.trimStart + 0.05)},` +
          `setpts=PTS-STARTPTS,fps=30,loop=loop=-1:size=2:start=0,` +
          `trim=duration=${f3(dur)},setpts=PTS-STARTPTS`;
      } else {
        head = `[${i}:v]trim=start=${f3(clip.trimStart)}:end=${f3(clip.trimEnd)},` +
          `setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`;
        if (fx.smoothSlow && speed < 0.99 && media.kind === 'video') {
          head += `,minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`;
        }
        if (fx.reverse && media.kind === 'video') head += ',reverse';
      }
      // Auto-reframe crop presets fill the frame (honest crop, no face
      // tracking); Fit letterboxes as before.
      const cropX = clip.reframe === 'Left' ? '0'
        : clip.reframe === 'Right' ? 'iw-ow' : '(iw-ow)/2';
      const fit = (clip.reframe && clip.reframe !== 'Fit')
        ? `scale=${w}:${h}:force_original_aspect_ratio=increase,` +
          `crop=${w}:${h}:${cropX}:(ih-oh)/2,setsar=1`
        : `scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
          `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
      const lutPart = clip.lutPath
        ? `,lut3d=file='${String(clip.lutPath).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, '\u2019')}'`
        : '';
      const grade = `eq=brightness=${eq.brightness.toFixed(3)}:contrast=${eq.contrast.toFixed(3)}:saturation=${eq.saturation.toFixed(3)}` +
        (Math.abs(eq.hue) > 0.01 ? `,hue=h=${eq.hue.toFixed(1)}` : '') +
        (clip.filter === 'Vintage' ? ',vignette=PI/5' : '');
      const fxChain = effectFilters(clip, w, h).join(',');
      const tail = `fps=30,settb=AVTB,format=yuv420p[v${i}];\n`;

      if (fx.bgBlur) {
        // Blurred-fill background (classic 9:16 look) instead of black bars.
        graph += `${head},fps=30,split=2[bg${i}][fg${i}];\n` +
          `[bg${i}]scale=${w}:${h}:force_original_aspect_ratio=increase,` +
          `crop=${w}:${h},gblur=sigma=28,eq=brightness=-0.06[bgb${i}];\n` +
          `[fg${i}]${fit},${grade}${fxChain ? ',' + fxChain : ''}${lutPart}[fgb${i}];\n` +
          `[bgb${i}][fgb${i}]overlay=(W-w)/2:(H-h)/2,${tail}`;
      } else if (fx.chromaKey) {
        const key = hexToFfmpegColor(fx.chromaColor, '0x00FF00');
        graph += `color=c=black:s=${w}x${h}:r=30:d=${f3(dur)}[ckbg${i}];\n` +
          `${head},fps=30,${fit},${grade}${fxChain ? ',' + fxChain : ''}${lutPart},` +
          `format=yuva420p,chromakey=${key}:0.18:0.08[ckfg${i}];\n` +
          `[ckbg${i}][ckfg${i}]overlay=0:0:shortest=1,${tail}`;
      } else {
        graph += `${head},fps=30,${fit},${grade}` +
          (fxChain ? ',' + fxChain : '') + lutPart + `,${tail}`;
      }

      const at = clip.audioTools || {};
      const audioToolFilters = [
        at.noiseReduce ? 'afftdn=nf=-25' : '',
        at.voiceEnhance ? 'highpass=f=90,acompressor=threshold=-18dB:ratio=3:attack=5:release=120,equalizer=f=3000:t=q:w=1:g=3' : '',
        at.normalize ? 'loudnorm=I=-16:TP=-1.5:LRA=11' : '',
      ].filter(Boolean);
      const audioToolPart = audioToolFilters.length
        ? ',' + audioToolFilters.join(',') : '';
      const fades = audioFadeFilters(clip.audioFadeIn, clip.audioFadeOut, dur);
      const fadePart = fades.length ? ',' + fades.join(',') : '';
      if (media.hasAudio && media.kind === 'video' && !fx.freeze) {
        graph += `[${i}:a]atrim=start=${f3(clip.trimStart)}:end=${f3(clip.trimEnd)},` +
          `asetpts=PTS-STARTPTS${fx.reverse ? ',areverse' : ''},${atempoChain(speed)},volume=${clamp(num(clip.volume, 1), 0, 2).toFixed(3)}${audioToolPart}${fadePart},` +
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
    // Overlay / PiP track composited over the main timeline.
    overlays.forEach((ov, j) => {
      const media = mediaById(project, ov.mediaId);
      const scaleW = Math.max(64, Math.round(w * clamp(ov.scale || 0.32, 0.08, 1)));
      const start = Math.max(0, ov.start || 0);
      const end = Math.min(total, Math.max(start + 0.1, num(ov.end, start + 3)));
      const posMap = {
        'BottomRight': `W-w-${Math.round(w * 0.03)}:H-h-${Math.round(h * 0.04)}`,
        'BottomLeft': `${Math.round(w * 0.03)}:H-h-${Math.round(h * 0.04)}`,
        'TopRight': `W-w-${Math.round(w * 0.03)}:${Math.round(h * 0.04)}`,
        'TopLeft': `${Math.round(w * 0.03)}:${Math.round(h * 0.04)}`,
        'Center': '(W-w)/2:(H-h)/2',
      };
      const xy = overlayXY(ov);
      const pos = (ov.x != null || ov.y != null || ov.position === 'Custom')
        ? `W*${xy.x.toFixed(3)}-w/2:H*${xy.y.toFixed(3)}-h/2`
        : (posMap[ov.position] || posMap.BottomRight);
      const ovFx = ov.chromaKey
        ? `,format=yuva420p,chromakey=${hexToFfmpegColor(ov.chromaColor, '0x00FF00')}:0.18:0.08`
        : (ov.kf ? ',format=yuva420p' : '');
      // Keyframes-lite: linear scale + opacity between start and end.
      let scalePart = `scale=${scaleW}:-2`;
      let alphaPart = '';
      if (ov.kf) {
        const kf = ov.kf;
        const ramp = (a, b) => `(${Number(a).toFixed(3)}+(${Number(b).toFixed(3)}-${Number(a).toFixed(3)})*min(1\\,max(0\\,on/${Math.max(1, Math.round(30 * (end - start)))})))`;
        const padW = Math.max(32, Math.round(w * Math.max(kf.scaleFrom ?? 0, kf.scaleTo ?? ov.scale ?? 0.32)) & ~1);
        const padH = Math.max(32, Math.round(padW * 9 / 16) & ~1);
        // Animated scale via zoompan inside a fixed-size overlay canvas
        // (mid-stream frame resizing is not allowed in a filter graph).
        const zFrom = Math.max(0.1, (kf.scaleFrom ?? ov.scale ?? 0.32) /
          Math.max(0.01, kf.scaleTo ?? ov.scale ?? 0.32));
        scalePart = `scale=${padW}:${padH},format=yuva420p,` +
          `zoompan=z='${ramp(zFrom, 1)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${padW}x${padH}:fps=30`;
        // Opacity keyframe via alpha fade across the overlay span.
        const oFrom = kf.opacityFrom ?? 1, oTo = kf.opacityTo ?? 1;
        alphaPart = oTo >= oFrom
          ? `,fade=t=in:st=${f3(start)}:d=${f3(end - start)}:alpha=1`
          : `,fade=t=out:st=${f3(start)}:d=${f3(end - start)}:alpha=1`;
      }
      const trimPart = media.kind === 'image'
        ? `trim=duration=${f3(end - start)},setpts=PTS-STARTPTS+${f3(start)}/TB`
        : `trim=start=${f3(ov.trimStart || 0)}:end=${f3((ov.trimStart || 0) + (end - start))},` +
          `setpts=PTS-STARTPTS+${f3(start)}/TB`;
      graph += `[${ov._input}:v]${trimPart},fps=30,${scalePart}${ovFx}${alphaPart}[ov${j}];\n` +
        `[${vLabel}][ov${j}]overlay=${pos}:enable='between(t,${f3(start)},${f3(end)})'[vov${j}];\n`;
      vLabel = `vov${j}`;
      delete ov._input;
    });

    // Text overlays with animation presets. Export approximations:
    // Fade = alpha ramp, Pop = fontsize ramp, SlideUp = y ramp,
    // Typewriter = one drawtext per character appearing in sequence.
    (project.texts || []).forEach((rawText, j) => {
      const text = normalizeText(Object.assign({}, rawText));
      if (!String(text.text).trim()) return;
      let fontsize = Math.round(h * text.size);
      if (String(text.text).length * fontsize * 0.58 > w * 0.92) fontsize = Math.max(14, Math.floor(w * 0.92 / (String(text.text).length * 0.58)));
      const yBase = `h*${text.y.toFixed(3)}-text_h/2`;
      const xBase = `w*${text.x.toFixed(3)}-text_w/2`;
      const color = hexToFfmpegColor(
        typeof text.color === 'string' ? text.color : '#ffffff');
      const start = Math.max(0, text.start || 0);
      const end = Math.max(start + 0.1, text.end || start + 3);
      const anim = text.animation || 'None';
      const common = `fontcolor=${color}:borderw=2:bordercolor=black@0.6:` +
        `box=1:boxcolor=black@0.35:boxborderw=14`;
      if (anim === 'Typewriter' && String(text.text).length > 1) {
        const chars = [...String(text.text)];
        const step = Math.min(0.09, (end - start) / Math.max(1, chars.length));
        const charW = fontsize * 0.62;
        const x0 = Math.max(0, w * text.x - chars.length * charW / 2);
        chars.forEach((ch, k) => {
          const out = `vt${j}_${k}`;
          if (ch === ' ') return;
          graph += `[${vLabel}]drawtext=expansion=none:${fontPart}text='${drawtextEscape(ch)}':` +
            `fontsize=${fontsize}:${common}:x=${Math.round(x0 + k * charW)}:y=${yBase}:` +
            `enable='between(t,${f3(start + k * step)},${f3(end)})'[${out}];\n`;
          vLabel = out;
        });
        return;
      }
      let sizeExpr = String(fontsize);
      let yExpr = yBase;
      let alphaPart = '';
      if (anim === 'Fade') {
        alphaPart = `:alpha='if(lt(t,${f3(start + 0.4)}),(t-${f3(start)})/0.4,` +
          `if(gt(t,${f3(end - 0.4)}),(${f3(end)}-t)/0.4,1))'`;
      } else if (anim === 'Pop') {
        sizeExpr = `'${fontsize}*(0.4+0.6*min(1,(t-${f3(start)})/0.35))'`;
      } else if (anim === 'SlideUp') {
        yExpr = `'(${yBase})+${Math.round(h * 0.08)}*max(0,1-(t-${f3(start)})/0.45)'`;
      }
      const out = `vt${j}`;
      graph += `[${vLabel}]drawtext=expansion=none:${fontPart}text='${drawtextEscape(text.text)}':` +
        `fontsize=${sizeExpr}:${common}${alphaPart}:x=${xBase}:y=${yExpr}:` +
        `enable='between(t,${f3(start)},${f3(end)})'[${out}];\n`;
      vLabel = out;
    });

    // Captions burned in with the project caption style. Presets add
    // karaoke word-highlight, typewriter reveal, glow and uppercase.
    const capStyle = Object.assign(defaultCaptionStyle(), project.captionStyle || {});
    (project.captions || []).filter((c) => Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)) && c.end > c.start).forEach((cap, j) => {
      let fontsize = Math.round(h * clamp(capStyle.size || 0.055, 0.025, 0.12));
      const capTextLen = String(cap.text || '').length;
      if (capTextLen * fontsize * 0.58 > w * 0.92) fontsize = Math.max(14, Math.floor(w * 0.92 / (capTextLen * 0.58)));
      const y = capStyle.position === 'Top' ? 'h*0.06'
        : capStyle.position === 'Center' ? '(h-text_h)/2' : 'h-text_h-h*0.07';
      const boxAlpha = clamp(capStyle.boxOpacity ?? 0.55, 0, 1).toFixed(2);
      const border = Math.round(capStyle.border ?? 2);
      const glow = capStyle.glow
        ? `:shadowcolor=${hexToFfmpegColor(capStyle.color)}@0.9:shadowx=0:shadowy=0` : '';
      const base = `fontsize=${fontsize}:borderw=${border}:bordercolor=black@0.75` +
        `:box=${boxAlpha > 0.01 ? 1 : 0}` +
        `:boxcolor=${hexToFfmpegColor(capStyle.boxColor, '0x000000')}@${boxAlpha}:boxborderw=16${glow}`;
      let text = String(cap.text || '');
      if (capStyle.uppercase) text = text.toUpperCase();
      const words = text.split(/\s+/).filter(Boolean);
      if ((capStyle.karaoke || capStyle.wordHighlight) && words.length > 1) {
        // One drawtext per word-step: full line, current word highlighted
        // by drawing the line in base color then the active word over it
        // at its estimated x offset.
        const per = (cap.end - cap.start) / words.length;
        const charW = fontsize * 0.58;
        const lineW = text.length * charW;
        const x0 = Math.max(8, (w - lineW) / 2);
        let cursor = 0;
        words.forEach((word, k) => {
          const a = cap.start + k * per, b = cap.start + (k + 1) * per;
          const out = `vcap${j}_${k}`;
          graph += `[${vLabel}]drawtext=expansion=none:${fontPart}text='${drawtextEscape(text)}':` +
            `${base}:fontcolor=${hexToFfmpegColor(capStyle.color)}:` +
            `x=${Math.round(x0)}:y=${y}:enable='between(t,${f3(a)},${f3(b)})',` +
            `drawtext=expansion=none:${fontPart}text='${drawtextEscape(word)}':` +
            `${base}:fontcolor=${hexToFfmpegColor(capStyle.highlightColor)}:` +
            `x=${Math.round(x0 + cursor * charW)}:y=${y}:` +
            `enable='between(t,${f3(a)},${f3(b)})'[${out}];\n`;
          vLabel = out;
          cursor += word.length + 1;
        });
        return;
      }
      if (capStyle.typewriter && text.length > 2) {
        const steps = Math.min(24, text.length);
        for (let k = 1; k <= steps; k++) {
          const chars = Math.ceil(text.length * k / steps);
          const a = cap.start + (cap.end - cap.start) * (k - 1) / steps;
          const b = k === steps ? cap.end
            : cap.start + (cap.end - cap.start) * k / steps;
          const out = `vcap${j}_${k}`;
          graph += `[${vLabel}]drawtext=expansion=none:${fontPart}text='${drawtextEscape(text.slice(0, chars))}':` +
            `${base}:fontcolor=${hexToFfmpegColor(capStyle.color)}:` +
            `x=(w-text_w)/2:y=${y}:enable='between(t,${f3(a)},${f3(b)})'[${out}];\n`;
          vLabel = out;
        }
        return;
      }
      const out = `vcap${j}`;
      graph += `[${vLabel}]drawtext=expansion=none:${fontPart}text='${drawtextEscape(text)}':` +
        `${base}:fontcolor=${hexToFfmpegColor(capStyle.color)}:` +
        `x=(w-text_w)/2:y=${y}:` +
        `enable='between(t,${f3(cap.start)},${f3(cap.end)})'[${out}];\n`;
      vLabel = out;
    });

    // Graphic overlays: original drawn badges/bars (no emoji, no assets).
    (project.graphics || []).forEach((g, j) => {
      const out = `vgfx${j}`;
      const gs = Math.max(0, g.start || 0);
      const ge = Math.max(gs + 0.1, g.end || gs + 3);
      const en = `enable='between(t,${f3(gs)},${f3(ge)})'`;
      const label = drawtextEscape(g.text || '');
      let chain;
      if (g.kind === 'subscribe') {
        chain = `drawbox=x=iw*0.36:y=ih*0.84:w=iw*0.28:h=ih*0.075:color=0xE62117@0.95:t=fill:${en},` +
          `drawtext=expansion=none:${fontPart}text='${label || 'SUBSCRIBE'}':fontsize=${Math.round(h * 0.038)}:fontcolor=white:x=(w-text_w)/2:y=h*0.84+(h*0.075-text_h)/2:${en}`;
      } else if (g.kind === 'lowerThird') {
        chain = `drawbox=x=iw*0.05:y=ih*0.78:w=iw*0.52:h=ih*0.11:color=black@0.62:t=fill:${en},` +
          `drawbox=x=iw*0.05:y=ih*0.78:w=iw*0.012:h=ih*0.11:color=0xFF8C42@1:t=fill:${en},` +
          `drawtext=expansion=none:${fontPart}text='${label}':fontsize=${Math.round(h * 0.045)}:fontcolor=white:x=w*0.085:y=h*0.78+(h*0.11-text_h)/2:${en}`;
      } else if (g.kind === 'circle') {
        chain = `drawbox=x=iw*0.38:y=ih*0.30:w=iw*0.24:h=ih*0.34:color=0xFFB020@0.95:t=${Math.max(3, Math.round(h * 0.008))}:${en}`;
      } else { // arrow
        chain = `drawtext=expansion=none:${fontPart}text='---->':fontsize=${Math.round(h * 0.09)}:fontcolor=0xFFB020:borderw=2:bordercolor=black@0.6:x=w*0.62:y=h*0.72:${en}` +
          (label ? `,drawtext=expansion=none:${fontPart}text='${label}':fontsize=${Math.round(h * 0.04)}:fontcolor=white:x=w*0.62:y=h*0.83:${en}` : '');
      }
      graph += `[${vLabel}]${chain}[${out}];\n`;
      vLabel = out;
    });

    let aLabel = 'acat';
    if (musicInput >= 0) {
      const fades = audioFadeFilters(project.musicFadeIn, project.musicFadeOut, total);
      const fadePart = fades.length ? ',' + fades.join(',') : '';
      graph += `[${musicInput}:a]atrim=0:${f3(total)},asetpts=PTS-STARTPTS,` +
        `volume=${clamp(num(project.musicVolume, 0.5), 0, 2).toFixed(3)}${fadePart},aresample=48000,` +
        `aformat=sample_fmts=fltp:channel_layouts=stereo[mus];\n` +
        (project.musicDucking
          ? `[acat]asplit=2[acatmain][acatside];\n` +
            `[mus][acatside]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=350[musduck];\n` +
            `[acatmain][musduck]amix=inputs=2:duration=first:dropout_transition=0,volume=1.0[aout];\n`
          : `[acat][mus]amix=inputs=2:duration=first:dropout_transition=0,volume=1.0[aout];\n`);
      aLabel = 'aout';
    }

    if (audioTracks.length) {
      const labels = [`[${aLabel}]`];
      audioTracks.forEach((a, j) => {
        const start = Math.max(0, num(a.start, 0));
        const durA = Math.min(total - start, Math.max(0.1, num(a.end, start + 3) - start));
        const delayMs = Math.round(start * 1000);
        graph += `[${a._input}:a]atrim=start=${f3(Math.max(0, num(a.trimStart, 0)))}:end=${f3(Math.max(0, num(a.trimStart, 0)) + durA)},asetpts=PTS-STARTPTS,` +
          `volume=${clamp(num(a.volume, 0.8), 0, 2).toFixed(3)},adelay=${delayMs}|${delayMs},` +
          `atrim=0:${f3(total)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[atrack${j}];\n`;
        labels.push(`[atrack${j}]`);
        delete a._input;
      });
      graph += `${labels.join('')}amix=inputs=${labels.length}:duration=first:dropout_transition=0,volume=1.0[amixed];\n`;
      aLabel = 'amixed';
    }

    if (options.format === 'gif') {
      graph += `[${aLabel}]anullsink;\n[${vLabel}]fps=12,scale='min(640,iw)':-2:flags=lanczos,split[gs0][gs1];\n` +
        `[gs0]palettegen=max_colors=128[gpal];\n[gs1][gpal]paletteuse=dither=bayer[gifout];\n`;
      args.push('-filter_complex', graph, '-map', '[gifout]',
        '-loop', '0', outputPath);
    } else {
      args.push('-filter_complex', graph,
        '-map', `[${vLabel}]`, '-map', `[${aLabel}]`,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
        '-pix_fmt', 'yuv420p', '-r', '30',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
        outputPath);
    }
    return { args, graph, total };
  }

  function fmtTime(secs) {
    if (!isFinite(secs) || secs < 0) secs = 0;
    const totalTenths = Math.round(secs * 10);
    const m = Math.floor(totalTenths / 600);
    const s = (totalTenths - m * 600) / 10;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  }

  const api = {
    FILTER_PRESETS, GRADE_FILTERS, XFADE_NAMES, TRANSITION_NAMES, TRANSITION_LABELS,
    TEXT_ANIMATIONS, EFFECT_NAMES, clamp, defaultEffects,
    defaultCaptionStyle, newClip, newProject,
    mediaById, clipDuration, effectiveTransition, totalDuration, clipStarts,
    locate, splitAt, aspectSize, TEXT_POSITIONS, textXY, normalizeText,
    shouldShowWhatsNew, overlayXY, combinedEq, effectFilters, audioFadeFilters,
    atempoChain, drawtextEscape, buildExport, fmtTime,
    parseSrt, captionsToSrt, sanitizeProject, retimeAfter, srtTimeToSecs, secsToSrtTime, hexToFfmpegColor,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
