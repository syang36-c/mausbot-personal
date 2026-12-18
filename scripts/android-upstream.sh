#!/usr/bin/env bash
# Applies to android/ what Terry-Blossom/OpenMausBot-Android changed since the commit in android/.upstream, 3-way.
# That repo's history shares this repo's roots and deletes the server, so it is applied as a diff, never merged.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git fetch -q https://github.com/Terry-Blossom/OpenMausBot-Android.git main
from=$(cat android/.upstream)
to=$(git rev-parse FETCH_HEAD)
[ "$from" != "$to" ] || { echo "android/ already has $to"; exit 0; }
git log --oneline "$from..$to"
status=0
git diff --binary "$from" "$to" | git apply -3 --directory=android || status=$?
echo "$to" > android/.upstream
[ "$status" = 0 ] && echo "applied; run the tests, then commit android/" || echo "applied with conflicts; resolve them, run the tests, then commit android/"
