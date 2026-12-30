# Catcap MCP server

Let AI agents edit video with Catcap: create projects, add clips and text,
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
| `add_text_overlay` | Timed text overlay |
| `set_clip_effects` | Filter, effects, transition, adjustments on a clip |
| `export_project` | Export MP4 (`720p` / `1080p` / `2160p`) |

## Client config

### Muse

```sh
Muse mcp add catcap -- node /absolute/path/to/catcap-electron/mcp/server.js
```

### Muse / Cursor (`mcpServers` JSON)

```json
{
  "mcpServers": {
    "catcap": {
      "command": "node",
      "args": ["/absolute/path/to/catcap-electron/mcp/server.js"],
      "env": {
        "FFMPEG_PATH": "/path/to/ffmpeg",
        "FFPROBE_PATH": "/path/to/ffprobe"
      }
    }
  }
}
```

On Windows with the packaged app, point `args` at
`C:\\Path\\To\\Catcap\\resources\\app\\mcp\\server.js` and drop the `env`
block — bundled FFmpeg is found automatically. (Node must be installed;
a future release may ship a standalone MCP binary.)

## Example flow

1. `create_project` → `demo.catcap.json`
2. `add_clip` × N (video/image), `add_clip` with an mp3 for music
3. `set_clip_effects` (filter `Vivid`, transition `Fade`)
4. `add_text_overlay` ("Hello!", 0–3s, Bottom)
5. `export_project` → `demo.mp4`
6. Open the same `.catcap.json` in the Catcap app to keep editing by hand.
