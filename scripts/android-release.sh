#!/usr/bin/env bash
# Builds and signs android/ on this machine and publishes it as a pre-release of syang36-c/mausbot-personal tagged
# android-v<x.y.z>. A pre-release keeps the desktop auto-updater, which reads this repo's latest full release, off it.
set -euo pipefail
version=${1:?usage: scripts/android-release.sh <x.y.z>}
REPO=syang36-c/mausbot-personal
KEYS=$HOME/.config/openmausbot-android
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain -- android)" ] || { echo "android/ has uncommitted changes; only commits are released"; exit 1; }
git fetch -q origin main
git merge-base --is-ancestor HEAD FETCH_HEAD || { echo "push HEAD to origin first; the release tag points at it"; exit 1; }

export ANDROID_HOME=${ANDROID_HOME:-$HOME/android-sdk}
export OPENMAUSBOT_KEYSTORE_FILE=$KEYS/release.jks
OPENMAUSBOT_KEY_ALIAS=$(cat "$KEYS/alias.txt") OPENMAUSBOT_KEYSTORE_PASSWORD=$(cat "$KEYS/store-pass.txt")
export OPENMAUSBOT_KEY_ALIAS OPENMAUSBOT_KEYSTORE_PASSWORD
IFS=. read -r ver_major ver_minor ver_patch <<< "${version%%-*}"
version_code=$((10#$ver_major * 10000 + 10#$ver_minor * 100 + 10#$ver_patch))
(cd android && bash ./gradlew :app:assembleRelease -PversionName="$version" -PversionCode="$version_code" --console=plain -q)

dir=$(mktemp -d)
apk=OpenMausBot-Android-$version.apk
cp android/app/build/outputs/apk/release/app-release.apk "$dir/$apk"
grep -qa 'OpenMausBot Android personal' "$dir/$apk" || { echo "the APK is not signed with the release key: $dir"; exit 1; }
(cd "$dir" && sha256sum "$apk" > "$apk.sha256")
gh release create "android-v$version" -R "$REPO" --prerelease --target "$(git rev-parse HEAD)" \
  --title "OpenMausBot Android $version" --notes "SHA-256: $(cut -d' ' -f1 "$dir/$apk.sha256")" "$dir/$apk" "$dir/$apk.sha256" > /dev/null
echo "https://github.com/$REPO/releases/tag/android-v$version"
