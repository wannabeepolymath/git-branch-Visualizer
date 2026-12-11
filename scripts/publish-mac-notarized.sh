#!/usr/bin/env bash
# Build a signed + notarized universal macOS app, then replace the macOS files
# (dmg, updater tarball + .sig, latest.json) in the existing GitHub release
# for the current version. Linux assets and release notes are left untouched.
#
# Export before running:
#   APPLE_ID            Apple ID email
#   APPLE_APP_PASSWORD  app-specific password
#   APPLE_TEAM_ID       10-character Apple Developer team ID
#   APPLE_SIGNING_IDENTITY     (default: the "Developer ID Application" identity
#                              for APPLE_TEAM_ID found in your keychain)
#   TAURI_SIGNING_PRIVATE_KEY  (default: contents of ~/.tauri/branch-visualizer.key)
#
# Usage:
#   bun run release check   # verify everything, change nothing
#   bun run release yes     # build, notarize, upload
set -euo pipefail

MODE="${1:-}"
case "$MODE" in
  check|yes) ;;
  *) echo "Usage: bun run release check|yes"; exit 2 ;;
esac

cd "$(dirname "$0")/.."

: "${APPLE_ID:?export APPLE_ID first}"
: "${APPLE_APP_PASSWORD:?export APPLE_APP_PASSWORD first}"
: "${APPLE_TEAM_ID:?export APPLE_TEAM_ID first}"
# Tauri's notarizer reads APPLE_PASSWORD.
export APPLE_ID APPLE_PASSWORD="$APPLE_APP_PASSWORD"
export APPLE_TEAM_ID
if [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
  APPLE_SIGNING_IDENTITY=$(security find-identity -v -p codesigning \
    | sed -n "s/.*\"\(Developer ID Application: .* ($APPLE_TEAM_ID)\)\"$/\1/p" | head -1)
fi
export APPLE_SIGNING_IDENTITY
KEY_FILE=~/.tauri/branch-visualizer.key
if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  [ -f "$KEY_FILE" ] || { echo "Updater key not found: $KEY_FILE"; exit 1; }
  TAURI_SIGNING_PRIVATE_KEY=$(cat "$KEY_FILE")
fi
export TAURI_SIGNING_PRIVATE_KEY
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
# Homebrew's rustc lacks the x86_64 std needed for the universal build.
export PATH="$HOME/.cargo/bin:$PATH"

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok() { printf '  ok  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; exit 1; }

VERSION=$(jq -r .version src-tauri/tauri.conf.json)
PRODUCT=$(jq -r .productName src-tauri/tauri.conf.json)
TAG="v$VERSION"
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
B=src-tauri/target/universal-apple-darwin/release/bundle
DMG="$B/dmg/${PRODUCT}_${VERSION}_universal.dmg"
APP="$B/macos/$PRODUCT.app"
# GitHub turns spaces in asset names into dots.
P=${PRODUCT// /.}
DMG_ASSET="${P}_${VERSION}_universal.dmg"
TGZ_ASSET="${P}_universal.app.tar.gz"

step "Preflight: $REPO $TAG"
[ -n "$APPLE_SIGNING_IDENTITY" ] || fail "no Developer ID Application identity for team $APPLE_TEAM_ID in keychain"
[ "$(jq -r .version package.json)" = "$VERSION" ] || fail "package.json version != tauri.conf.json $VERSION"
ok "version $VERSION"
security find-identity -v -p codesigning | grep -qF "$APPLE_SIGNING_IDENTITY" || fail "signing identity not in keychain: $APPLE_SIGNING_IDENTITY"
ok "signing identity"
rustup target list --installed | grep -qx x86_64-apple-darwin || fail "run: rustup target add x86_64-apple-darwin"
ok "rust targets"
gh auth status >/dev/null 2>&1 || fail "gh not logged in (gh auth login)"
EXISTING=$(gh release view "$TAG" -R "$REPO" --json assets -q '.assets[].name') || fail "release $TAG not found"
for a in "$DMG_ASSET" "$TGZ_ASSET" "$TGZ_ASSET.sig" latest.json; do
  grep -qxF "$a" <<<"$EXISTING" || fail "release $TAG has no asset named $a; refusing to add new ones"
done
ok "release $TAG has all 4 assets to replace"
# The workflow's two legs race on latest.json; the patch below only swaps existing
# darwin signatures, so a file without them would ship with Macs never updating.
gh release download "$TAG" -R "$REPO" -p latest.json -O - | jq -e '.platforms | has("darwin-aarch64")' >/dev/null \
  || fail "latest.json has no darwin entries (see release.md: Troubleshooting)"
ok "latest.json has darwin entries"
# Authenticates against Apple's notary service without submitting anything.
xcrun notarytool history --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD" >/dev/null 2>&1 \
  || fail "Apple rejected APPLE_ID / APPLE_APP_PASSWORD / APPLE_TEAM_ID"
ok "Apple notary credentials"

if [ "$MODE" = check ]; then
  echo; echo "All checks passed. Run: bun run release yes"
  exit 0
fi

step "Build, sign and notarize the app"
rm -rf "$B"
bun run tauri build --target universal-apple-darwin --config src-tauri/tauri.release.conf.json

step "Notarize and staple the DMG"
OUT=$(xcrun notarytool submit "$DMG" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD" --wait)
echo "$OUT"
grep -q 'status: Accepted' <<<"$OUT" || { echo "DMG notarization not accepted (see 'xcrun notarytool log <id>')."; exit 1; }
xcrun stapler staple "$DMG"

A=$(mktemp -d /tmp/bv-notarized.XXXXXX)
trap 'rm -rf "$A"' EXIT
cp "$DMG" "$A/$DMG_ASSET"
cp "$APP.tar.gz" "$A/$TGZ_ASSET"
cp "$APP.tar.gz.sig" "$A/$TGZ_ASSET.sig"

step "Verify"
OUT=$(spctl -a -vvv -t exec "$APP" 2>&1) || true
echo "$OUT"
grep -q 'source=Notarized Developer ID' <<<"$OUT" || { echo "App is not notarized."; exit 1; }
xcrun stapler validate "$APP"
xcrun stapler validate "$A/$DMG_ASSET"
mkdir "$A/x" && tar -xzf "$A/$TGZ_ASSET" -C "$A/x"
xcrun stapler validate "$A/x/$PRODUCT.app"   # the app inside the updater tarball

step "Patch latest.json (macOS signatures only)"
gh release download "$TAG" -R "$REPO" -p latest.json -D "$A/old"
jq --rawfile s "$A/$TGZ_ASSET.sig" \
  '.platforms |= with_entries(if (.key|startswith("darwin")) then .value.signature = $s else . end)' \
  "$A/old/latest.json" > "$A/latest.json"
diff <(jq -S 'del(.platforms[].signature)' "$A/old/latest.json") \
     <(jq -S 'del(.platforms[].signature)' "$A/latest.json") >/dev/null \
  || { echo "latest.json changed beyond signatures; aborting."; exit 1; }

step "Upload to $TAG"
gh release upload "$TAG" -R "$REPO" --clobber \
  "$A/$DMG_ASSET" "$A/$TGZ_ASSET" "$A/$TGZ_ASSET.sig" "$A/latest.json"

step "Confirm live"
LIVE=""
for _ in 1 2 3 4 5 6; do
  LIVE=$(curl -sL "https://github.com/$REPO/releases/download/$TAG/latest.json" | jq -r '.platforms["darwin-aarch64"].signature')
  [ "$LIVE" = "$(cat "$A/$TGZ_ASSET.sig")" ] && break
  sleep 10
done
[ "$LIVE" = "$(cat "$A/$TGZ_ASSET.sig")" ] && echo "Done: notarized macOS build is live in $TAG." \
  || echo "Uploaded, but latest.json not refreshed yet (CDN cache); check again in a minute."
