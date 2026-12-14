#!/bin/sh
# Builds, signs and notarizes NetStrings, then checks it the way a downloader's Mac will.
#
# One time setup:
#   1. Xcode > Settings > Accounts > your team > Manage Certificates > + > Developer ID Application
#   2. Make an app specific password at account.apple.com (Sign In and Security)
#   3. xcrun notarytool store-credentials netstrings --apple-id YOU@EXAMPLE.COM --team-id YOURTEAMID
set -e
cd "$(dirname "$0")/.."

if ! security find-identity -v -p codesigning | grep -q "Developer ID Application"; then
  echo "No Developer ID Application certificate found in your keychain. See step 1 at the top of this file."
  exit 1
fi
export APPLE_KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-netstrings}"
if ! xcrun notarytool history --keychain-profile "$APPLE_KEYCHAIN_PROFILE" >/dev/null 2>&1; then
  echo "Notarization login not found. See step 3 at the top of this file."
  exit 1
fi

npm test
rm -rf dist
npm run dist

APP="$(find dist -maxdepth 3 -name 'NetStrings.app' | head -1)"
DMG="$(ls dist/*.dmg | head -1)"
BIN="$APP/Contents/MacOS/NetStrings"

echo
echo "Notarizing the disk image too, so the download itself is trusted:"
xcrun notarytool submit "$DMG" --keychain-profile "$APPLE_KEYCHAIN_PROFILE" --wait
xcrun stapler staple "$DMG"

echo
echo "1. Signature"
codesign --verify --deep --strict --verbose=2 "$APP"
echo "2. Notarization ticket"
xcrun stapler validate "$APP"
xcrun stapler validate "$DMG"
echo "3. Runs on Apple silicon and Intel"
lipo -archs "$BIN"
lipo -archs "$BIN" | grep -q x86_64 && lipo -archs "$BIN" | grep -q arm64
echo "4. Oldest macOS it opens on: $(plutil -extract LSMinimumSystemVersion raw "$APP/Contents/Info.plist")"

echo "5. Pretending it was downloaded from the internet, like a browser marks it:"
TMP="$(mktemp -d)"
hdiutil attach -nobrowse -quiet -mountpoint "$TMP/mnt" "$DMG"
cp -R "$TMP/mnt/NetStrings.app" "$TMP/"
hdiutil detach -quiet "$TMP/mnt"
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;" "$TMP/NetStrings.app"
spctl --assess --type execute --verbose=4 "$TMP/NetStrings.app"
spctl --assess --type open --context context:primary-signature --verbose=4 "$DMG"
rm -rf "$TMP"

echo
echo "All checks passed. Upload this file to your GitHub release:"
echo "  $DMG"
