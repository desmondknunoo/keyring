#!/bin/bash
# Build build/icon.icns from build/icon-1024.png
set -euo pipefail
cd "$(dirname "$0")/.."

SRC=build/icon-1024.png
SET=build/icon.iconset
rm -rf "$SET" && mkdir -p "$SET"

gen() { # src_size out_name
  sips -z "$1" "$1" "$SRC" --out "$SET/$2" >/dev/null
}

gen 16    icon_16x16.png
gen 32    icon_16x16@2x.png
gen 32    icon_32x32.png
gen 64    icon_32x32@2x.png
gen 128   icon_128x128.png
gen 256   icon_128x128@2x.png
gen 256   icon_256x256.png
gen 512   icon_256x256@2x.png
gen 512   icon_512x512.png
gen 1024  icon_512x512@2x.png

iconutil -c icns "$SET" -o build/icon.icns
rm -rf "$SET"
echo "wrote build/icon.icns"
