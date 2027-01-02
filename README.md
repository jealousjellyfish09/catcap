<p align="center">
  <img src="assets/lockup.png" alt="Catcap by Onik" width="520">
</p>
<p align="center"><b>The free-forever video editor with offline auto-captions (Windows + Mac).</b><br>
Captions, silence/filler removal, one-click Polish, effects, templates,
4K export — no paywall, no watermark, no account, no upload.<br>
Plus MCP: let Claude, Cursor, VS Code, Windsurf or any AI edit for you.</p>

<p align="center">
  <img src="screenshot-v041-workspace.png" alt="Catcap editor" width="860">
</p>

## Download

Download **`Catcap-Setup-0.7.0.exe`** from
[Releases](https://github.com/jealousjellyfish09/catcap/releases) and
install it like any Windows app (Start Menu + Desktop shortcut,
uninstaller included, per-user install — no admin needed). A portable
`Catcap-Electron-Windows.zip` is also attached. **FFmpeg and the
whisper.cpp auto-captions engine are bundled**, so Catcap works offline
from the first launch. The installer is unsigned, so Windows SmartScreen
may warn once (*More info → Run anyway*).

**Mac (Apple Silicon):** download `Catcap-Mac-0.7.0.zip` from Releases,
drag `Catcap.app` to Applications, then right-click → Open on first
launch (unsigned, donation-funded — see README-MAC.txt in the zip).
FFmpeg and the captions model are bundled; Intel Macs not yet.

When a new version is released on GitHub, Catcap shows an update popup on
startup with the release notes and a download button. You can also check
any time with the update button in the top bar.

## Code signing policy

Windows builds are currently **unsigned**, so SmartScreen may warn on
first install (*More info → Run anyway*). An application for free
open-source code signing via SignPath Foundation is prepared — see
[SIGNING.md](SIGNING.md). Once approved, free code signing will be
provided by SignPath.io, certificate by SignPath Foundation, and the
publisher shown by Windows will be SignPath Foundation. Only installers
built automatically by GitHub Actions from version tags in this public
repository will be submitted for signing; locally built binaries never
are. Every release requires manual approval before signing.

- Committers and reviewers: Onik ([@jealousjellyfish09](https://github.com/jealousjellyfish09))
- Approvers: Onik ([@jealousjellyfish09](https://github.com/jealousjellyfish09))

Privacy: this program will not transfer any information to other
networked systems unless specifically requested by the user or the
person installing or operating it. (Optional update check against
GitHub Releases; the Donate button opens Patreon in your browser.)

## Why Catcap?

Other editors moved auto-captions behind Pro, watermark free exports, or
want a subscription and your footage in their cloud. Catcap's captions
run offline on your PC, everything (4K included) is free forever, and
optional Patreon donations keep it alive. Full honest comparison in
[POSITIONING.md](POSITIONING.md).

| | Catcap | CapCut | Clipchamp | Filmora | Premiere |
|---|---|---|---|---|---|
| Price | Free (donations) | Pro ~$19.99/mo for captions etc. | Free tier + Microsoft 365 | Paid | Subscription |
| Auto-captions | Free, offline | Pro | Free (cloud) | Paid tiers | Included |
| Watermark / 4K | Never / free | Pro assets / Pro | No / paid | Free tier / paid | No / included |
| Account + upload | None | Yes | Yes | Yes | Yes |
| AI editing via MCP | **Any client** | No | No | No | No |

## What's new in 0.7.0

- **Full audit release** — every MCP tool and app feature traced and
  tested. MCP now rejects bad input with clear errors instead of
  silently storing it, never wipes captions on a bad SRT, and refuses
  to overwrite your project/source files on export.
- **Retiming fixed** — deleting a clip, removing silence/fillers or
  applying a speed ramp now shifts captions, text, graphics, overlays
  and markers to match.
- **Preview honesty** — all overlay tracks and graphics preview
  stacked like the export; caption position/uppercase/word-highlight
  match export; long captions shrink to fit.
- **Friendlier** — shortcuts no longer fire behind modals, caption
  language picker (Auto/English/বাংলা…), confirm before replacing
  captions, folder import goes to the media bin, clearer quality
  labels, honest copy/update feedback.

## What's new in 0.6.0

- **Multi-track timeline freedom** — + Video track (V2, V3…) and
  + Audio track (A2, A3…) buttons, drag media onto any track, drag
  blocks freely with gaps, drag between tracks, hide/mute/lock per
  track. V1 stays the magnetic storyline. Export composites all
  layers and mixes all audio; preview shows the top overlay layer.
- **Logo C** (cat profile, pink backwards cap, play-button eye) is the
  official icon everywhere.
- **QA fixes** — captions/text with apostrophes or % no longer break
  export, animated GIFs import and export, zero-trim clips error
  cleanly instead of corrupt files, overlays can't stretch the
  timeline, NaN/old-project values sanitized, strict SRT parsing.

## What's new in 0.5.1

- **Layout fix**: preview stage now sizes from its container, so it stays
  visible and centered in short or scaled windows; timeline pinned to
  the bottom; first frame shows on import.

## What's new in 0.5.0

- **Creator Tools** (top bar): one-click **Polish**, viral caption styles
  (Bold Pop, Karaoke Highlight, Minimal Clean, Neon Glow, Typewriter),
  **filler-word cutting**, auto punch-in zooms, silence removal with
  preview, templates, graphic overlays, markers + YouTube chapters,
  beat detection, export presets, batch export, long-video → Shorts,
  thumbnail maker, snapshot PNG, GIF export.
- **Audio tools**: noise reduction, voice enhance, loudness normalize,
  music ducking. **Speed ramp** presets. **Auto-reframe** crop.
  **LUT (.cube) import**. Overlay scale/opacity **keyframes**.
- **Welcome screen** + sample project. MCP grew to 18 tools
  (`remove_silence`, `apply_template`, `apply_speed_ramp`, `add_marker`,
  `add_graphic`, `polish_project`, `set_caption_style`, GIF export).

## What's new in 0.4.1

- **Donate fixed**: the Patreon button is enabled out of the box and
  opens https://www.patreon.com/cw/jealousjellyfish09 (with a Copy-link
  fallback). A v0.4.0 bug left it disabled after autosave recovery.
- **MCP button** in the top bar: server status, tool list, copy-ready
  config for any MCP client (Claude, Cursor, VS Code, Windsurf, generic),
  and a one-click **Test MCP** check.
- **Final Cut Pro-inspired workspace** (see UI_RESEARCH.md): Browser
  tabs (Media / Effects / Titles / Captions / Index), searchable
  effects browser, title presets, timeline index, Inspector tabs
  (Video / Audio / Color), hover **skimming**, **Magnetic** timeline
  toggle, role-colored clips with title/overlay/music lanes, viewer
  Fit/100% zoom, and preview audio meters.

## Features

- **Real preview playback with sound** across timeline clips (trim, speed,
  volume, audio fades), image clips, text overlays, background music
- **Timeline**: drag to reorder, drag edges to trim, split at playhead,
  zoom (Ctrl+wheel), playhead snapping, transition markers, music lane
- **Auto-captions, free and offline** (bundled whisper.cpp): one click
  transcribes your timeline, edit every line, word-highlight preview,
  styled burn-in, SRT import/export
- **Effects pack**: glitch, RGB split, film grain, light leak, camera
  shake, zoom punch, reverse, freeze frame, chroma key (green screen),
  background-blur fill for vertical video, smooth slow-mo, blur, sharpen,
  sepia, invert, pixelate, vignette, slow zoom
- **Cinematic grades**: Teal & Orange, Cinematic, Faded Film, Vivid,
  Warm, Cool, Mono, Vintage + brightness/contrast/saturation sliders
- **Transitions**: Fade, Whip pan, Zoom, Glitch, Flash/Dip, Wipe,
  Dissolve, Slide, Circle, Radial, Diagonal
- **Text overlays** with timing, size, color, position and animation
  (Typewriter, Fade, Pop, Slide-up)
- **Overlay / picture-in-picture track** with optional chroma key
- **Per-clip**: trim, speed 0.5–2x, volume, audio fades
- **Undo/redo, keyboard shortcuts** (Space, S, Delete, Ctrl+Z/S/O/I…),
  autosave recovery, toast notifications
- **Export** MP4 H.264 + AAC at 720p / 1080p / **2160p (4K)** — all
  free; 16:9, 9:16 and 1:1 formats; progress bar + cancel
- **Project save/load** as JSON; startup log (`catcap-log.txt`) so failures
  are never silent

## Free forever, donations welcome

Catcap has no Pro tier, no paywall and no watermark — everything,
including 4K export, is free for everyone. It is built by a student;
if it helps you, the **Donate** button in the app opens our Patreon
page: https://www.patreon.com/cw/jealousjellyfish09 See [MONETIZATION.md](MONETIZATION.md) for why Patreon (it can
pay creators in Bangladesh; Paytm/PayPal/Ko-fi/Buy Me a Coffee cannot).

## MCP server (AI agents)

Catcap ships an [MCP](https://modelcontextprotocol.io) server so **any AI
app that supports MCP** — Claude, Cursor, VS Code, Windsurf, and others —
can create projects, add clips/text and export videos programmatically.
Click the **MCP** button in Catcap's top bar, pick your AI app, copy its
config, and run the live test.
See [mcp/README.md](mcp/README.md).

```sh
node mcp/server.js   # stdio MCP server, zero dependencies
```

## Build from source

```sh
npm test                    # unit + MCP + update tests
node scripts/self-test.js   # headless export test (ffmpeg on PATH)
electron .                  # run the app (Electron binary required)
bash scripts/package-windows.sh   # build the Windows zip (bundles FFmpeg + whisper)
bash scripts/build-installer.sh   # build Catcap-Setup-<version>.exe (NSIS)
```

Layout: `main.js` (main process), `preload.js` (safe IPC bridge),
`renderer/` (UI), `src/model.js` (timeline math + export graph),
`src/exporter.js` (probe/thumbnail/export), `src/update.js` (GitHub
Releases update checker), `src/donate.js` (donate URL validation),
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
