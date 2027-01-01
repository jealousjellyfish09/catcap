'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const model = require('../src/model');

function projectWith(effects, filter) {
  const pr = model.newProject();
  pr.media = [{ id: 1, path: '/tmp/a.mp4', kind: 'video', duration: 4, hasAudio: true },
              { id: 2, path: '/tmp/b.mp4', kind: 'video', duration: 3, hasAudio: true }];
  const c1 = model.newClip(3, pr.media[0]);
  Object.assign(c1.effects, effects || {});
  if (filter) c1.filter = filter;
  const c2 = model.newClip(4, pr.media[1]);
  pr.clips = [c1, c2];
  return pr;
}

test('new transitions map to xfade names', () => {
  for (const name of ['WhipPan', 'Zoom', 'Glitch', 'DipBlack', 'DipWhite',
                      'WipeLeft', 'Dissolve', 'SlideUp', 'CircleClose']) {
    const pr = projectWith();
    pr.clips[0].transitionToNext = name;
    pr.clips[0].transitionDuration = 0.5;
    const { graph } = model.buildExport(pr, '/tmp/o.mp4', {});
    assert.ok(graph.includes(`xfade=transition=${model.XFADE_NAMES[name]}`), name);
  }
});

test('effects pack appears in export graph', () => {
  const cases = [
    [{ glitch: true }, 'chromashift'],
    [{ rgbSplit: true }, 'chromashift=cbh=6'],
    [{ filmGrain: true }, 'noise=alls=14'],
    [{ lightLeak: true }, 'colorbalance=rh=0.22'],
    [{ shake: true }, 'sin(2*PI*t*9)'],
    [{ zoomPunch: true }, 'zoompan'],
    [{ reverse: true }, 'reverse'],
    [{ freeze: true }, 'loop=loop=-1'],
    [{ chromaKey: true }, 'chromakey=0x00FF00'],
    [{ bgBlur: true }, 'gblur=sigma=28'],
  ];
  for (const [fx, needle] of cases) {
    const { graph } = model.buildExport(projectWith(fx), '/tmp/o.mp4', {});
    assert.ok(graph.includes(needle), `${JSON.stringify(fx)} -> ${needle}`);
  }
  const slow = projectWith({ smoothSlow: true });
  slow.clips[0].speed = 0.5;
  assert.ok(model.buildExport(slow, '/tmp/o.mp4', {}).graph.includes('minterpolate'));
});

test('cinematic grades', () => {
  for (const f of ['TealOrange', 'Cinematic', 'FadedFilm']) {
    const { graph } = model.buildExport(projectWith({}, f), '/tmp/o.mp4', {});
    assert.ok(graph.includes(model.GRADE_FILTERS[f].split(',')[0]), f);
  }
});

test('captions burn-in + SRT round trip', () => {
  const pr = projectWith();
  pr.captions = model.parseSrt(
    '1\n00:00:00,500 --> 00:00:02,000\nHello captions\n\n' +
    '2\n00:00:02,100 --> 00:00:03,500\nSecond line\n');
  assert.equal(pr.captions.length, 2);
  assert.equal(pr.captions[0].start, 0.5);
  const srt = model.captionsToSrt(pr.captions);
  assert.ok(srt.includes('00:00:00,500 --> 00:00:02,000'));
  const { graph } = model.buildExport(pr, '/tmp/o.mp4', {});
  assert.ok(graph.includes("text='Hello captions'"));
  assert.ok(graph.includes('boxcolor=0x000000@0.55'));
});

test('text animations in export graph', () => {
  const pr = projectWith();
  pr.texts = [
    { id: 9, text: 'POP', start: 0, end: 2, size: 0.08, color: '#ffffff',
      position: 'Center', animation: 'Pop' },
    { id: 10, text: 'type', start: 0, end: 2, size: 0.06, color: '#ffffff',
      position: 'Top', animation: 'Typewriter' },
    { id: 11, text: 'fade', start: 0, end: 2, size: 0.06, color: '#ffffff',
      position: 'Bottom', animation: 'Fade' },
    { id: 12, text: 'slide', start: 0, end: 2, size: 0.06, color: '#ffffff',
      position: 'Bottom', animation: 'SlideUp' },
  ];
  const { graph } = model.buildExport(pr, '/tmp/o.mp4', {});
  assert.ok(graph.includes('0.4+0.6*min(1'), 'pop size ramp');
  assert.ok(graph.includes("text='t'"), 'typewriter char');
  assert.ok(graph.includes('alpha='), 'fade alpha');
  assert.ok(graph.includes('max(0,1-(t-'), 'slide-up y ramp');
});

test('overlay PiP with chroma key in export graph', () => {
  const pr = projectWith();
  pr.overlays = [{ id: 20, mediaId: 2, start: 0.5, end: 2.5, scale: 0.32,
                   position: 'BottomRight', chromaKey: true,
                   chromaColor: '#00ff00', trimStart: 0 }];
  const { graph, args } = model.buildExport(pr, '/tmp/o.mp4', {});
  assert.ok(graph.includes('overlay=W-w-'));
  assert.ok(graph.includes('chromakey=0x00FF00'));
  assert.equal(args.filter((a) => a === '-i').length, 3);
});
