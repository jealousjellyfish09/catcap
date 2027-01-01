#!/usr/bin/env bash
# Build Catcap-Setup-<version>.exe (real NSIS installer) + portable zip.
# Requires makensis (NSIS 3): Linux `apt install nsis`, Windows NSIS install,
# or GitHub Actions windows-latest with `choco install nsis` / preinstalled.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
OUT_DIR="${OUT_DIR:-$HOME/workspace/capcut-clone}"
ZIP_OUT="$OUT_DIR/Catcap-Electron-Windows.zip"
SETUP_OUT="$OUT_DIR/Catcap-Setup-$VERSION.exe"

command -v makensis >/dev/null || {
  echo "makensis not found. Install NSIS 3 (apt install nsis / nsis.sourceforge.io)." >&2
  exit 1
}

# Package zip and keep the staged app folder for the installer payload.
KEEP_STAGE=1 OUT="$ZIP_OUT" bash "$ROOT/scripts/package-windows.sh"
STAGE="$(dirname "$ZIP_OUT")/.catcap-electron-pkg/Catcap"
[ -f "$STAGE/Catcap.exe" ] || { echo "Staged app missing at $STAGE" >&2; exit 1; }

makensis -V2 \
  -DVERSION="$VERSION" \
  -DSTAGE_DIR="$STAGE" \
  -DOUT_FILE="$SETUP_OUT" \
  -DICON_FILE="$ROOT/assets/icon.ico" \
  "$ROOT/packaging/installer.nsi"

rm -rf "$(dirname "$ZIP_OUT")/.catcap-electron-pkg"
ls -lh "$SETUP_OUT" "$ZIP_OUT"
sha256sum "$SETUP_OUT" "$ZIP_OUT"
file "$SETUP_OUT" || true
