#!/bin/bash
# New, private local candidate each run. Never write into a previous build.
set -euo pipefail
cd "$(dirname "$0")/.."
# In a worktree, DISCO_ASSETS names the main checkout, which holds the ignored models, Java libraries and release/.
assets=${DISCO_ASSETS:-$PWD}
# A separate test app needs its own name and ID. macOS and the saved setups follow them.
name=${DISCO_APP_NAME:-Disco Pilot Layout Sync}
id=${DISCO_APP_ID:-com.jrikner.discopilot.layoutsync1215}
label=${DISCO_APP_NAME:-Disco Pilot Compact}
dest=$(mktemp -d "$assets/release/pilot-1218/stage-XXXXXXXX")
echo "$dest"
root="$dest/source"
mkdir -p "$root" "$dest/evidence"
cp -cR src electron scripts index.html package*.json vite.config.js tests public build tools "$root/"
node_modules/.bin/install-electron # npm install no longer downloads it
cp -cR node_modules "$root/"
cp -cR "$assets/public/models" "$root/public/"
cd "$root"
bridge=release/track-intel/bridge
mkdir -p "$bridge" classes
cp -R "$assets/tools/beat-link/target/lib" "$bridge/"
javac --release 17 -cp "$bridge/lib/*" -d classes tools/beat-link/src/main/java/*.java
printf 'Manifest-Version: 1.0\nMain-Class: BeatLinkBridge\nClass-Path:' >bridge.mf
for jar in "$bridge"/lib/*.jar; do printf ' lib/%s' "$(basename "$jar")" >>bridge.mf; done
printf '\n' >>bridge.mf
jar --create --file "$bridge/bridge.jar" --manifest bridge.mf -C classes .
java -jar "$bridge/bridge.jar" --self-test
npm run check:models
node_modules/.bin/vite build
node scripts/prepareCandidate.mjs "$root"
node_modules/.bin/electron-builder --mac "${1:-dir}" --arm64 --publish never -c.directories.output="$dest" -c.extraMetadata.productName="$name" -c.productName="$name" -c.appId="$id" -c.mac.notarize=false -c.npmRebuild=false -c.electronDist="$root/node_modules/electron/dist" -c.mac.signIgnore='[.]pak$' -c.dmg.sign=true -c.dmg.title="$label" -c.dmg.artifactName="$label - Apple Silicon.dmg"
app="$dest/mac-arm64/$name.app"
codesign --verify --deep --strict --verbose=1 "$app"
codesign -dv "$app"
node scripts/verifyCandidate.mjs "$root" "$app" "$dest/evidence"
if [[ ${1:-dir} == dmg ]]; then
  img="$dest/$label - Apple Silicon.dmg"
  codesign --verify --strict "$img"
  hdiutil verify "$img"
  mkdir "$dest/mounted"
  hdiutil attach "$img" -mountpoint "$dest/mounted" -readonly -nobrowse
  trap 'hdiutil detach "$dest/mounted"' EXIT
  codesign --verify --deep --strict "$dest/mounted/$name.app"
  cmp "$app/Contents/Resources/app.asar" "$dest/mounted/$name.app/Contents/Resources/app.asar"
  shasum -a 256 "$img" "$app/Contents/Resources/app.asar" >"$dest/evidence/combined.sha256"
fi
