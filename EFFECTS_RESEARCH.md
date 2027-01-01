# Catcap v0.4 effects research (2026-12-30)

User direction: CapCut-like features for videographers, effects from online/GitHub
resources, and a real installable Windows app (download -> install), all free.

## What videographers demand in 2026 (web research)
- **Auto-captions are #1** — no effect outperforms captions; ~80% watch muted.
  CapCut moved multi-language/high-precision captions behind Pro, driving
  alternative-hunting. Sources: arwriterai.com best CapCut effects 2026,
  sheetly.org CapCut cheat sheet, mobileappdaily CapCut review 2026.
- **Speed ramp / velocity** — single most effective retention tool; flash
  transition, keyframed zoom, low-intensity glitch/RGB split next.
- **Mood effects**: light leaks, chromatic aberration, film grain, blur,
  teal-and-orange grade, faded film/VHS.
- **Impact**: camera shake, zoom punch, freeze frame, flash on beat.
- **Tools**: chroma key (green screen), background removal/blur, smooth
  slow-motion (optical flow), reverse, split screen / overlay PiP, beat sync,
  text animation (typewriter, text slam/pop), templates.
- **Hated**: paywall surprises at export, watermarks, billing traps,
  features moved free->Pro. Catcap answer: everything free, donate button.

## Permissively licensed GitHub resources used / considered
- **whisper.cpp** (ggml-org, MIT) — offline auto-captions. Official Windows
  x64 binary `whisper-bin-x64.zip` (build b5907) + `ggml-tiny-q5_1.bin`
  model (31 MB, MIT weights) bundled. Verified locally: Linux build of the
  same release transcribed the JFK sample correctly in ~2.6 s.
  SHA-256 win zip `ecca07b2...582b`, model `81871056...3d7`.
- **FFmpeg** (already bundled, gyan.dev GPL build as separate process) —
  xfade transitions, chromakey, rgbashift/chromashift, noise (grain),
  minterpolate (smooth slow-mo), reverse/areverse, zoompan, crop shake,
  colorbalance/curves grades, drawtext captions/text animation.
- OpenCut (MIT) — reference for CapCut-alternative UX, no code copied.
- MediaPipe (Apache-2.0) background removal — deferred (model/runtime size).
- GPL editors (Shotcut/Kdenlive/Olive/LosslessCut) — learn only, no code copied.
- No ByteDance/CapCut code, assets or branding anywhere; original implementation.

## v0.4 build decision
Implement: auto-captions (whisper.cpp + SRT import/edit/export + styled
burn-in + word-highlight preview), effects pack (glitch, RGB split, film
grain, light leak, shake, zoom punch, reverse, freeze frame, chroma key,
background blur fill, smooth slow-mo, cinematic grades), more transitions
(whip/smooth, zoom, pixelize glitch, dip black/white, wipe, dissolve,
slide up/down, circle close), text animations (typewriter, fade, pop,
slide-up), overlay/PiP track, beat markers from music onset approximation
(deferred if not validating), and a real NSIS Windows installer
(Catcap-Setup-0.4.0.exe: per-user install, Start Menu + desktop shortcuts,
uninstaller) built with makensis on Linux.
