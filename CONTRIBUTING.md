# Contributing to Catcap

Thanks for helping make Catcap better!

## Dev setup

```sh
npm test                    # unit + MCP + update tests (needs ffmpeg on PATH)
node scripts/self-test.js   # headless export test
electron .                  # run the app
bash scripts/package-windows.sh   # Windows release zip (bundles FFmpeg)
```

## Ground rules

- Keep Catcap fully free: no watermarks, no paywall, no Pro tier.
  Funding is optional donations only (Donate button / Patreon).
- No code, assets or branding from other video editors. Original only.
- FFmpeg binaries are never committed; the packaging script fetches the
  pinned, checksum-verified build.
- Renderer stays sandboxed (`contextIsolation`, no `nodeIntegration`);
  new capabilities go through `preload.js` IPC.
- Add/extend tests in `test/` for model, history, update, donate or MCP changes.

## Releases

Bump `version` in `package.json`, commit, tag `vX.Y.Z`, push the tag.
GitHub Actions builds the Windows zip and publishes a GitHub Release;
installed Catcap apps then show the update popup automatically.
