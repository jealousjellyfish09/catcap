# Catcap MCP server

Use Catcap from **any AI app that supports MCP** — Claude, Cursor,
VS Code, Windsurf, and more. Let AI agents edit video with Catcap: create projects, add clips and text,
apply effects/transitions, and export MP4 — using the exact same project
format and FFmpeg export pipeline as the desktop app.

Zero dependencies, stdio transport, newline-delimited JSON-RPC.

## Run

```sh
node mcp/server.js
```

In the packaged Windows app it lives at `resources/app/mcp/server.js` and
finds the bundled FFmpeg in `resources/ffmpeg/` automatically. From a dev
checkout it uses `ffmpeg`/`ffprobe` on PATH, or set:

```sh
FFMPEG_PATH=/path/to/ffmpeg FFPROBE_PATH=/path/to/ffprobe node mcp/server.js
```

## Tools

| Tool | What it does |
|---|---|
| `get_app_info` | Version, FFmpeg paths, capabilities |
| `probe_media` | Kind, duration, dimensions, audio for a media file |
| `create_project` | New project (`name`, `aspect`, `projectPath`) |
| `add_clip` | Add video/image to timeline (audio → background music) |
| `add_text_overlay` | Timed text overlay (+ `animation`: Typewriter/Fade/Pop/SlideUp) |
| `set_clip_effects` | Filter, effects, transition, adjustments on a clip |
| `list_effects` | All filters, effects, transitions, text animations |
| `add_captions` | Set captions from cues or raw SRT (+ style) |
| `auto_captions` | Offline whisper.cpp auto-captions from clip audio |
| `add_overlay` | Picture-in-picture overlay (+ chroma key) |
| `export_project` | Export MP4 (`720p` / `1080p` / `2160p`) or GIF (`format: "gif"`) |
| `remove_silence` | Cut silent parts from a clip (silencedetect) |
| `apply_template` | ShortsHook / ProductAd / TravelMontage / PodcastClip |
| `apply_speed_ramp` | RampIn / RampOut / SlowMiddle / FastMiddle |
| `add_marker` | Chapter marker + YouTube chapters text |
| `add_graphic` | subscribe / lowerThird / arrow / circle overlay |
| `polish_project` | One-click Polish (audio, grade, ducking, captions) |
| `set_caption_style` | BoldPop / KaraokeHighlight / MinimalClean / NeonGlow / TypewriterCaption |

## In the Catcap app

Click the **MCP** button in Catcap's top bar: it shows server status,
the tool list, copy-ready config for each client below, and a
**Test MCP** button that starts the server and lists its tools.

## Client config — any AI app that supports MCP

Catcap's server is a plain stdio MCP server. It is **not tied to one
AI app**: Claude, Cursor, VS Code, Windsurf, and any other MCP client
can all use it. The only difference between clients is where the config
goes and, for VS Code, the top-level key name.

After installing Catcap with `Catcap-Setup-0.6.0.exe`, the server lives
at `%LOCALAPPDATA%\Programs\Catcap\resources\app\mcp\server.js`
(replace `YourName` below with your Windows username). On Mac the path
is `/Applications/Catcap.app/Contents/Resources/app/mcp/server.js` —
the in-app MCP panel always shows the correct path for your computer.
Bundled FFmpeg
and whisper.cpp are found automatically, no `env` block needed.
Node.js must be installed for the MCP server; the Catcap app itself
does not need it. The AI app must run on the same PC as Catcap.

### Claude (Desktop / Code), Cursor, Windsurf — `mcpServers` JSON

- **Muse:** Settings → Developer → Edit Config.
  **Claude Code:** `Muse mcp add catcap -- node "C:\\Users\\YourName\\AppData\\Local\\Programs\\Catcap\\resources\\app\\mcp\\server.js"`
- **Cursor:** Settings → MCP → Add new MCP server, or
  `~/.cursor/mcp.json` / `.cursor/mcp.json`.
- **Windsurf:** Cascade … menu → MCPs → Open MCP config file
  (`mcp_config.json`), paste, then refresh the MCP list.

```json
{
  "mcpServers": {
    "catcap": {
      "command": "node",
      "args": ["C:\\Users\\YourName\\AppData\\Local\\Programs\\Catcap\\resources\\app\\mcp\\server.js"]
    }
  }
}
```

### VS Code — `servers` key in `.vscode/mcp.json`

VS Code uses `"servers"` (not `"mcpServers"`) plus `"type": "stdio"`.
Paste into `.vscode/mcp.json` in your workspace, or run
**MCP: Add Server** from the Command Palette → Command (stdio).
Then use Copilot Chat in Agent mode.

```json
{
  "servers": {
    "catcap": {
      "type": "stdio",
      "command": "node",
      "args": ["C:\\Users\\YourName\\AppData\\Local\\Programs\\Catcap\\resources\\app\\mcp\\server.js"]
    }
  }
}
```

### Any other MCP client — generic stdio

Add a stdio server with command `node` and one argument, the server
path above. No API key, no account — it runs locally.

### From a dev checkout

```sh
node mcp/server.js
# or, with explicit FFmpeg paths:
FFMPEG_PATH=/path/to/ffmpeg FFPROBE_PATH=/path/to/ffprobe node mcp/server.js
```

Example prompts — tell your AI:

- "Use Catcap MCP: create a 9:16 project from C:\\Videos\\trip.mp4,
  add auto-captions, a WhipPan transition and TealOrange grade, then
  export 1080p."
- "List Catcap effects, then make clip 1 glitch + film grain with a
  Pop text overlay saying 'Day 1'."
- "Add my green-screen clip as a chroma-key overlay in the corner and
  export 4K."

## Example flow

1. `create_project` → `demo.catcap.json`
2. `add_clip` × N (video/image), `add_clip` with an mp3 for music
3. `set_clip_effects` (filter `TealOrange`, effects `{glitch:true}`,
   transition `WhipPan`)
4. `auto_captions` (offline whisper.cpp) or `add_captions` with SRT
5. `add_text_overlay` ("Hello!", 0–3s, Bottom, animation `Pop`)
6. `export_project` → `demo.mp4`
7. Open the same `.catcap.json` in the Catcap app to keep editing by hand.
