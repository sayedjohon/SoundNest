#!/usr/bin/env bash
set -euo pipefail

MACOS_DIR="/Volumes/Transecnd/projects/soundnest/macos"
APP_BUNDLE="$MACOS_DIR/SoundNest.app"
ICON_SRC="$MACOS_DIR/AppIcon.icns"
SVG_SRC="/Volumes/Transecnd/projects/soundnest/web/src/assets/soundnest-logo.svg"

if [ ! -f "$ICON_SRC" ] && [ -f "$SVG_SRC" ]; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  qlmanage -t -s 1024 -o "$TMP_DIR" "$SVG_SRC" >/dev/null 2>&1
  BASE_PNG="$(find "$TMP_DIR" -name '*.png' | head -n 1)"
  if [ -n "$BASE_PNG" ]; then
    ICONSET="$TMP_DIR/AppIcon.iconset"
    mkdir -p "$ICONSET"
    sips -z 16 16     "$BASE_PNG" --out "$ICONSET/icon_16x16.png"      >/dev/null
    sips -z 32 32     "$BASE_PNG" --out "$ICONSET/icon_16x16@2x.png"   >/dev/null
    sips -z 32 32     "$BASE_PNG" --out "$ICONSET/icon_32x32.png"      >/dev/null
    sips -z 64 64     "$BASE_PNG" --out "$ICONSET/icon_32x32@2x.png"   >/dev/null
    sips -z 128 128   "$BASE_PNG" --out "$ICONSET/icon_128x128.png"    >/dev/null
    sips -z 256 256   "$BASE_PNG" --out "$ICONSET/icon_128x128@2x.png" >/dev/null
    sips -z 256 256   "$BASE_PNG" --out "$ICONSET/icon_256x256.png"    >/dev/null
    sips -z 512 512   "$BASE_PNG" --out "$ICONSET/icon_256x256@2x.png" >/dev/null
    sips -z 512 512   "$BASE_PNG" --out "$ICONSET/icon_512x512.png"    >/dev/null
    sips -z 1024 1024 "$BASE_PNG" --out "$ICONSET/icon_512x512@2x.png" >/dev/null
    iconutil -c icns "$ICONSET" -o "$ICON_SRC"
  fi
fi

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

if [ -f "$ICON_SRC" ]; then
  cp "$ICON_SRC" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
fi

cat > "$APP_BUNDLE/Contents/Info.plist" << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>SoundNest</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>local.soundnest.desktop</string>
  <key>CFBundleName</key>
  <string>SoundNest</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.2.0</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

swiftc -O "$MACOS_DIR/main.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/SoundNest" \
  -framework Cocoa \
  -framework WebKit \
  -framework AVFoundation \
  -framework CoreAudio

touch "$APP_BUNDLE"
echo "Built $APP_BUNDLE successfully!"
ls -lh "$APP_BUNDLE/Contents/MacOS/SoundNest" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
