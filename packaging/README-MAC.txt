Catcap for Mac (Apple Silicon) — free forever
=============================================

Install
-------
1. Unzip Catcap-Mac-0.5.0.zip.
2. Drag Catcap.app into your Applications folder.
3. First launch only: right-click (or Control-click) Catcap.app and
   choose Open, then click Open in the dialog. If macOS still refuses,
   go to System Settings -> Privacy & Security, scroll down, and click
   "Open Anyway" next to Catcap.

Why the extra step? Catcap is free and donation-funded, so it is not
signed/notarized with a paid Apple Developer account yet. The app is
open source: https://github.com/jealousjellyfish09/catcap

Requirements
------------
- Apple Silicon Mac (M1/M2/M3/M4), macOS 13 or newer.
- Intel Macs are not supported by this build yet.

What's inside
-------------
- FFmpeg/ffprobe bundled (works offline, no setup).
- Auto-captions model bundled; the whisper.cpp engine binary is included
  in the GitHub Release build. If Captions says the engine is not
  bundled, you can still import an .srt file.
- MCP server for any AI app that supports MCP (Claude, Cursor, VS Code,
  Windsurf...). Click the MCP button in Catcap for copy-ready config;
  the server lives at
  /Applications/Catcap.app/Contents/Resources/app/mcp/server.js
  (Node.js from nodejs.org is needed for the MCP server only.)

Everything is free, including 4K export. No watermark, no account.
If Catcap helps you, donations keep it alive:
https://www.patreon.com/cw/jealousjellyfish09
