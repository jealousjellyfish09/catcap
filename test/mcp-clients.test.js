const { test } = require('node:test');
const assert = require('node:assert');
const { mcpClients } = require('../src/mcp-clients');

const PATH = 'C:\\Users\\YourName\\AppData\\Local\\Programs\\Catcap\\resources\\app\\mcp\\server.js';

test('MCP configs cover Claude, Cursor, VS Code, Windsurf, generic', () => {
  const clients = mcpClients(PATH);
  assert.deepEqual(clients.map((c) => c.id),
    ['claude', 'cursor', 'vscode', 'windsurf', 'generic']);
  for (const c of clients) {
    assert.ok(c.config.includes('server.js'), c.id);
    assert.ok(c.where.length > 10, c.id);
  }
});

test('Claude/Cursor/Windsurf use mcpServers; VS Code uses servers+stdio', () => {
  const byId = Object.fromEntries(mcpClients(PATH).map((c) => [c.id, c]));
  for (const id of ['claude', 'cursor', 'windsurf']) {
    const parsed = JSON.parse(byId[id].config);
    assert.equal(parsed.mcpServers.catcap.command, 'node');
    assert.deepEqual(parsed.mcpServers.catcap.args, [PATH]);
  }
  const vscode = JSON.parse(byId.vscode.config);
  assert.equal(vscode.mcpServers, undefined);
  assert.equal(vscode.servers.catcap.type, 'stdio');
  assert.deepEqual(vscode.servers.catcap.args, [PATH]);
  assert.ok(byId.generic.config.includes('Command: node'));
});
