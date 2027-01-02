#!/usr/bin/env node
// Catcap MCP server (stdio, newline-delimited JSON-RPC).
// Zero dependencies: implements the MCP initialize / tools/list /
// tools/call surface directly so it runs anywhere Node runs, including
// inside the packaged Catcap app (resources/app/mcp/server.js).
'use strict';
const readline = require('readline');
const { tools, toolDefinitions } = require('./tools');
const pkg = require('../package.json');

process.stdout.on('error', () => process.exit(0));
function send(obj) {
  try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (_) {}
}
function result(id, value) { send({ jsonrpc: '2.0', id, result: value }); }
function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handle(msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  try {
    switch (method) {
      case 'initialize':
        return result(id, {
          protocolVersion: (params && params.protocolVersion) || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'catcap', version: pkg.version },
        });
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return; // notifications get no reply
      case 'ping':
        return result(id, {});
      case 'tools/list':
        return result(id, { tools: toolDefinitions });
      case 'tools/call': {
        const name = params && params.name;
        const fn = tools[name];
        const args = params && params.arguments;
        if (args != null && (typeof args !== 'object' || Array.isArray(args))) return error(id, -32602, 'arguments must be an object of named parameters.');
        if (!fn) return error(id, -32602, `Unknown tool: ${name}`);
        try {
          const value = await fn(args || {});
          return result(id, {
            content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
            structuredContent: value,
          });
        } catch (e) {
          return result(id, {
            content: [{ type: 'text', text: `Error: ${e.message || e}` }],
            isError: true,
          });
        }
      }
      default:
        if (!isNotification) error(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    if (!isNotification) error(id, -32603, String(e && e.message || e));
  }
}

// Serialize requests: tool calls mutate project files, so they must
// run in the order the client sent them.
let queue = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); }
  catch (_) { return error(null, -32700, 'Parse error'); }
  if (Array.isArray(msg)) { msg.forEach((m) => { queue = queue.then(() => handle(m)); }); return; }
  queue = queue.then(() => handle(msg));
});
