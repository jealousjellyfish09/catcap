// Universal MCP client configs. Catcap's MCP server is a plain stdio
// server, so it works with ANY AI app that supports MCP — not just one
// vendor. Each client below gets the exact config format it expects:
//   Claude / Cursor / Windsurf : { "mcpServers": { ... } }
//   VS Code (.vscode/mcp.json) : { "servers": { ... "type": "stdio" } }
//   Generic                    : stdio command + args
'use strict';

function mcpClients(serverPath) {
  const entry = { command: 'node', args: [serverPath] };
  const mcpServersJson = JSON.stringify(
    { mcpServers: { catcap: entry } }, null, 2);
  return [
    {
      id: 'claude',
      name: 'Claude',
      where: 'Muse: Settings → Developer → Edit Config. ' +
        'Claude Code: run the command below the JSON instead.',
      config: mcpServersJson,
      note: 'Claude Code alternative: Muse mcp add catcap -- node "' +
        serverPath + '" — then restart Claude.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      where: 'Cursor Settings → MCP → Add new MCP server, or paste into ' +
        '~/.cursor/mcp.json (all projects) or .cursor/mcp.json (one project).',
      config: mcpServersJson,
      note: 'Save, then check the server shows a green dot in Cursor Settings → MCP.',
    },
    {
      id: 'vscode',
      name: 'VS Code',
      where: 'Paste into .vscode/mcp.json in your workspace (VS Code uses ' +
        'the "servers" key, not "mcpServers"), or run “MCP: Add Server” ' +
        'from the Command Palette and choose Command (stdio).',
      config: JSON.stringify({ servers: { catcap: {
        type: 'stdio', command: 'node', args: [serverPath] } } }, null, 2),
      note: 'Then open Copilot Chat in Agent mode and ask it to use Catcap.',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      where: 'In Windsurf Cascade: … menu → MCPs → Open MCP config file ' +
        '(mcp_config.json), then paste this in.',
      config: mcpServersJson,
      note: 'Save, then refresh the MCP list in the Cascade panel.',
    },
    {
      id: 'generic',
      name: 'Any MCP client',
      where: 'Any other AI app that supports MCP: add a stdio server with ' +
        'this command and argument.',
      config: 'Command: node\nArgument: ' + serverPath + '\n\n' +
        JSON.stringify(entry, null, 2),
      note: 'Transport: stdio. No API key, no account — it runs locally ' +
        'on this PC.',
    },
  ];
}

module.exports = { mcpClients };
