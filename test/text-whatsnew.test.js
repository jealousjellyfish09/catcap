const { test } = require('node:test');
const assert = require('node:assert');
const M = require('../src/model');

test('normalizeText clamps timing/size/color/position/animation/xy', () => {
  const t = M.normalizeText({ text: 'hi', start: 9, end: 2, size: 9,
    color: 'red', position: 'Nope', animation: 'Nope', x: 2, y: -1 }, 10);
  assert.strictEqual(t.start, 9);
  assert.ok(t.end > t.start && t.end <= 10);
  assert.strictEqual(t.size, 0.2);
  assert.strictEqual(t.color, '#ffffff');
  assert.strictEqual(t.position, 'Bottom');
  assert.strictEqual(t.animation, 'None');
  assert.strictEqual(t.x, 0.95); assert.strictEqual(t.y, 0.05);
});

test('normalizeText defaults xy from position preset', () => {
  assert.deepStrictEqual(M.textXY({ position: 'Top' }), { x: 0.5, y: 0.1 });
  assert.deepStrictEqual(M.textXY({ position: 'Center' }), { x: 0.5, y: 0.5 });
  assert.deepStrictEqual(M.textXY({ position: 'Custom', x: 0.2, y: 0.3 }),
    { x: 0.2, y: 0.3 });
});

function projectWithText(text) {
  const p = M.newProject();
  const m = { id: 1, path: '/tmp/a.mp4', name: 'a.mp4', kind: 'video',
    duration: 4, width: 1280, height: 720, hasAudio: true };
  p.media = [m]; p.clips = [M.newClip(2, m)]; p.texts = [text];
  return p;
}

test('export burns text at custom dragged position', () => {
  const { graph } = M.buildExport(projectWithText(
    { id: 3, text: "don't stop 100%", start: 0, end: 2, size: 0.06,
      color: '#ffb020', position: 'Custom', animation: 'Pop',
      x: 0.25, y: 0.3 }), '/tmp/out.mp4', {});
  assert.match(graph, /drawtext/);
  assert.match(graph, /x=w\*0\.250-text_w\/2/);
  assert.match(graph, /y=h\*0\.300-text_h\/2/);
});

test('export skips empty text overlay', () => {
  const { graph } = M.buildExport(projectWithText(
    { id: 3, text: '   ', start: 0, end: 2, size: 0.06,
      color: '#ffffff', position: 'Bottom', animation: 'None' }),
    '/tmp/out.mp4', {});
  assert.doesNotMatch(graph, /drawtext/);
});

test('shouldShowWhatsNew only on new version, respects disable', () => {
  assert.strictEqual(M.shouldShowWhatsNew('0.6.0', '0.6.1', false), true);
  assert.strictEqual(M.shouldShowWhatsNew('0.6.1', '0.6.1', false), false);
  assert.strictEqual(M.shouldShowWhatsNew('', '0.6.1', false), true);
  assert.strictEqual(M.shouldShowWhatsNew('0.6.0', '0.6.1', true), false);
  assert.strictEqual(M.shouldShowWhatsNew('0.6.0', '', false), false);
});

test('new transition pack maps to xfade and builds graph', () => {
  const names = Object.keys(M.TRANSITION_LABELS);
  assert.ok(names.length >= 20);
  for (const name of names) {
    assert.ok(M.TRANSITION_NAMES.includes(name), name);
    const p = M.newProject();
    const mk = (id) => ({ id, path: '/tmp/a.mp4', name: 'a.mp4',
      kind: 'video', duration: 2, width: 320, height: 180, hasAudio: true });
    const a = mk(1), b = mk(2); p.media = [a, b];
    const c1 = M.newClip(3, a), c2 = M.newClip(4, b);
    c1.transitionToNext = name; p.clips = [c1, c2];
    const { graph } = M.buildExport(p, '/tmp/out.mp4', {});
    assert.match(graph, new RegExp('xfade=transition=' + M.XFADE_NAMES[name]));
  }
});
test('preview freedom: overlayXY defaults and custom export position', () => {
  const xy = M.overlayXY({ position: 'BottomRight', scale: 0.32 });
  assert.ok(Math.abs(xy.x - 0.81) < 0.001 && xy.y === 0.84);
  const custom = M.overlayXY({ position: 'Custom', x: 0.25, y: 0.3, scale: 0.4 });
  assert.deepEqual([custom.x, custom.y, custom.scale], [0.25, 0.3, 0.4]);
  const p = M.newProject();
  p.media.push({ id: 1, path: '/tmp/a.mp4', name: 'a', kind: 'video', duration: 4, width: 640, height: 360, hasAudio: true },
               { id: 2, path: '/tmp/b.png', name: 'b', kind: 'image', duration: 3, width: 100, height: 100, hasAudio: false });
  p.clips.push(M.newClip(3, p.media[0]));
  p.overlays.push({ id: 9, mediaId: 2, track: 2, start: 0, end: 2, trimStart: 0,
    position: 'Custom', x: 0.25, y: 0.3, scale: 0.4 });
  const { graph } = M.buildExport(p, '/tmp/out.mp4', { width: 1280, height: 720 });
  assert.match(graph, /overlay=W\*0\.250-w\/2:H\*0\.300-h\/2/);
});
