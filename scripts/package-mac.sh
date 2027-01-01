#!/usr/bin/env bash
# Assemble Catcap-Mac-<version>.zip containing Catcap.app (Apple Silicon):
#   official Electron darwin-arm64 + Catcap app + BUNDLED FFmpeg/ffprobe
#   (Martin Riedl static builds 9.0.2 arm64, SHA-256 pinned below) +
#   whisper tiny model. whisper-cli: official ggml-org publishes no macOS
#   CLI binary, so CI builds it from pinned source and passes WHISPER_DIR
#   (dir containing whisper-cli + dylibs); local Linux builds ship the
#   model only and the app says so honestly.
# Unsigned/unnotarized (zero budget): README-MAC.txt has Gatekeeper steps.
# Env overrides: DOWNLOADS, OUT, ELECTRON_VERSION, WHISPER_DIR
set -euo pipefail
ELECTRON_VERSION="${ELECTRON_VERSION:-45.8.2}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(python3 -c "import json;print(json.load(open('$ROOT/package.json'))['version'])")"
DOWNLOADS="${DOWNLOADS:-$HOME/workspace/tools/downloads}"
OUT="${OUT:-$HOME/workspace/capcut-clone/Catcap-Mac-$VERSION.zip}"
STAGE="$(dirname "$OUT")/.catcap-mac-pkg"
mkdir -p "$DOWNLOADS"
rm -rf "$STAGE"; mkdir -p "$STAGE"

fetch() { # url file sha256
  [ -f "$DOWNLOADS/$2" ] || curl -fL "$1" -o "$DOWNLOADS/$2"
  echo "$3  $DOWNLOADS/$2" | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -)
}
fetch "https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION/electron-v$ELECTRON_VERSION-darwin-arm64.zip" \
  "electron-v$ELECTRON_VERSION-darwin-arm64.zip" \
  "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e"
# FFmpeg 9.0.2 arm64 static (Martin Riedl build server, GPL build w/ libx264)
fetch "https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffmpeg.zip" \
  "ffmpeg-mac-arm64-mr.zip" \
  "c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924"
fetch "https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffprobe.zip" \
  "ffprobe-mac-arm64-mr.zip" \
  "fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6"
fetch "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin" \
  "ggml-tiny-q5_1.bin" \
  "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"

cd "$STAGE"
unzip -q "$DOWNLOADS/electron-v$ELECTRON_VERSION-darwin-arm64.zip"
mv Electron.app Catcap.app
APP="$STAGE/Catcap.app"
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/Catcap"
# Rename helper apps the way electron-packager does.
for suffix in "" " (GPU)" " (Plugin)" " (Renderer)"; do
  old="$APP/Contents/Frameworks/Electron Helper$suffix.app"
  new="$APP/Contents/Frameworks/Catcap Helper$suffix.app"
  mv "$old" "$new"
  mv "$new/Contents/MacOS/Electron Helper$suffix" \
     "$new/Contents/MacOS/Catcap Helper$suffix"
done
rm -f "$APP/Contents/Resources/default_app.asar" \
      "$APP/Contents/Resources/electron.icns"
find "$APP/Contents/Resources" -maxdepth 1 -name "*.lproj" \
  ! -name "en.lproj" ! -name "en_GB.lproj" -exec rm -rf {} +
mkdir -p "$APP/Contents/Resources/app" "$APP/Contents/Resources/ffmpeg" \
         "$APP/Contents/Resources/whisper"
unzip -q -o -j "$DOWNLOADS/ffmpeg-mac-arm64-mr.zip" ffmpeg \
  -d "$APP/Contents/Resources/ffmpeg/"
unzip -q -o -j "$DOWNLOADS/ffprobe-mac-arm64-mr.zip" ffprobe \
  -d "$APP/Contents/Resources/ffmpeg/"
chmod +x "$APP/Contents/Resources/ffmpeg/ffmpeg" \
         "$APP/Contents/Resources/ffmpeg/ffprobe" \
         "$APP/Contents/MacOS/Catcap"
cp "$DOWNLOADS/ggml-tiny-q5_1.bin" "$APP/Contents/Resources/whisper/"
if [ -n "${WHISPER_DIR:-}" ] && [ -f "$WHISPER_DIR/whisper-cli" ]; then
  cp "$WHISPER_DIR/whisper-cli" "$APP/Contents/Resources/whisper/"
  cp "$WHISPER_DIR"/*.dylib "$APP/Contents/Resources/whisper/" 2>/dev/null || true
  chmod +x "$APP/Contents/Resources/whisper/whisper-cli"
  echo "Bundled whisper-cli from $WHISPER_DIR"
else
  echo "NOTE: no WHISPER_DIR - shipping captions model only (CI builds whisper-cli)"
fi

# App files (incl. MCP server; no tests/screenshots/vendor)
cp "$ROOT/package.json" "$ROOT/main.js" "$ROOT/preload.js" \
   "$ROOT/README.md" "$ROOT/POSITIONING.md" "$ROOT/MONETIZATION.md" \
   "$ROOT/EFFECTS_RESEARCH.md" "$ROOT/UI_RESEARCH.md" \
   "$APP/Contents/Resources/app/"
cp -r "$ROOT/src" "$ROOT/renderer" "$ROOT/assets" "$ROOT/mcp" \
  "$APP/Contents/Resources/app/"
rm -f "$APP/Contents/Resources/app/assets/icon.ico"

# Icon (.icns from the pink-cap logo) + Info.plist rewrite
python3 "$ROOT/scripts/make-icns.py" "$ROOT/assets/icon-1024.png" \
  "$APP/Contents/Resources/catcap.icns"
python3 - "$APP" "$VERSION" <<'PY'
import plistlib, sys, os
app, version = sys.argv[1], sys.argv[2]
p = os.path.join(app, 'Contents/Info.plist')
d = plistlib.load(open(p, 'rb'))
d.update({
  'CFBundleName': 'Catcap', 'CFBundleDisplayName': 'Catcap',
  'CFBundleExecutable': 'Catcap',
  'CFBundleIdentifier': 'io.github.jealousjellyfish09.catcap',
  'CFBundleIconFile': 'catcap.icns',
  'CFBundleShortVersionString': version, 'CFBundleVersion': version,
  'LSApplicationCategoryType': 'public.app-category.video',
  'NSHumanReadableCopyright': 'Catcap - free forever video editor',
})
d.pop('ElectronAsarIntegrity', None)
plistlib.dump(d, open(p, 'wb'))
for suffix in ['', ' (GPU)', ' (Plugin)', ' (Renderer)']:
    hp = os.path.join(app, 'Contents/Frameworks',
                      f'Catcap Helper{suffix}.app/Contents/Info.plist')
    h = plistlib.load(open(hp, 'rb'))
    h['CFBundleName'] = f'Catcap Helper{suffix}'
    h['CFBundleDisplayName'] = f'Catcap Helper{suffix}'
    h['CFBundleExecutable'] = f'Catcap Helper{suffix}'
    h['CFBundleIdentifier'] = ('io.github.jealousjellyfish09.catcap.helper' +
      suffix.strip(' ()').lower())
    plistlib.dump(h, open(hp, 'wb'))
print('Info.plist rewritten for Catcap', version)
PY

cp "$ROOT/packaging/README-MAC.txt" "$STAGE/README-MAC.txt"
cp "$ROOT/packaging/LICENSE-Catcap.txt" "$STAGE/LICENSE-Catcap.txt"
cp "$ROOT/packaging/LICENSE-FFmpeg.txt" "$STAGE/LICENSE-FFmpeg.txt"
cp "$ROOT/packaging/THIRD-PARTY-NOTICES.txt" "$STAGE/THIRD-PARTY-NOTICES.txt"
[ -f "$STAGE/LICENSE" ] && mv "$STAGE/LICENSE" "$STAGE/LICENSE-Electron.txt" || true
[ -f "$STAGE/LICENSES.chromium.html" ] || true

# Ad-hoc signature (CI on macOS): lets Gatekeeper offer right-click Open
# instead of "damaged". Still unsigned/unnotarized for distribution.
if [ "$(uname)" = "Darwin" ] && command -v codesign >/dev/null; then
  codesign --force --deep --sign - "$APP" && echo "Ad-hoc signed Catcap.app"
fi
rm -f "$OUT"
cd "$STAGE" && zip -qry "$OUT" Catcap.app README-MAC.txt \
  LICENSE-Catcap.txt LICENSE-FFmpeg.txt THIRD-PARTY-NOTICES.txt \
  $(ls LICENSE LICENSES.chromium.html 2>/dev/null || true)
if [ -n "${KEEP_STAGE:-}" ]; then echo "Stage kept at $STAGE"; else rm -rf "$STAGE"; fi
ls -lh "$OUT"
(sha256sum "$OUT" 2>/dev/null || shasum -a 256 "$OUT")
unzip -t "$OUT" | tail -2
unzip -l "$OUT" | grep -E "MacOS/Catcap$|ffmpeg$|ffprobe$|ggml-tiny|mcp/server|catcap.icns|README-MAC" || true
