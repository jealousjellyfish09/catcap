'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model');
const F = require('../src/features');
const fs = require('fs');
const path = require('path');
const os = require('os');
const mcpTools = require('../mcp/tools');
const update = require('../src/update');

function proj() {
  const p = M.newProject();
  p.exportLongSide = 720;
  p.media = [
    { id: 1, path: '/tmp/a.mp4', kind: 'video', hasAudio: true, duration: 4 },
    { id: 2, path: '/tmp/b.mp4', kind: 'video', hasAudio: true, duration: 4 },
    { id: 3, path: '/tmp/m.mp3', kind: 'audio', hasAudio: true, duration: 4 },
  ];
  p.clips = [M.newClip(10, p.media[0])];
  return p;
}

test('drawtext escape: apostrophe and percent are safe', () => {
  const e = M.drawtextEscape("don't 100% %{pts}");
  assert.ok(!e.includes("'"), e);
  const p = proj();
  p.captions = [{ start: 0, end: 2, text: "don't stop 100%" }];
  const { graph } = M.buildExport(p, '/tmp/o.mp4', {});
  assert.ok(graph.includes('expansion=none'));
});

test('zero/inverted trim throws clean error, not corrupt export', () => {
  const p = proj();
  p.clips[0].trimStart = 2; p.clips[0].trimEnd = 2;
  assert.throws(() => M.buildExport(p, '/tmp/o.mp4', {}), /too short/);
});

test('overlay clamped to timeline, audio overlay dropped', () => {
  const p = proj();
  p.overlays = [
    { id: 20, mediaId: 2, start: 0, end: 99, scale: 0.3, position: 'Center' },
    { id: 21, mediaId: 3, start: 0, end: 2, scale: 0.3 },
  ];
  const { graph } = M.buildExport(p, '/tmp/o.mp4', {});
  assert.ok(graph.includes("between(t,0.000,4.000)"), graph);
  assert.ok(!graph.includes('[2:v]trim'), graph);
});

test('NaN/undefined values sanitized', () => {
  const p = proj();
  delete p.clips[0].volume;
  p.musicMediaId = 3; p.musicVolume = NaN; p.exportLongSide = NaN;
  const { graph } = M.buildExport(p, '/tmp/o.mp4', {});
  assert.ok(!graph.includes('NaN'), graph);
  assert.deepStrictEqual(M.aspectSize('16:9', NaN), [1080, 608]);
});

test('SRT strict parse + ms carry', () => {
  assert.strictEqual(M.secsToSrtTime(59.9999), '00:01:00,000');
  const cues = M.parseSrt('1\nXX --> ZZ\nHi\n\n2\n00:00:01,000 --> 00:00:02,500\nYo\n\n3\n00:00:03,000 --> 00:00:02,000\nBackwards');
  assert.strictEqual(cues.length, 1);
  assert.strictEqual(cues[0].text, 'Yo');
});

test('audio-only clip exports black video + its audio', () => {
  const p = proj();
  p.clips = [M.newClip(11, p.media[2])];
  const { graph } = M.buildExport(p, '/tmp/o.mp4', {});
  assert.ok(graph.includes('color=c=black'));
  assert.ok(graph.includes('[0:a]atrim'));
});

test('multi-track: V3 overlay + A2 audio track mixed, hidden/muted respected', () => {
  const p = proj();
  p.overlays = [{ id: 20, mediaId: 2, track: 3, start: 1, end: 3, scale: 0.4, position: 'TopLeft' }];
  p.audioTracks = [{ id: 21, mediaId: 3, track: 2, start: 0.5, end: 3.5, volume: 0.8 }];
  let g = M.buildExport(p, '/tmp/o.mp4', {}).graph;
  assert.ok(g.includes('adelay=500|500'), g);
  assert.ok(g.includes('amix=inputs=2'), g);
  p.trackState = { V3: { hidden: true }, A2: { muted: true } };
  g = M.buildExport(p, '/tmp/o.mp4', {}).graph;
  assert.ok(!g.includes('adelay='), g);
  assert.ok(!g.includes('overlay='), g);
});

test('features guards: planShorts, silence-all, template dedupe', () => {
  assert.deepStrictEqual(F.planShorts(-5, []), []);
  assert.deepStrictEqual(F.planShorts(NaN, []), []);
  const p = proj();
  assert.strictEqual(F.applySilenceRemoval(p, 0, [{ start: 0, end: 4 }]), 0);
  F.applyTemplate(p, 'ShortsHook');
  const n = p.texts.length;
  F.applyTemplate(p, 'ShortsHook');
  assert.strictEqual(p.texts.length, n);
});

test('MCP guards: missing mediaPath, malformed project, no overwrite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap-qa-'));
  const proj = path.join(dir, 'p.catcap.json');
  await mcpTools.tools.create_project({ name: 'QA', projectPath: proj });
  await assert.rejects(mcpTools.tools.create_project({ projectPath: proj }),
    /already exists/);
  await assert.rejects(mcpTools.tools.add_clip({ projectPath: proj }),
    /Media path is required/);
  await assert.rejects(mcpTools.tools.add_captions({ projectPath: proj }),
    /Provide captions/);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, 'null');
  assert.throws(() => mcpTools.loadProject(bad), /not a Catcap project/);
  assert.equal(fs.readFileSync(bad, 'utf8'), 'null'); // untouched
  const low = path.join(dir, 'low.json');
  fs.writeFileSync(low, JSON.stringify({ media: [{ id: 9 }], clips: [],
    nextId: 1, exportLongSide: 'x' }));
  const got = mcpTools.loadProject(low);
  assert.ok(got.nextId > 9);
  assert.equal(got.exportLongSide, 1080);
});

test('update: no checksums fallback, repo traversal rejected', () => {
  const rel = update.parseRelease({ tag_name: 'v9.9.9', assets: [
    { name: 'checksums.txt', browser_download_url: 'https://x/c' }] }, 'win32');
  assert.equal(rel.downloadUrl, null);
  assert.equal(update.isPlaceholderRepo('../evil'), true);
});
