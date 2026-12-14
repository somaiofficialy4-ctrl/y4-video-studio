#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./package.json').version")"
NAME="y4-video-studio"
ARCH="amd64"

[[ "$(uname -m)" == "x86_64" ]]
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]

command -v dpkg-deb >/dev/null
command -v sha256sum >/dev/null

STAGE="$(mktemp -d "$ROOT/.y4-package-XXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT

APP="$STAGE/opt/$NAME"
RESOURCE="$APP/resources/app"

mkdir -p \
    "$RESOURCE/dist" \
    "$STAGE/DEBIAN" \
    "$STAGE/usr/bin" \
    "$STAGE/usr/share/applications"

echo "=== COPYING ELECTRON ==="
cp -a node_modules/electron/dist/. "$APP/"

echo "=== COPYING APPLICATION ==="
cp package.json package-lock.json "$RESOURCE/"

for item in \
    main.cjs \
    preload.cjs \
    index.html \
    renderer.js \
    renderer.css \
    motion \
    typography-fonts \
    typography-fonts.py \
    template-thumbnails
do
    cp -a "dist/$item" "$RESOURCE/dist/"
done

echo "=== COPYING PINNED DEPENDENCIES ==="
cp -a node_modules "$RESOURCE/"

# Remove the duplicate Electron runtime.
rm -rf -- "$RESOURCE/node_modules/electron"

# Remove obsolete Electron development launchers.
rm -f --     "$RESOURCE/node_modules/.bin/electron"     "$RESOURCE/node_modules/.bin/install-electron"

# Reject packages containing broken symbolic links.
BROKEN="$(find "$RESOURCE" -xtype l -print)"
if [[ -n "$BROKEN" ]]; then
    printf '%s\n' "$BROKEN"
    echo "Package contains broken symbolic links."
    exit 1
fi

echo "=== CREATING LAUNCHER ==="
cat > "$STAGE/usr/bin/$NAME" <<'LAUNCHER'
#!/bin/sh
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
exec /opt/y4-video-studio/electron \
    /opt/y4-video-studio/resources/app "$@"
LAUNCHER

chmod 755 "$STAGE/usr/bin/$NAME"

cat > "$STAGE/usr/share/applications/$NAME.desktop" <<'DESKTOP'
[Desktop Entry]
Name=Y4 Video Studio
Comment=AI video production and social media growth studio
Exec=/usr/bin/y4-video-studio
Icon=video-x-generic
Terminal=false
Type=Application
Categories=AudioVideo;Video;
DESKTOP

echo "=== PACKAGE METADATA ==="

SIZE="$(du -sk "$STAGE" | cut -f1)"

cat > "$STAGE/DEBIAN/control" <<CONTROL
Package: $NAME
Version: $VERSION
Architecture: $ARCH
Maintainer: Y4 Studio
Section: video
Priority: optional
Installed-Size: $SIZE
Depends: ffmpeg, python3, libgtk-3-0t64 | libgtk-3-0, libnss3, libnspr4, libasound2t64 | libasound2, libgbm1, libxss1, libatomic1, libsecret-1-0
Description: Local-first AI video production studio
 Y4 Video Studio provides video editing, narration,
 rendering, research and social media analytics workflows.
CONTROL

# Preserve sandbox support. Never disable Chromium sandboxing.
chmod 4755 "$APP/chrome-sandbox"

echo "=== BUILDING DEB ==="

mkdir -p release
OUTPUT="release/${NAME}_${VERSION}_${ARCH}.deb"

dpkg-deb \
    --root-owner-group \
    -Zgzip \
    -z3 \
    --build "$STAGE" "$OUTPUT"

(
    cd release
    sha256sum "$(basename "$OUTPUT")" \
        > "$(basename "$OUTPUT").sha256"
)

echo "=== PACKAGE INFORMATION ==="
dpkg-deb --info "$OUTPUT"

echo "=== RELEASE FILES ==="
ls -lh "$OUTPUT" "$OUTPUT.sha256"

echo "=== CHECKSUM VERIFICATION ==="
(
    cd release
    sha256sum -c "$(basename "$OUTPUT").sha256"
)

echo "PACKAGE_BUILD_OK"
