// Catcap v0.5 creator features: pure logic (silence math, speed ramps,
// templates, markers/chapters, beat detection, keyframe interpolation).
// Runs in renderer, main, MCP and tests. Original code.
(function (global) {
  'use strict';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---- silence removal ----
  // Parse ffmpeg silencedetect stderr into [{start,end}] (source seconds).
  function parseSilencedetect(text, duration) {
    const out = [];
    let start = null;
    String(text || '').split('\n').forEach((line) => {
      let m = line.match(/silence_start:\s*([\d.]+)/);
      if (m) start = parseFloat(m[1]);
      m = line.match(/silence_end:\s*([\d.]+)/);
      if (m && start !== null) {
        out.push({ start, end: parseFloat(m[1]) });
        start = null;
      }
    });
    if (start !== null && duration) out.push({ start, end: duration });
    return out.filter((s) => s.end > s.start);
  }
  // Ranges to KEEP after removing silences inside [rangeStart, rangeEnd],
  // with a small pad kept around speech and tiny keeps merged away.
  function keepRanges(silences, rangeStart, rangeEnd, pad, minKeep) {
    pad = pad == null ? 0.08 : pad;
    minKeep = minKeep == null ? 0.25 : minKeep;
    const cuts = (silences || [])
      .map((s) => ({ start: Math.max(rangeStart, s.start + pad),
                     end: Math.min(rangeEnd, s.end - pad) }))
      .filter((s) => s.end > s.start)
      .sort((a, b) => a.start - b.start);
    const keeps = [];
    let cursor = rangeStart;
    cuts.forEach((c) => {
      if (c.start > cursor) keeps.push({ start: cursor, end: c.start });
      cursor = Math.max(cursor, c.end);
    });
    if (cursor < rangeEnd) keeps.push({ start: cursor, end: rangeEnd });
    const filtered = keeps.filter((k) => k.end - k.start >= minKeep);
    return filtered;
  }
  function modelRef(m){ if(m) return m; if(typeof module!=='undefined'){try{return require('./model');}catch(_){}} return global.CatcapModel||null; }
  function retimeAround(project, clipIndex, oldDur, newDur, m){
    const model=modelRef(m); if(!model||!model.clipStarts||!model.retimeAfter) return;
    const starts=model.clipStarts(project); const at=starts[clipIndex]+oldDur;
    model.retimeAfter(project, at, newDur-oldDur);
  }
  // Replace clip at index with kept-range clones. Returns count added.
  function applySilenceRemoval(project, clipIndex, silences) {
    const clip = project.clips[clipIndex];
    if (!clip) return 0;
    const keeps = keepRanges(silences, clip.trimStart, clip.trimEnd);
    if (!keeps.length) return 0;
    if (keeps.length <= 1 &&
        Math.abs(keeps[0].start - clip.trimStart) < 0.01 &&
        Math.abs(keeps[0].end - clip.trimEnd) < 0.01) return 0;
    const clones = keeps.map((k, i) => {
      const c = JSON.parse(JSON.stringify(clip));
      c.id = i === 0 ? clip.id : project.nextId++;
      c.trimStart = k.start; c.trimEnd = k.end;
      if (i < keeps.length - 1) c.transitionToNext = 'None';
      if (i > 0) c.audioFadeIn = 0;
      if (i < keeps.length - 1) c.audioFadeOut = 0;
      return c;
    });
    const m=modelRef(); const oldDur=m?m.clipDuration(clip):0;
    project.clips.splice(clipIndex, 1, ...clones);
    if(m){const nd=clones.reduce((a,c)=>a+m.clipDuration(c),0); retimeAround(project,clipIndex,oldDur,nd,m);}
    return clones.length;
  }

  // ---- speed ramping presets (stepped segments, export-exact) ----
  const RAMP_PRESETS = {
    RampIn: [0.5, 1, 1.75],      // slow start, fast finish
    RampOut: [1.75, 1, 0.5],     // fast start, slow finish
    SlowMiddle: [1.5, 0.45, 1.5],// punch in, slow-mo middle, punch out
    FastMiddle: [0.6, 2, 0.6],
  };
  function applySpeedRamp(project, clipIndex, preset) {
    const speeds = RAMP_PRESETS[preset];
    const clip = project.clips[clipIndex];
    if (!speeds || !clip) return 0;
    const span = clip.trimEnd - clip.trimStart;
    if (span < 0.9) return 0;
    const clones = speeds.map((speed, i) => {
      const c = JSON.parse(JSON.stringify(clip));
      c.id = i === 0 ? clip.id : project.nextId++;
      c.trimStart = clip.trimStart + span * i / speeds.length;
      c.trimEnd = clip.trimStart + span * (i + 1) / speeds.length;
      c.speed = speed;
      if (i < speeds.length - 1) c.transitionToNext = 'None';
      return c;
    });
    const m=modelRef(); const oldDur=m?m.clipDuration(clip):0;
    project.clips.splice(clipIndex, 1, ...clones);
    if(m){const nd=clones.reduce((a,c)=>a+m.clipDuration(c),0); retimeAround(project,clipIndex,oldDur,nd,m);}
    return clones.length;
  }

  // ---- markers + chapters ----
  function fmtChapterTime(secs) {
    secs = Math.max(0, Math.floor(secs || 0));
    const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60);
    const s = secs % 60, p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }
  function chaptersText(markers) {
    const sorted = [...(markers || [])]
      .filter((m) => m.kind !== 'beat' && Number.isFinite(Number(m.time)))
      .sort((a, b) => a.time - b.time);
    if (!sorted.length || sorted[0].time > 0.5) {
      sorted.unshift({ time: 0, label: 'Intro' });
    }
    const seen=new Set();
    return sorted.filter((m)=>{const t=fmtChapterTime(Math.max(0,m.time));if(seen.has(t))return false;seen.add(t);return true;})
      .map((m) => `${fmtChapterTime(Math.max(0,m.time))} ${String(m.label||'Chapter').replace(/[\r\n]+/g,' ').trim()||'Chapter'}`).join('\n');
  }

  // ---- beat detection from mono PCM (Float32Array or number[]) ----
  // Energy-onset peaks: short-window RMS, peak when energy jumps.
  function detectBeats(samples, sampleRate, opts) {
    opts = opts || {}; if (!samples || !Number.isFinite(sampleRate) || sampleRate <= 0) return [];
    const hop = Math.floor(sampleRate * 0.02); // 20ms
    const energies = [];
    for (let i = 0; i + hop <= samples.length; i += hop) {
      let sum = 0;
      for (let j = i; j < i + hop; j++) sum += samples[j] * samples[j];
      energies.push(Math.sqrt(sum / hop));
    }
    if (energies.length < 10) return [];
    const mean = energies.reduce((a, b) => a + b, 0) / energies.length;
    const threshold = Math.max(mean * (opts.sensitivity || 1.6), 0.02);
    const minGap = Math.floor((opts.minGap || 0.28) / 0.02);
    const beats = [];
    let last = -minGap;
    for (let i = 2; i < energies.length - 1; i++) {
      const onset = energies[i] - energies[i - 2];
      if (energies[i] > threshold && onset > threshold * 0.45 &&
          energies[i] >= energies[i - 1] && i - last >= minGap) {
        beats.push(Math.round(i * 0.02 * 100) / 100);
        last = i;
      }
    }
    return beats;
  }

  // ---- keyframes-lite interpolation ----
  function kfValue(from, to, start, end, t) {
    if (end <= start) return to;
    const f = clamp((t - start) / (end - start), 0, 1);
    return from + (to - from) * f;
  }
  // FFmpeg expression for a linear ramp between start..end (t = seconds).
  function kfExpr(from, to, start, end) {
    const f = (v) => Number(v).toFixed(4);
    return `(${f(from)}+(${f(to)}-${f(from)})*` +
      `clip((t-${f(start)})/${f(Math.max(0.01, end - start))},0,1))`;
  }

  // ---- templates ----
  const TEMPLATES = {
    ShortsHook: { name: 'Shorts hook (9:16)', aspect: '9:16',
      texts: [{ text: 'STOP SCROLLING', start: 0, end: 2.5, position: 'Top',
                size: 0.09, color: '#ffb020', animation: 'Pop' },
              { text: 'watch till the end', start: 2.5, end: 6,
                position: 'Bottom', size: 0.055, color: '#ffffff',
                animation: 'Fade' }],
      graphics: [{ kind: 'subscribe', text: 'SUBSCRIBE', start: 4, end: 8 }],
      markers: [{ time: 0, label: 'Hook' }, { time: 2.5, label: 'Main' }] },
    ProductAd: { name: 'Product ad (1:1)', aspect: '1:1',
      texts: [{ text: 'Meet the upgrade', start: 0, end: 3, position: 'Top',
                size: 0.07, color: '#ffffff', animation: 'SlideUp' },
              { text: 'Link in bio', start: 3, end: 7, position: 'Bottom',
                size: 0.06, color: '#2ec4b6', animation: 'Fade' }],
      graphics: [{ kind: 'lowerThird', text: 'Your product name', start: 0.5, end: 4 },
                 { kind: 'arrow', text: '', start: 3, end: 7 }],
      markers: [{ time: 0, label: 'Intro' }, { time: 3, label: 'Offer' }] },
    TravelMontage: { name: 'Travel montage (16:9)', aspect: '16:9',
      texts: [{ text: 'Somewhere beautiful', start: 0, end: 4,
                position: 'Center', size: 0.08, color: '#ffffff',
                animation: 'Fade' }],
      graphics: [{ kind: 'lowerThird', text: 'Day 1', start: 4, end: 8 }],
      markers: [{ time: 0, label: 'Arrival' }, { time: 4, label: 'Exploring' }] },
    PodcastClip: { name: 'Podcast clip (9:16 + captions)', aspect: '9:16',
      texts: [{ text: 'PODCAST', start: 0, end: 3, position: 'Top',
                size: 0.07, color: '#ffb020', animation: 'Pop' }],
      graphics: [{ kind: 'lowerThird', text: 'Guest name', start: 0.5, end: 5 }],
      markers: [{ time: 0, label: 'Cold open' }, { time: 3, label: 'Story' }],
      captionHint: true },
  };
  function applyTemplate(project, key) {
    const tpl = TEMPLATES[key];
    if (!tpl) return false;
    project.aspect = tpl.aspect;
    tpl.texts.filter((t) => !(project.texts || []).some((x) => x.text === t.text && x.start === t.start)).forEach((t) => project.texts.push(
      Object.assign({ id: project.nextId++ }, JSON.parse(JSON.stringify(t)))));
    project.graphics = project.graphics || [];
    (tpl.graphics || []).filter((g)=>!project.graphics.some((x)=>x.kind===g.kind&&x.start===g.start&&x.text===g.text)).forEach((g) => project.graphics.push(
      Object.assign({ id: project.nextId++ }, JSON.parse(JSON.stringify(g)))));
    project.markers = project.markers || [];
    (tpl.markers || []).filter((m)=>!project.markers.some((x)=>x.time===m.time&&x.label===m.label)).forEach((m) => project.markers.push(
      Object.assign({ id: project.nextId++, kind: 'chapter' }, m)));
    return true;
  }


  // ---- viral caption style presets (original names) ----
  const CAPTION_PRESETS = {
    BoldPop: { size: 0.075, color: '#ffffff', highlightColor: '#ffb020',
      boxColor: '#000000', boxOpacity: 0, position: 'Bottom',
      wordHighlight: true, karaoke: false, border: 5, uppercase: true },
    KaraokeHighlight: { size: 0.065, color: '#ffffff',
      highlightColor: '#2ec4b6', boxColor: '#000000', boxOpacity: 0.45,
      position: 'Bottom', wordHighlight: true, karaoke: true, border: 3 },
    MinimalClean: { size: 0.045, color: '#ffffff', highlightColor: '#ffffff',
      boxColor: '#000000', boxOpacity: 0.35, position: 'Bottom',
      wordHighlight: false, karaoke: false, border: 1 },
    NeonGlow: { size: 0.065, color: '#39ffdc', highlightColor: '#ff5ce1',
      boxColor: '#000000', boxOpacity: 0, position: 'Bottom',
      wordHighlight: true, karaoke: false, border: 2, glow: true },
    TypewriterCaption: { size: 0.055, color: '#ffe9a8',
      highlightColor: '#ffb020', boxColor: '#000000', boxOpacity: 0.55,
      position: 'Bottom', wordHighlight: false, karaoke: false,
      border: 2, typewriter: true },
  };

  // ---- filler-word removal from caption cues ----
  const FILLER_WORDS = ['um', 'uh', 'umm', 'uhh', 'erm', 'hmm', 'like',
    'you know', 'basically', 'actually'];
  function findFillers(captions) {
    const found = [];
    (captions || []).forEach((cap) => {
      const words = String(cap.text || '').split(/\s+/).filter(Boolean);
      if (!words.length) return;
      const per = (cap.end - cap.start) / words.length;
      words.forEach((word, i) => {
        const clean = word.toLowerCase().replace(/[^a-z]/g, '');
        const repeated = i > 0 &&
          words[i - 1].toLowerCase().replace(/[^a-z]/g, '') === clean &&
          clean.length > 1;
        if (FILLER_WORDS.includes(clean) || repeated) {
          found.push({ word, start: cap.start + i * per,
                       end: cap.start + (i + 1) * per,
                       reason: repeated ? 'repeated' : 'filler' });
        }
      });
    });
    return found;
  }
  // Cut timeline ranges out of the clip list (source-trim aware).
  // model: {clipDuration, clipStarts} injected to avoid a cycle.
  function cutTimelineRanges(project, ranges, model) {
    if (!ranges.length) return 0;
    const starts = model.clipStarts(project);
    const newClips = [];
    let cut = 0;
    project.clips.forEach((clip, i) => {
      const cStart = starts[i];
      const cEnd = cStart + model.clipDuration(clip);
      const keeps = keepRanges(ranges, cStart, cEnd, 0, 0.12);
      keeps.forEach((k, j) => {
        const c = JSON.parse(JSON.stringify(clip));
        c.id = j === 0 ? clip.id : project.nextId++;
        c.trimStart = clip.trimStart + (k.start - cStart) * clip.speed;
        c.trimEnd = clip.trimStart + (k.end - cStart) * clip.speed;
        if (j < keeps.length - 1) c.transitionToNext = 'None';
        newClips.push(c);
      });
      if (keeps.length !== 1 || keeps[0].start !== cStart ||
          keeps[0].end !== cEnd) cut++;
    });
    if (!newClips.length) return 0;
    project.clips = newClips;
    const m=modelRef(model);
    if(m&&m.retimeAfter){[...ranges].sort((a,b)=>b.start-a.start).forEach((r)=>m.retimeAfter(project,r.start,-(r.end-r.start)));}
    return cut;
  }

  // ---- auto punch-in zoom cuts at caption boundaries ----
  function applyPunchIns(project, model) {
    const bounds = [...new Set((project.captions || [])
      .map((c) => Math.round(c.start * 10) / 10))]
      .filter((t) => t > 0.5).sort((a, b) => a - b);
    let last = 0, splits = 0;
    bounds.forEach((t) => {
      if (t - last < 1.8) return;
      // Timeline shifts after each split only by transition overlaps;
      // splitAt works in current timeline time, boundaries stay valid
      // because splitting does not change total duration.
      if (model.splitAt(project, t) >= 0) { splits++; last = t; }
    });
    project.clips.forEach((clip, i) => {
      clip.effects = clip.effects || {};
      if (i % 2 === 1) clip.effects.zoomPunch = true;
    });
    return splits;
  }

  // ---- one-click Polish ----
  function polishProject(project) {
    const done = [];
    if (!project.clips || !project.clips.length) return done;
    let audio = 0, graded = 0;
    project.clips.forEach((clip) => {
      clip.audioTools = Object.assign({}, clip.audioTools,
        { noiseReduce: true, normalize: true, voiceEnhance: true });
      audio++;
      if (!clip.filter || clip.filter === 'None') {
        clip.filter = 'TealOrange'; graded++;
      }
    });
    if (audio) done.push(`cleaned + normalized audio on ${audio} clip(s)`);
    if (graded) done.push(`TealOrange grade on ${graded} clip(s)`);
    if (project.musicMediaId != null && !project.musicDucking) {
      project.musicDucking = true; done.push('music ducking on');
    }
    project.captionStyle = Object.assign({}, project.captionStyle,
      CAPTION_PRESETS.BoldPop);
    done.push((project.captions || []).length
      ? 'Bold Pop caption style applied'
      : 'Bold Pop caption style ready (run Auto-captions)');
    return done;
  }

  // ---- export presets ----
  const EXPORT_PRESETS = {
    Shorts: { name: 'TikTok / Reels / Shorts 9:16', aspect: '9:16', longSide: 1920 },
    YouTube: { name: 'YouTube 16:9', aspect: '16:9', longSide: 1920 },
    Square: { name: 'Square 1:1', aspect: '1:1', longSide: 1080 },
  };

  // ---- long-to-shorts planning + extraction ----
  function planShorts(totalSeconds, captions, target) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return [];
    target = Number.isFinite(Number(target)) && Number(target) >= 10 ? Number(target) : 45;
    const ends = (captions || []).map((c) => c.end).sort((a, b) => a - b);
    if (totalSeconds <= target + 5) {
      return [{ start: 0, end: Math.round(totalSeconds * 10) / 10 }];
    }
    const ranges = [];
    let start = 0;
    while (start < totalSeconds - 5) {
      let end = Math.min(totalSeconds, start + target);
      const snapped = ends.filter((e) =>
        e > start + target * 0.6 && e < start + target * 1.35);
      if (snapped.length && end < totalSeconds) {
        end = snapped.reduce((best, e) =>
          Math.abs(e - (start + target)) < Math.abs(best - (start + target))
            ? e : best, snapped[0]);
      }
      ranges.push({ start: Math.round(start * 10) / 10,
                    end: Math.round(end * 10) / 10 });
      start = end;
    }
    return ranges;
  }
  function extractRange(project, range, model) {
    const copy = JSON.parse(JSON.stringify(project));
    const starts = model.clipStarts(project);
    const clips = [];
    project.clips.forEach((clip, i) => {
      const cStart = starts[i];
      const cEnd = cStart + model.clipDuration(clip);
      const a = Math.max(range.start, cStart);
      const b = Math.min(range.end, cEnd);
      if (b - a < 0.15) return;
      const c = JSON.parse(JSON.stringify(clip));
      c.trimStart = clip.trimStart + (a - cStart) * (Number.isFinite(clip.speed) ? clip.speed : 1);
      c.trimEnd = clip.trimStart + (b - cStart) * (Number.isFinite(clip.speed) ? clip.speed : 1);
      c.transitionToNext = 'None';
      c.reframe = c.reframe === 'Fit' || !c.reframe ? 'Center' : c.reframe;
      clips.push(c);
    });
    copy.clips = clips;
    copy.aspect = '9:16';
    const shift = (items) => (items || [])
      .filter((x) => x.end > range.start && x.start < range.end)
      .map((x) => Object.assign({}, x, {
        start: Math.max(0, x.start - range.start),
        end: Math.min(range.end - range.start, x.end - range.start) }));
    copy.captions = shift(project.captions);
    copy.texts = shift(project.texts);
    copy.graphics = shift(project.graphics);
    copy.overlays = shift(project.overlays).map((o,i)=>{const orig=(project.overlays||[]).filter((x)=>x.end>range.start&&x.start<range.end)[i]; if(orig&&orig.start<range.start) o.trimStart=(orig.trimStart||0)+(range.start-orig.start); return o;});
    copy.audioTracks = shift(project.audioTracks).map((a,i)=>{const orig=(project.audioTracks||[]).filter((x)=>x.end>range.start&&x.start<range.end)[i]; if(orig&&orig.start<range.start) a.trimStart=(orig.trimStart||0)+(range.start-orig.start); return a;});
    copy.markers = [];
    return copy;
  }

  const GRAPHIC_KINDS = ['subscribe', 'lowerThird', 'arrow', 'circle'];

  const api = { parseSilencedetect, keepRanges, applySilenceRemoval,
    RAMP_PRESETS, applySpeedRamp, fmtChapterTime, chaptersText,
    detectBeats, kfValue, kfExpr, TEMPLATES, applyTemplate, GRAPHIC_KINDS,
    CAPTION_PRESETS, FILLER_WORDS, findFillers, cutTimelineRanges,
    applyPunchIns, polishProject, EXPORT_PRESETS, planShorts, extractRange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapFeatures = api;
})(typeof window !== 'undefined' ? window : globalThis);
