#!/bin/sh
# Builds Atalaia.app and installs it in ~/Applications. Needs the Xcode command line tools (swiftc).
# The app remembers this folder and this node, to turn the daemon on (npm run service -- install).
# Icons: app/icon.png (1024x1024, full-bleed square: macOS rounds it; art with its own margin gets put inside a grey tile) and the menu bar's AtalaiaTemplate(@2x).png.
set -e
cd "$(dirname "$0")"
REPO="$(cd .. && pwd)"
NODE="$(command -v node)"
# Built outside Documents: a synced folder adds file attributes that break the signature.
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/Atalaia.app"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp Info.plist "$OUT/Contents/Info.plist"
VERSION="$(node -p 'require("../package.json").version')"
/usr/libexec/PlistBuddy -c "Add :AtalaiaRepo string $REPO" -c "Add :AtalaiaNode string $NODE" \
  -c "Set :CFBundleShortVersionString $VERSION" "$OUT/Contents/Info.plist"
# Fixa o alvo no mínimo do plist: sem isso o swiftc usa o macOS mais novo do toolchain, que pode
# ser mais novo que o sistema em uso, e o Launch Services se recusa a abrir o app.
MIN_OS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' Info.plist)"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos$MIN_OS" -o "$OUT/Contents/MacOS/Atalaia" Atalaia.swift
if [ -f icon.png ]; then
  SET="$WORK/Atalaia.iconset"
  mkdir -p "$SET"
  for s in 16 32 128 256 512; do
    sips -z $s $s icon.png --out "$SET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) icon.png --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$SET" -o "$OUT/Contents/Resources/Atalaia.icns"
fi
cp AtalaiaTemplate.png AtalaiaTemplate@2x.png "$OUT/Contents/Resources/"
xattr -cr "$OUT"
codesign --force -s - --identifier local.atalaia.app "$OUT"
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/Atalaia.app"
ditto --noextattr --noqtn "$OUT" "$HOME/Applications/Atalaia.app"
echo "$HOME/Applications/Atalaia.app"
