// v0.7.0 audit regression tests: MCP validation, retiming, sanitize,
// SRT leniency, chapters, templates dedup, update/donate guards.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const model = require('../src/model');
const features = require('../src/features');
const update = require('../src/update');
const donate = require('../src/donate');
const { tools } = require('../mcp/tools');

function projWithCaptions() {
  const p = model.newProject();
  const m = { id: 1, path: '/tmp/x.mp4', name: 'x.mp4', kind: 'video', duration: 6, width: 720, height: 1280, hasAudio: true };
  p.media.push(m);
  [0, 1, 2].forEach((i) => {
    const c = model.newClip(2 + i, m); c.trimStart = i * 2; c.trimEnd = i * 2 + 2;
    p.clips.push(c);
  });
  p.nextId = 10;
  p.captions = [
    { id: 20, start: 0.5, end: 1, text: 'one' },
    { id: 21, start: 2.5, end: 3, text: 'deleted clip line' },
    { id: 22, start: 1.5, end: 4.5, text: 'spanning' },
    { id: 23, start: 5, end: 5.5, text: 'three' },
  ];
  p.texts = [{ id: 24, text: 'late', start: 5, end: 5.5, size: 0.06, color: '#ffffff', position: 'Bottom' }];
  return p;
}

test('retimeAfter delete range drops/trims/shifts timed items', () => {
  const p = projWithCaptions();
  model.retimeAfter(p, 2, -2);
  const texts = p.captions.map((c) => c.text);
  assert.ok(!texts.includes('deleted clip line'));
  const spanning = p.captions.find((c) => c.text === 'spanning');
  assert.strictEqual(spanning.end, 2.5);
  assert.strictEqual(p.captions.find((c) => c.text === 'three').start, 3);
  assert.strictEqual(p.texts[0].start, 3);
});

test('sanitizeProject repairs corrupt shapes and clamps trims', () => {
  const p = model.sanitizeProject({ media: [null, { id: 1, path: '/tmp/x.mp4', kind: 'video', duration: 3 }],
    clips: [null, { id: 5, mediaId: 1, trimStart: 0, trimEnd: 999, speed: 'fast' }],
    texts: 'x', nextId: 'x' });
  assert.strictEqual(p.media.length, 1);
  assert.strictEqual(p.clips[0].trimEnd, 3);
  assert.ok(Number.isFinite(p.clips[0].speed));
  assert.ok(p.nextId > 5);
  assert.deepStrictEqual(p.texts, []);
});

test('SRT lenient timestamps + coords, export sanitizes', () => {
  const cues = model.parseSrt('1\n00:01,000 --> 00:02,000 X1:10 X2:600\nHi\n\n2\n0:00:03.000 --> 0:00:04.000\nYo');
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(model.captionsToSrt([null, { start: 2, end: 1, text: 'bad' }, { start: 0, end: 1, text: 'ok' }]).includes('ok'), true);
});

test('fmtTime never shows 60 seconds; whatsnew only on upgrade', () => {
  assert.strictEqual(model.fmtTime(59.97), '1:00.0');
  assert.strictEqual(model.shouldShowWhatsNew('0.7.0', '0.6.2', false), false);
  assert.strictEqual(model.shouldShowWhatsNew('0.6.2', '0.7.0', false), true);
});

test('chapters dedupe 00:00 and strip newlines', () => {
  const out = features.chaptersText([{ time: -5, label: 'A\nB' }, { time: 0, label: 'C' }]);
  assert.strictEqual(out.split('\n').length, 1);
  assert.ok(out.includes('A B'));
});

test('template re-apply does not duplicate graphics/markers', () => {
  const p = model.newProject();
  features.applyTemplate(p, 'ShortsHook');
  const g = p.graphics.length, m = p.markers.length;
  features.applyTemplate(p, 'ShortsHook');
  assert.strictEqual(p.graphics.length, g);
  assert.strictEqual(p.markers.length, m);
});

test('guards: beats/planShorts/atempo', () => {
  assert.deepStrictEqual(features.detectBeats([], 0), []);
  assert.ok(features.planShorts(100, [], -10).length >= 2);
  assert.ok(model.atempoChain(0).includes('atempo='));
});

test('update prerelease numeric + platform-strict asset; donate credentials rejected', () => {
  assert.strictEqual(update.compareVersions('1.0.0-alpha.10', '1.0.0-alpha.2'), 1);
  const rel = update.parseRelease({ tag_name: 'v9.0.0', assets: [{ name: 'Catcap-Mac.zip', browser_download_url: 'x' }] }, 'linux');
  assert.strictEqual(rel.downloadUrl, null);
  assert.strictEqual(donate.isValidDonateUrl('https://user:pass@patreon.com/x'), false);
});

test('extractRange shifts audioTracks and overlay trim', () => {
  const p = projWithCaptions();
  p.audioTracks = [{ id: 30, mediaId: 1, track: 2, start: 5, end: 7, trimStart: 0 }];
  p.overlays = [{ id: 31, mediaId: 1, track: 2, start: 3, end: 6, trimStart: 1 }];
  const copy = features.extractRange(p, { start: 4, end: 8 }, model);
  assert.strictEqual(copy.audioTracks.length, 1);
  assert.strictEqual(copy.audioTracks[0].start, 1);
  assert.strictEqual(copy.overlays[0].trimStart, 2);
});

test('MCP validation rejects poison, keeps captions, guards export', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap070-'));
  const proj = path.join(dir, 'p.catcap.json');
  await assert.rejects(() => tools.create_project({}), /projectPath is required/);
  await tools.create_project({ projectPath: proj, aspect: '9:16' });
  await assert.rejects(() => tools.add_captions({ projectPath: proj, srt: 'garbage' }), /existing captions were kept/);
  await tools.add_captions({ projectPath: proj, captions: [{ start: 0, end: 1, text: 'hi' }] });
  await assert.rejects(() => tools.add_captions({ projectPath: proj, srt: 'garbage' }), /kept/);
  const saved = JSON.parse(fs.readFileSync(proj, 'utf8'));
  assert.strictEqual(saved.captions.length, 1);
  await assert.rejects(() => tools.add_text_overlay({ projectPath: proj, text: '' }), /text is required/);
  await assert.rejects(() => tools.add_text_overlay({ projectPath: proj, text: 'x', start: 5, end: 2 }), /must be after start/);
  await assert.rejects(() => tools.add_marker({ projectPath: proj, time: -3 }), /time must be between/);
  await assert.rejects(() => tools.polish_project({ projectPath: proj }), /Timeline is empty/);
  await assert.rejects(() => tools.export_project({ projectPath: proj, format: 'avi' }), /format must be one of/);
  await assert.rejects(() => tools.probe_media({}), /path is required/);
});
