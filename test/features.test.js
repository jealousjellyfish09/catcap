const { test } = require('node:test');
const assert = require('node:assert');
const F = require('../src/features');
const M = require('../src/model');

test('silencedetect parse + keep ranges + apply', () => {
  const log = '[silencedetect @ x] silence_start: 1.0\n' +
    '[silencedetect @ x] silence_end: 2.5 | silence_duration: 1.5\n' +
    '[silencedetect @ x] silence_start: 4.0\n';
  const sil = F.parseSilencedetect(log, 6);
  assert.deepEqual(sil, [{ start: 1, end: 2.5 }, { start: 4, end: 6 }]);
  const keeps = F.keepRanges(sil, 0, 6, 0, 0.25);
  assert.deepEqual(keeps, [{ start: 0, end: 1 }, { start: 2.5, end: 4 }]);
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 6, hasAudio: true };
  p.media.push(media); p.nextId = 10;
  p.clips.push(M.newClip(2, media));
  assert.equal(F.applySilenceRemoval(p, 0, sil), 2);
  assert.equal(p.clips.length, 2);
  assert.ok(Math.abs(M.totalDuration(p) - 2.74) < 0.05);
});

test('speed ramp splits into stepped segments', () => {
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 6, hasAudio: true };
  p.media.push(media); p.nextId = 10;
  p.clips.push(M.newClip(2, media));
  assert.equal(F.applySpeedRamp(p, 0, 'SlowMiddle'), 3);
  assert.deepEqual(p.clips.map((c) => c.speed), [1.5, 0.45, 1.5]);
  assert.equal(F.applySpeedRamp(p, 0, 'Nope'), 0);
});

test('chapters text with intro + beat filtering', () => {
  const text = F.chaptersText([
    { time: 65, label: 'Main', kind: 'chapter' },
    { time: 10, label: 'Beat', kind: 'beat' },
  ]);
  assert.equal(text, '00:00 Intro\n01:05 Main');
  assert.equal(F.fmtChapterTime(3661), '1:01:01');
});

test('beat detection finds energy onsets', () => {
  const sr = 22050, samples = new Float32Array(sr * 3);
  [0.5, 1.0, 1.5, 2.0].forEach((t) => {
    for (let i = 0; i < sr * 0.08; i++) {
      samples[Math.floor(t * sr) + i] = 0.9 * Math.sin(i / 5);
    }
  });
  const beats = F.detectBeats(samples, sr);
  assert.ok(beats.length >= 3, JSON.stringify(beats));
  assert.ok(Math.abs(beats[0] - 0.5) < 0.15);
});

test('keyframe interpolation + expression', () => {
  assert.equal(F.kfValue(0, 1, 0, 2, 1), 0.5);
  assert.equal(F.kfValue(0.2, 0.4, 1, 3, 5), 0.4);
  assert.ok(F.kfExpr(0, 1, 0, 2).includes('clip((t-0.0000)/2.0000,0,1)'));
});

test('templates apply aspect/texts/graphics/markers', () => {
  const p = M.newProject(); p.nextId = 1;
  assert.equal(F.applyTemplate(p, 'ShortsHook'), true);
  assert.equal(p.aspect, '9:16');
  assert.ok(p.texts.length >= 2 && p.graphics.length >= 1 &&
    p.markers.length >= 2);
  assert.equal(F.applyTemplate(p, 'Nope'), false);
});

test('export graph: audio tools, reframe, LUT, graphics, ducking, gif', () => {
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 4, hasAudio: true,
                  path: '/tmp/a.mp4', name: 'a.mp4' };
  const music = { id: 2, kind: 'audio', duration: 4, hasAudio: true,
                  path: '/tmp/m.mp3', name: 'm.mp3' };
  p.media.push(media, music); p.nextId = 10;
  const clip = M.newClip(3, media);
  clip.reframe = 'Left'; clip.lutPath = '/tmp/look.cube';
  clip.audioTools = { noiseReduce: true, normalize: true, voiceEnhance: true };
  p.clips.push(clip);
  p.musicMediaId = 2; p.musicDucking = true;
  p.graphics = [{ id: 4, kind: 'subscribe', text: 'SUBSCRIBE', start: 1, end: 3 },
                { id: 5, kind: 'lowerThird', text: 'Name', start: 0, end: 2 }];
  p.overlays = [{ id: 6, mediaId: 1, start: 0, end: 3, scale: 0.3,
                  position: 'BottomRight', trimStart: 0,
                  kf: { scaleFrom: 0.15, scaleTo: 0.3,
                        opacityFrom: 0, opacityTo: 1 } }];
  const { graph } = M.buildExport(p, '/tmp/out.mp4', {});
  for (const needle of ['afftdn', 'loudnorm', 'highpass', 'lut3d',
      'crop=1080:608:0:', 'sidechaincompress', 'drawbox', 'SUBSCRIBE',
      'fade=t=in', 'zoompan=z=']) {
    assert.ok(graph.includes(needle), needle + ' missing');
  }
  const gif = M.buildExport(p, '/tmp/out.gif', { format: 'gif' });
  assert.ok(gif.graph.includes('palettegen'));
  assert.ok(gif.args.includes('[gifout]'));
  assert.ok(!gif.args.includes('libx264'));
});

test('caption presets + karaoke/typewriter export graph', () => {
  assert.deepEqual(Object.keys(F.CAPTION_PRESETS),
    ['BoldPop', 'KaraokeHighlight', 'MinimalClean', 'NeonGlow',
     'TypewriterCaption']);
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 4, hasAudio: true,
                  path: '/tmp/a.mp4', name: 'a.mp4' };
  p.media.push(media); p.clips.push(M.newClip(2, media));
  p.captions = [{ id: 3, start: 0, end: 2, text: 'hello brave world' }];
  p.captionStyle = Object.assign({}, F.CAPTION_PRESETS.KaraokeHighlight);
  let graph = M.buildExport(p, '/tmp/o.mp4', {}).graph;
  assert.ok(graph.includes('HELLO') === false); // karaoke keeps case
  assert.ok((graph.match(/drawtext/g) || []).length >= 6);
  p.captionStyle = Object.assign({}, F.CAPTION_PRESETS.BoldPop);
  graph = M.buildExport(p, '/tmp/o.mp4', {}).graph;
  assert.ok(graph.includes('HELLO BRAVE WORLD'));
  p.captionStyle = Object.assign({}, F.CAPTION_PRESETS.TypewriterCaption);
  graph = M.buildExport(p, '/tmp/o.mp4', {}).graph;
  assert.ok(graph.includes('hello brave worl'));
});

test('filler detection + timeline cut', () => {
  const caps = [{ start: 0, end: 4, text: 'um hello hello world uh' }];
  const fillers = F.findFillers(caps);
  assert.equal(fillers.length, 3);
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 4, hasAudio: true };
  p.media.push(media); p.nextId = 10; p.clips.push(M.newClip(2, media));
  const before = M.totalDuration(p);
  assert.ok(F.cutTimelineRanges(p, fillers, M) >= 1);
  assert.ok(M.totalDuration(p) < before);
});

test('punch-ins, polish, shorts plan + extract', () => {
  const p = M.newProject();
  const media = { id: 1, kind: 'video', duration: 120, hasAudio: true,
                  path: '/tmp/a.mp4', name: 'a.mp4' };
  p.media.push(media); p.nextId = 10; p.clips.push(M.newClip(2, media));
  p.captions = [0, 3, 6, 44, 90].map((t, i) =>
    ({ id: 20 + i, start: t, end: t + 2, text: 'line ' + i }));
  assert.ok(F.applyPunchIns(p, M) >= 2);
  assert.ok(p.clips.some((c) => c.effects.zoomPunch));
  const done = F.polishProject(p);
  assert.ok(done.length >= 3);
  assert.equal(p.captionStyle.uppercase, true);
  const ranges = F.planShorts(120, p.captions, 45);
  assert.ok(ranges.length >= 2 && ranges[0].start === 0);
  const short = F.extractRange(p, ranges[0], M);
  assert.equal(short.aspect, '9:16');
  assert.ok(M.totalDuration(short) <= ranges[0].end - ranges[0].start + 0.2);
  assert.ok(short.captions.every((c) => c.start >= 0));
});
