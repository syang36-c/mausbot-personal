#!/usr/bin/env bash
# Releases android/ as a signed APK. syang36-c/OpenMausBot-Android is only the release host: this pushes the tree of
# android/ there as one commit (never this repo's history), its Actions build and sign the APK, and the download is
# checked against its checksum and certificate.
set -euo pipefail
version=${1:?usage: scripts/android-release.sh <x.y.z>}
REPO=syang36-c/OpenMausBot-Android
URL=https://github.com/$REPO.git
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain -- android)" ] || { echo "android/ has uncommitted changes; only commits are released"; exit 1; }

git fetch -q "$URL" main
tree=$(git rev-parse HEAD:android)
if [ "$(git rev-parse 'FETCH_HEAD^{tree}')" != "$tree" ]; then
  git push -q "$URL" "$(git commit-tree "$tree" -p FETCH_HEAD -m "Release $version")":refs/heads/main
fi
gh workflow run android-release.yml -R "$REPO" -f version_name="$version" -f version_code="$((10#${version//./}))"
sleep 10
run=$(gh run list -R "$REPO" -w android-release.yml -L 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$run" -R "$REPO" --exit-status > /dev/null || { echo "release build failed: gh run view $run -R $REPO --log-failed"; exit 1; }

dir=$(mktemp -d)
gh release download "v$version" -R "$REPO" -D "$dir"
(cd "$dir" && sha256sum -c ./*.sha256 > /dev/null && grep -qa 'OpenMausBot Android personal' ./*.apk) || { echo "the downloaded release fails its checks: $dir"; exit 1; }
echo "https://github.com/$REPO/releases/tag/v$version"
