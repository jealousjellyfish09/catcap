Catcap - your own small video editor
=====================================

HOW TO START
- Installer: double-click Catcap-Setup-0.5.0.exe, click Install, then
  open Catcap from the Start Menu or Desktop shortcut. Uninstall any
  time from Windows Settings > Apps > Catcap.
- Zip: unzip somewhere on your PC (not inside the zip), then
  double-click Catcap.exe.
3. Windows may show a blue SmartScreen warning because Catcap is not
   signed with a paid certificate. Click "More info", then "Run anyway".
4. That's it. FFmpeg (the free video engine) is already included in
   this package, so Catcap works offline from the first launch.
   No downloads, no setup.

HOW TO EDIT
- Click "Import" (or drag files into the window) to add video,
  images or music. Clips appear on the timeline at the bottom.
- Press Play to preview with sound. Click or drag on the timeline to
  move around. Spacebar also plays/pauses.
- Click a clip to select it, then change trim, speed, volume, filters,
  effects and the transition to the next clip on the right side.
- "Split" cuts the clip where the orange playhead line is.
- "Add text" puts words over your video. Set when they appear, their
  size, color and position on the right side.
- Music: import an audio file, click "Set music" next to it, and set
  its volume on the left side.
- Choose Format (16:9 wide, 9:16 vertical for phones, 1:1 square) and
  Quality at the top, then click "Export".
- Captions: press "Captions" for free offline auto-captions, edit the
  lines, style them, or import/export .srt subtitles.
- Effects: glitch, RGB split, film grain, light leak, shake, zoom
  punch, reverse, freeze frame, green screen (chroma key), background
  blur, smooth slow-mo, cinematic grades, whip/zoom/glitch transitions,
  animated text, and picture-in-picture overlays.

PRO MOVES
- Drag clips on the timeline to reorder them; drag a clip's left or
  right edge to trim it. Double-click media (or drag it onto the
  timeline) to add it. Ctrl + mouse wheel zooms the timeline.
- Undo/redo buttons are at the top left. Catcap autosaves your project
  as you edit and restores it next time you open the app. An orange dot
  on Save means you have unsaved changes.

KEYBOARD SHORTCUTS
  Space            Play / pause
  S                Split clip at playhead
  Delete           Delete selected clip
  Ctrl+Z           Undo
  Ctrl+Shift+Z     Redo
  Ctrl+S           Save project
  Ctrl+O           Open project
  Ctrl+I           Import media
  Left / Right     Move playhead 1 second (Shift: 5 seconds)
  Home / End       Go to start / end
  Ctrl + wheel     Zoom timeline
(The ? button at the top right shows this list inside the app.)

GOOD TO KNOW
- Save your work with "Save project"; open it again with "Open project".
- Preview transitions are approximate. The exported video blends them
  exactly.
- If Catcap ever fails to start, it writes what happened into
  catcap-log.txt in this folder. Send that file to Pax.

UPDATES, DONATE, AND AI AGENTS
- When a new Catcap version is released on GitHub, a popup tells you on
  startup. The circular-arrow button at the top checks any time.
- Catcap is free forever: every feature including 4K export, no
  watermark, no paywall. The Donate button (heart, top bar) opens the
  Patreon page if you want to support development.
- AI tools can drive Catcap through its MCP server:
  resources/app/mcp/server.js (see the GitHub repo's mcp/README.md).

Catcap is original software. FFmpeg is bundled from gyan.dev under its
own license (see LICENSE-FFmpeg.txt). Electron and Chromium licenses
are in the LICENSE files in this folder.
