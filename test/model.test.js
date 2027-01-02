'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model');

function media(id, dur, kind = 'video') {
  return { id, path: `clip${id}.mp4`, name: `clip${id}.mp4`, kind,
           duration: dur, width: 1280, height: 720, hasAudio: true };
}
function projectWith(clips, medias) {
  const p = M.newProject();
  p.media = medias; p.clips = clips;
  p.nextId = 100;
  return p;
}

test('clip duration uses trim and speed', () => {
  const c = M.newClip(2, media(1, 10));
  assert.strictEqual(M.clipDuration(c), 10);
  c.trimStart = 2; c.trimEnd = 6;
  assert.strictEqual(M.clipDuration(c), 4);
  c.speed = 2; assert.strictEqual(M.clipDuration(c), 2);
  c.speed = 0.5; assert.strictEqual(M.clipDuration(c), 8);
});

test('total duration and locate without transitions', () => {
  const m1 = media(1, 4), m2 = media(2, 6);
  const c2 = M.newClip(4, m2); c2.speed = 2;
  const p = projectWith([M.newClip(3, m1), c2], [m1, m2]);
  assert.strictEqual(M.totalDuration(p), 7);
  assert.deepStrictEqual(
    (({ index, sourceTime }) => [index, sourceTime])(M.locate(p, 5)), [1, 2]);
});

test('split at playhead', () => {
  const m = media(1, 10);
  const p = projectWith([M.newClip(2, m)], [m]);
  assert.strictEqual(M.splitAt(p, 4), 1);
  assert.strictEqual(p.clips.length, 2);
  assert.strictEqual(p.clips[0].trimEnd, 4);
  assert.strictEqual(p.clips[1].trimStart, 4);
  assert.strictEqual(M.totalDuration(p), 10);
  assert.strictEqual(M.splitAt(p, 0), -1);
  assert.strictEqual(M.splitAt(p, 10), -1);
});

test('transition overlap math', () => {
  const m1 = media(1, 4), m2 = media(2, 6);
  const c1 = M.newClip(3, m1);
  c1.transitionToNext = 'Fade'; c1.transitionDuration = 1;
  const p = projectWith([c1, M.newClip(4, m2)], [m1, m2]);
  assert.strictEqual(M.effectiveTransition(p, 0), 1);
  assert.strictEqual(M.effectiveTransition(p, 1), 0);
  assert.strictEqual(M.totalDuration(p), 9);
  assert.deepStrictEqual(M.clipStarts(p), [0, 3]);
  const loc = M.locate(p, 3.5); // inside overlap: incoming clip wins
  assert.strictEqual(loc.index, 1);
  assert.strictEqual(loc.sourceTime, 0.5);
});

test('transition duration is clamped', () => {
  const m1 = media(1, 1), m2 = media(2, 10);
  const c1 = M.newClip(3, m1);
  c1.transitionToNext = 'SlideLeft'; c1.transitionDuration = 1.5;
  const p = projectWith([c1, M.newClip(4, m2)], [m1, m2]);
  assert.ok(Math.abs(M.effectiveTransition(p, 0) - 0.95) < 1e-9);
  c1.transitionDuration = 0.05;
  assert.strictEqual(M.effectiveTransition(p, 0), 0.05);
  c1.transitionToNext = 'None';
  assert.strictEqual(M.effectiveTransition(p, 0), 0);
});

test('aspect sizes are even', () => {
  assert.deepStrictEqual(M.aspectSize('16:9', 1080), [1080, 608]);
  assert.deepStrictEqual(M.aspectSize('9:16', 1080), [608, 1080]);
  assert.deepStrictEqual(M.aspectSize('1:1', 720), [720, 720]);
});

test('export graph has xfade, acrossfade, afade, drawtext, sepia', () => {
  const m1 = media(1, 4), m2 = media(2, 4);
  const c1 = M.newClip(3, m1);
  c1.transitionToNext = 'Fade'; c1.transitionDuration = 0.5;
  c1.audioFadeIn = 0.3; c1.effects.sepia = true;
  const c2 = M.newClip(4, m2);
  c2.audioFadeOut = 0.5;
  const p = projectWith([c1, c2], [m1, m2]);
  p.texts = [{ id: 9, text: 'Hello: Catcap!', start: 0, end: 3,
               size: 0.06, color: '#ffffff', position: 'Bottom' }];
  const { graph, total } = M.buildExport(p, 'out.mp4', { fontFile: 'C:/Windows/Fonts/arial.ttf' });
  assert.ok(graph.includes('xfade=transition=fade:duration=0.500:offset=3.500'), graph);
  assert.ok(graph.includes('acrossfade=d=0.500'), graph);
  assert.ok(graph.includes('afade=t=in:st=0:d=0.300'), graph);
  assert.ok(graph.includes('afade=t=out:st=3.500:d=0.500'), graph);
  assert.ok(graph.includes('colorchannelmixer='), graph);
  assert.ok(graph.includes('drawtext='), graph);
  assert.ok(graph.includes("text='Hello\\: Catcap!'"), graph);
  assert.ok(graph.includes("fontfile='C\\:/Windows/Fonts/arial.ttf'"), graph);
  assert.strictEqual(total, 7.5);
});

test('export graph: image clip, silent audio, music amix', () => {
  const img = media(1, 3, 'image'); img.hasAudio = false;
  const music = media(2, 30, 'audio');
  const c = M.newClip(3, img); c.trimEnd = 2;
  const p = projectWith([c], [img, music]);
  p.musicMediaId = 2; p.musicFadeIn = 0.5; p.musicFadeOut = 1;
  const { args, graph } = M.buildExport(p, 'out.mp4', {});
  assert.ok(args.includes('-loop'), args.join(' '));
  assert.ok(graph.includes('anullsrc='), graph);
  assert.ok(graph.includes('amix=inputs=2'), graph);
  assert.ok(graph.includes('afade=t=in:st=0:d=0.500'), graph);
});

test('effect filter strings', () => {
  const c = M.newClip(2, media(1, 5));
  Object.assign(c.effects, { sepia: true, invert: true, blur: 4, sharpen: true,
                             pixelate: true, vignette: true, zoom: true });
  const fx = M.effectFilters(c, 720, 404).join(',');
  for (const needle of ['colorchannelmixer=', 'negate', 'gblur=sigma=4.00',
      'unsharp=', 'scale=60:33:flags=neighbor', 'vignette=PI/5', 'zoompan=']) {
    assert.ok(fx.includes(needle), `missing ${needle} in ${fx}`);
  }
  assert.deepStrictEqual(M.effectFilters(M.newClip(3, media(1, 5)), 720, 404), []);
});
