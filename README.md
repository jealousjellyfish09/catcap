<p align="center">
  <img src="assets/icon.png" alt="Catcap logo" width="128">
</p>

<h1 align="center">Catcap</h1>
<p align="center"><b>A friendly desktop video editor for Windows.</b><br>
Import → timeline → trim/split → text, filters, transitions → export MP4.<br>
Free core editor, no watermark. Ever.</p>

<p align="center">
  <img src="screenshot-pro-ui.png" alt="Catcap editor" width="860">
</p>

## Download

Grab the latest `Catcap-Electron-Windows.zip` from
[Releases](https://github.com/jealousjellyfish09/catcap/releases), unzip it,
and run `Catcap.exe`. No install, no first-run download — **FFmpeg is
bundled** in the package (`resources/ffmpeg/`), so Catcap works offline
from the first launch. The exe is unsigned, so Windows SmartScreen may warn
once (*More info → Run anyway*).

When a new version is released on GitHub, Catcap shows an update popup on
startup with the release notes and a download button. You can also check
any time with the update button in the top bar.

## Features

- **Real preview playback with sound** across timeline clips (trim, speed,
  volume, audio fades), image clips, text overlays, background music
- **Timeline**: drag to reorder, drag edges to trim, split at playhead,
  zoom (Ctrl+wheel), playhead snapping, transition markers, music lane
- **Per-clip**: trim, speed 0.5–2x, volume, audio fades,
  brightness/contrast/saturation, filter presets (Vivid, Warm, Cool, Mono,
  Vintage), effects (blur, sharpen, sepia, invert, pixelate, vignette,
  slow zoom), transitions (Fade, Slide, Circle)
- **Text overlays** with timing, size, color, position
- **Undo/redo, keyboard shortcuts** (Space, S, Delete, Ctrl+Z/S/O/I…),
  autosave recovery, toast notifications
- **Export** MP4 H.264 + AAC at 720p / 1080p free, **2160p (4K) with
  Catcap Pro**; 16:9, 9:16 and 1:1 formats; progress bar + cancel
- **Project save/load** as JSON; startup log (`catcap-log.txt`) so failures
  are never silent

## Catcap Pro

The core editor is free. Pro unlocks 4K export today, with batch export,
templates and AI tools planned. See [MONETIZATION.md](MONETIZATION.md).

## MCP server (AI agents)

Catcap ships an [MCP](https://modelcontextprotocol.io) server so AI tools
(Muse, Muse, Cursor, …) can create projects, add clips/text and
export videos programmatically. See [mcp/README.md](mcp/README.md).

```sh
node mcp/server.js   # stdio MCP server, zero dependencies
```

## Build from source

```sh
npm test                    # unit + MCP + update tests
node scripts/self-test.js   # headless export test (ffmpeg on PATH)
electron .                  # run the app (Electron binary required)
bash scripts/package-windows.sh   # build the Windows zip (bundles FFmpeg)
```

Layout: `main.js` (main process), `preload.js` (safe IPC bridge),
`renderer/` (UI), `src/model.js` (timeline math + export graph),
`src/exporter.js` (probe/thumbnail/export), `src/update.js` (GitHub
Releases update checker), `src/pro.js` (Pro feature flag),
`src/ffmpeg-setup.js` (FFmpeg lookup + download fallback), `mcp/` (MCP
server). Bundled FFmpeg binaries are fetched by the packaging script and
are **not** committed to git.

Releases are built by GitHub Actions: push a `v*` tag and
`.github/workflows/release.yml` packages the Windows zip and attaches it
to a GitHub Release — which is exactly what the in-app update popup reads.

## License

Catcap code is [MIT](LICENSE). The bundled FFmpeg build (gyan.dev
essentials) is GPL v3 — see `packaging/LICENSE-FFmpeg.txt` in release zips.
Catcap is original software: no code, assets or branding from any other
video editor.
