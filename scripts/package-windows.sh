#!/usr/bin/env bash
# Assemble Catcap-Electron-Windows.zip:
#   official Electron win32-x64 + Catcap app + BUNDLED FFmpeg/ffprobe
#   (gyan.dev 9.1 essentials, SHA-256 verified) in resources/ffmpeg/.
# No first-run download needed. Env overrides for CI:
#   DOWNLOADS, OUT, ELECTRON_VERSION, ICON_EXE, FORCE_EMBED_ICON
set -euo pipefail
ELECTRON_VERSION="${ELECTRON_VERSION:-45.8.2}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DOWNLOADS="${DOWNLOADS:-$HOME/workspace/tools/downloads}"
ZIP_IN="$DOWNLOADS/electron-$ELECTRON_VERSION-electron-v$ELECTRON_VERSION-win32-x64.zip"
[ -f "$ZIP_IN" ] || ZIP_IN="$DOWNLOADS/electron-v$ELECTRON_VERSION-win32-x64.zip"
FFMPEG_ZIP="$DOWNLOADS/ffmpeg-9.1-essentials_build.zip"
FFMPEG_SHA256="b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"
FFMPEG_URL="https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip"
OUT="${OUT:-$HOME/workspace/capcut-clone/Catcap-Electron-Windows.zip}"
STAGE="$(dirname "$OUT")/.catcap-electron-pkg"
# unzip via python3 (Git Bash on windows-latest has no unzip)
xzip() { python3 - "$@" <<'PYEOF'
import sys, zipfile, fnmatch, os
args=sys.argv[1:]; dest='.'; patterns=[]
i=0
while i < len(args):
    a=args[i]
    if a=='-d': dest=args[i+1]; i+=2
    elif a in ('-q','-o','-j'): i+=1
    else: patterns.append(a); i+=1
zpath=patterns[0]; pats=patterns[1:]
os.makedirs(dest, exist_ok=True)
with zipfile.ZipFile(zpath) as z:
    for n in z.namelist():
        if pats and not any(fnmatch.fnmatch(n,p) for p in pats): continue
        if '-j' in args:
            out=os.path.join(dest, os.path.basename(n))
            if n.endswith('/'): continue
            open(out,'wb').write(z.read(n))
        else:
            z.extract(n, dest)
PYEOF
}
rm -rf "$STAGE"; mkdir -p "$STAGE/Catcap" "$DOWNLOADS"

# --- FFmpeg: verify pinned archive, download if missing ---
if [ ! -f "$FFMPEG_ZIP" ]; then
  echo "Downloading FFmpeg essentials..."
  curl -fL "$FFMPEG_URL" -o "$FFMPEG_ZIP"
fi
echo "$FFMPEG_SHA256  $FFMPEG_ZIP" | sha256sum -c -

xzip "$ZIP_IN" -d "$STAGE/Catcap"
cd "$STAGE/Catcap"
mv electron.exe Catcap.exe
# Logo C embedded into Catcap.exe (resedit from assets/icon.ico) so the
# exe, taskbar and shortcuts show the new logo, not stock Electron/old cat.
ICON_EXE="${ICON_EXE:-$HOME/workspace/capcut-clone/.Catcap-icon.exe}"
if [ -f "$ICON_EXE" ] && [ -z "${FORCE_EMBED_ICON:-}" ]; then
  cp "$ICON_EXE" Catcap.exe; echo "Using prebuilt icon-embedded Catcap.exe"
else
  RESEDIT_DIR="$(mktemp -d)"
  npm install --prefix "$RESEDIT_DIR" --no-audit --no-fund resedit@3.1.1 >/dev/null
  RESEDIT_PATH="$RESEDIT_DIR/node_modules/resedit" node \
    "$ROOT/scripts/embed-icon.js" Catcap.exe "$ROOT/assets/icon.ico" \
    Catcap-icon.exe
  mv Catcap-icon.exe Catcap.exe
  rm -rf "$RESEDIT_DIR"
  echo "Embedded Logo C into Catcap.exe"
fi
# Ship icon.ico in the install dir; NSIS shortcuts point at it explicitly
# (survives exe icon cache issues).
cp "$ROOT/assets/icon.ico" icon.ico
find locales -name "*.pak" ! -name "en-US.pak" -delete
rm -f resources/default_app.asar
mkdir -p resources/app resources/ffmpeg resources/whisper

# --- Bundled FFmpeg (v3: works offline, no setup screen) ---
xzip -o "$FFMPEG_ZIP" \
  'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe' \
  'ffmpeg-9.1-essentials_build/bin/ffprobe.exe' -d "$STAGE/ffmpeg-extract"
cp "$STAGE/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe" \
   "$STAGE/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffprobe.exe" \
   resources/ffmpeg/
rm -rf "$STAGE/ffmpeg-extract"

# --- Bundled whisper.cpp auto-captions (MIT, b5907 + tiny-q5_1 model) ---
WHISPER_ZIP="$DOWNLOADS/whisper-bin-x64-b5907.zip"
WHISPER_SHA256="ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b"
WHISPER_URL="https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip"
MODEL_BIN="$DOWNLOADS/ggml-tiny-q5_1.bin"
MODEL_SHA256="818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin"
[ -f "$WHISPER_ZIP" ] || curl -fL "$WHISPER_URL" -o "$WHISPER_ZIP"
[ -f "$MODEL_BIN" ] || curl -fL "$MODEL_URL" -o "$MODEL_BIN"
echo "$WHISPER_SHA256  $WHISPER_ZIP" | sha256sum -c -
echo "$MODEL_SHA256  $MODEL_BIN" | sha256sum -c -
xzip -o -j "$WHISPER_ZIP" \
  'Release/whisper-cli.exe' 'Release/whisper.dll' 'Release/ggml.dll' \
  'Release/ggml-base.dll' 'Release/ggml-cpu-*.dll' -d resources/whisper/
cp "$MODEL_BIN" resources/whisper/

# --- App files (incl. MCP server; no tests/screenshots/vendor) ---
cp "$ROOT/package.json" "$ROOT/main.js" "$ROOT/preload.js" \
   "$ROOT/README.md" "$ROOT/MONETIZATION.md" "$ROOT/EFFECTS_RESEARCH.md" "$ROOT/UI_RESEARCH.md" resources/app/
cp -r "$ROOT/src" "$ROOT/renderer" "$ROOT/assets" "$ROOT/mcp" resources/app/
rm -f resources/app/assets/icon.ico

# --- User-facing docs and licenses ---
cp "$ROOT/packaging/README.txt" README.txt
cp "$ROOT/packaging/LICENSE-Catcap.txt" LICENSE-Catcap.txt
cp "$ROOT/packaging/LICENSE-FFmpeg.txt" LICENSE-FFmpeg.txt
cp "$ROOT/packaging/THIRD-PARTY-NOTICES.txt" THIRD-PARTY-NOTICES.txt
mv LICENSE LICENSE-Electron.txt

cd "$STAGE"
rm -f "$OUT"
python3 - "$OUT" <<'PY'
import sys, zipfile, os
out = sys.argv[1]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk('Catcap'):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, p)
print('zipped', out)
PY
if [ -n "${KEEP_STAGE:-}" ]; then echo "Stage kept at $STAGE/Catcap"; else rm -rf "$STAGE"; fi
ls -lh "$OUT"
sha256sum "$OUT"
python3 -m zipfile -t "$OUT" && echo "zip OK"
python3 -m zipfile -l "$OUT" | grep -E "ffmpeg.exe|ffprobe.exe|whisper-cli.exe|ggml-tiny|mcp/server|Catcap.exe"
