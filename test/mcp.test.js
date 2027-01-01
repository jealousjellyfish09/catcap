'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function rpcSession(requests) {
  return new Promise((resolve, reject) => {
    const server = spawn(process.execPath,
      [path.join(__dirname, '..', 'mcp', 'server.js')],
      { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    server.stdout.on('data', (d) => { out += d; });
    server.on('error', reject);
    requests.forEach((r) => server.stdin.write(JSON.stringify(r) + '\n'));
    server.stdin.end();
    server.on('close', () => {
      const lines = out.trim().split('\n').filter(Boolean)
        .map((l) => JSON.parse(l));
      resolve(lines);
    });
  });
}

test('mcp server: initialize, tools/list, create+export flow', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap-mcp-'));
  const media = path.join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', media]);
  const projectPath = path.join(dir, 'demo.catcap.json');
  const outputPath = path.join(dir, 'out.mp4');

  const replies = await rpcSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {},
                clientInfo: { name: 'test', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'get_app_info', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'probe_media', arguments: { path: media } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'create_project',
        arguments: { name: 'MCP Demo', aspect: '16:9', projectPath } } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'add_clip',
        arguments: { projectPath, mediaPath: media, filter: 'Vivid' } } },
    { jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'add_text_overlay',
        arguments: { projectPath, text: 'Made by MCP', start: 0, end: 2 } } },
    { jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'list_effects', arguments: {} } },
    { jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: { name: 'set_clip_effects',
        arguments: { projectPath, clipIndex: 0, filter: 'TealOrange',
          effects: { glitch: true, filmGrain: true },
          transitionToNext: 'WhipPan' } } },
    { jsonrpc: '2.0', id: 11, method: 'tools/call',
      params: { name: 'add_captions',
        arguments: { projectPath,
          captions: [{ start: 0.2, end: 1.8, text: 'MCP captions work' }] } } },
    { jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'export_project',
        arguments: { projectPath, outputPath, quality: '720p' } } },
  ]);

  const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
  assert.equal(byId[1].result.serverInfo.name, 'catcap');
  const names = byId[2].result.tools.map((t) => t.name);
  for (const expected of ['probe_media', 'create_project', 'add_clip',
      'add_text_overlay', 'set_clip_effects', 'export_project', 'get_app_info',
      'list_effects', 'add_captions', 'auto_captions', 'add_overlay']) {
    assert.ok(names.includes(expected), `missing tool ${expected}`);
  }
  assert.equal(byId[3].result.structuredContent.name, 'Catcap');
  assert.equal(byId[4].result.structuredContent.kind, 'video');
  assert.ok(!byId[6].result.isError, JSON.stringify(byId[6]));
  assert.ok(byId[9].result.structuredContent.effects.includes('glitch'));
  assert.ok(!byId[10].result.isError, JSON.stringify(byId[10]));
  assert.equal(byId[11].result.structuredContent.captions, 1);
  assert.ok(!byId[8].result.isError, JSON.stringify(byId[8]));
  assert.ok(fs.statSync(outputPath).size > 1000, 'export produced a file');
});
