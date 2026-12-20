#!/bin/bash
# New, private local candidate each run. Never write into a previous build.
set -euo pipefail
cd "$(dirname "$0")/.."
dest=$(mktemp -d "$PWD/release/pilot-1218/stage-XXXXXXXX")
echo "$dest"
root="$dest/source"
mkdir -p "$root" "$dest/evidence"
cp -cR src electron scripts index.html package*.json vite.config.js tests public build tools "$root/"
cp -cR node_modules "$root/"
cd "$root"
bridge=release/track-intel/bridge
mkdir -p "$bridge" classes
cp -R tools/beat-link/target/lib "$bridge/"
javac --release 17 -cp "$bridge/lib/*" -d classes tools/beat-link/src/main/java/*.java
printf 'Manifest-Version: 1.0\nMain-Class: BeatLinkBridge\nClass-Path:' >bridge.mf
for jar in "$bridge"/lib/*.jar; do printf ' lib/%s' "$(basename "$jar")" >>bridge.mf; done
printf '\n' >>bridge.mf
jar --create --file "$bridge/bridge.jar" --manifest bridge.mf -C classes .
java -jar "$bridge/bridge.jar" --self-test
npm run check:models
node_modules/.bin/vite build
node scripts/prepareCandidate.mjs "$root"
name='Disco Pilot Layout Sync'
node_modules/.bin/electron-builder --mac "${1:-dir}" --arm64 --publish never -c.directories.output="$dest" -c.extraMetadata.productName="$name" -c.productName="$name" -c.appId=com.jrikner.discopilot.layoutsync1215 -c.mac.notarize=false -c.npmRebuild=false -c.electronDist="$root/node_modules/electron/dist" -c.mac.signIgnore='[.]pak$' -c.dmg.sign=true -c.dmg.title="Disco Pilot Compact" -c.dmg.artifactName="Disco Pilot Compact - Apple Silicon.dmg"
app="$dest/mac-arm64/$name.app"
codesign --verify --deep --strict --verbose=1 "$app"
codesign -dv "$app"
node scripts/verifyCandidate.mjs "$root" "$app" "$dest/evidence"
if [[ ${1:-dir} == dmg ]]; then
  img="$dest/Disco Pilot Compact - Apple Silicon.dmg"
  codesign --verify --strict "$img"
  hdiutil verify "$img"
  mkdir "$dest/mounted"
  hdiutil attach "$img" -mountpoint "$dest/mounted" -readonly -nobrowse
  trap 'hdiutil detach "$dest/mounted"' EXIT
  codesign --verify --deep --strict "$dest/mounted/$name.app"
  cmp "$app/Contents/Resources/app.asar" "$dest/mounted/$name.app/Contents/Resources/app.asar"
  shasum -a 256 "$img" "$app/Contents/Resources/app.asar" >"$dest/evidence/combined.sha256"
fi
