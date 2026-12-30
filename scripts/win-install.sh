#!/usr/bin/env bash
# Builds the committed HEAD with this machine's Windows toolchain (C:\Users\admin\mausbot-build) and installs it
# into the running app. WSL has no wine and Windows has no Node on PATH, so that folder is the build environment.
set -euo pipefail
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy

B=/mnt/c/Users/admin/mausbot-build
S=$B/src
APP=/mnt/c/Users/admin/AppData/Local/Programs/openmausbot
LOG=$B/install.log
UNPACKED=$S/release/win-unpacked/resources

ports() { netstat.exe -ano | tr -d '\r' | awk '$4 == "LISTENING" && $2 ~ /:(8799|88[0-9][0-9])$/ { print $2 }' | sort -u; }
healthy() { curl --noproxy '*' -sf -m 5 http://127.0.0.1:8799/api/health | grep -q '"app":"openmausbot"'; }
# Every port listening before still is; one that is new, from some other program, is not this install's business.
ports_kept() { [ -z "$(comm -23 "$B/ports.before" <(ports))" ]; }

if [ "${1:-}" = --install ]; then
  # Detached from the caller: killing the app ends any session running in one of its terminals.
  setup=$2
  cd "$B"
  # Every exit leaves a result line for the caller, which waits for one.
  trap 'rc=$?; grep -qE "^=== INSTALL (OK|FAILED)" "$LOG" || echo "=== INSTALL FAILED: the installer stopped (exit $rc)"' EXIT
  taskkill.exe /IM OpenMausBot.exe /F /T || true
  # Killing the app can take the WSL link a call runs over with it: the call then ends with 1, or never returns, while
  # the setup goes on. So only the setup's own process tells when it has ended (one takes about a minute), and what it
  # installed is judged below. One not seen within a minute is not coming.
  cmd.exe /c "$(wslpath -w "$setup")" /S &
  call=$!
  seen='' ended='' polls=0
  until [ -n "$ended" ]; do
    # This stage holds the install lock, so it stays until the setup has ended even after it has reported.
    [ "$polls" != 300 ] || echo "=== INSTALL FAILED: the setup still runs after 10 minutes"
    polls=$((polls + 1))
    sleep 2
    tasks=$(timeout 10 tasklist.exe /FO CSV /FI "IMAGENAME eq ${setup##*/}") || continue
    if [[ $tasks == *"${setup##*/}"* ]]; then seen=1; elif [ -n "$seen" ] || [ "$polls" -ge 30 ]; then ended=1; fi
  done
  # A call left hanging would keep the lock after this stage.
  kill "$call" 2>/dev/null || true
  [ "$polls" -le 300 ] || exit 1
  for file in "$UNPACKED"/server/index.js "$UNPACKED"/app.asar "$UNPACKED"/ui/*.*; do
    file=${file#"$UNPACKED/"}
    cmp -s "$UNPACKED/$file" "$APP/resources/$file" || { echo "=== INSTALL FAILED: the installed $file is not this build's"; exit 1; }
  done
  # Vite puts a hash of the content in these 1900 names, so the names tell; reading the files takes half a minute.
  # The setup writes a dot at the end of a name as an underscore.
  missing=$(comm -23 <(ls "$UNPACKED/ui/assets" | sed 's/\.$/_/' | sort) <(ls "$APP/resources/ui/assets" | sort))
  [ -z "$missing" ] || { echo "=== INSTALL FAILED: the installed ui/assets lacks ${missing%%$'\n'*} of this build"; exit 1; }
  # A program started from WSL misses the Windows user's environment (OMB_COMPANION_HOSTED_URL opens the phone
  # gateway on 8812); Explorer starts it as a double-click does. Explorer always exits 1.
  explorer.exe 'C:\Users\admin\AppData\Local\Programs\openmausbot\OpenMausBot.exe' || true
  for _ in $(seq 60); do healthy && break; sleep 3; done
  healthy || { echo "=== INSTALL FAILED: /api/health does not answer"; exit 1; }
  for _ in $(seq 30); do ports_kept && break; sleep 2; done
  if ! ports_kept; then
    echo "listening before:"; cat "$B/ports.before"; echo "listening now:"; ports
    echo "=== INSTALL FAILED: the app does not serve the ports it served before"; exit 1
  fi
  echo "=== INSTALL OK"; exit 0
fi

# One install owns the checkout, the build and the log; the detached stage inherits this lock and holds it to its end.
exec 9> "$B/install.lock"
flock -n 9 || { echo "another install is running"; exit 1; }

REPO=$(git rev-parse --show-toplevel)
SHA=$(git -C "$REPO" rev-parse HEAD)
[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ] || echo "note: uncommitted changes here are not built; $SHA is"

# Uncommitted source in src is someone's unfinished build.
dirty=$(git -C "$S" status --porcelain | grep -v '^?? release' || true)
[ -z "$dirty" ] || { echo "src has uncommitted changes; bring them into a commit here or ask whose they are:"; echo "$dirty"; exit 1; }

# Quitting the app cuts off the owner's phone and every running turn.
# A bot waiting on the owner's answer runs nothing, and the answer it waits for outlasts a restart.
refuse_if_working() {
  local working
  working=$(node --experimental-strip-types "$REPO/server/openmausbot.ts" status --json | node -e '
    let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
      const busy = JSON.parse(s).bots.filter((bot) => bot.state === "working" || bot.working > 0);
      console.log(busy.length ? busy.map((bot) => bot.name).join(", ") : "none");
    });' || true)
  [ "$working" = none ] || { echo "a bot is working (${working:-status unreadable}): wait, or ask"; exit 1; }
}
refuse_if_working

# tsc and vite run here, not in the Windows build: there they took up to 6 GiB of the commit limit WSL shares, and WSL
# died. A commit that came by fast-forward or cherry-pick ran no pre-commit hook, so every one is type-checked.
tree=$(mktemp -d)
trap 'rm -rf "$tree"' EXIT
git -C "$REPO" archive "$SHA" | tar -x -C "$tree"
echo "type-checking $SHA and building its UI (about 1 minute)"
(cd "$tree" && pnpm install --frozen-lockfile --prefer-offline --store-dir "$REPO/.pnpm-store" --silent &&
  heavy tsc sh -c 'pnpm -s typecheck && pnpm -s exec vite build --logLevel error') ||
  { echo "the typecheck or the UI build failed or never started; nothing was installed"; exit 1; }

git -C "$S" fetch -q origin
git -C "$S" checkout -q --detach "$SHA"
rm -rf "$S/dist"
cp -r "$tree/dist" "$S/dist"

# A test app run from src\release leaves adb.exe and agent-browser.exe running, and Windows will not let the build
# delete a running exe. Stop only processes started from there.
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.ExecutablePath -like 'C:\\Users\\admin\\mausbot-build\\src\\release*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }" < /dev/null

cd "$B"
touch "$B/build.start"
for try in 1 2; do
  echo "building $SHA (about 3 minutes), log: $B/build.log"
  heavy tsc cmd.exe /c 'C:\Users\admin\mausbot-build\build.cmd' package:win:prebuilt > "$B/build.log" 2>&1 || true
  tail -n 1 "$B/build.log" | tr -d '\r' | grep -qx '=== BUILD OK' && break
  # A fetch failure for dl.google.com is the network.
  if [ "$try" = 1 ] && grep -q 'fetch failed' "$B/build.log"; then continue; fi
  echo "build failed: $B/build.log"; exit 1
done

version=$(node -p "require('$S/package.json').version")
setup=$S/release/OpenMausBot-$version-setup.exe
for file in "$UNPACKED/server/index.js" "$UNPACKED/ui/index.html" "$UNPACKED/app-update.yml"; do
  [ -f "$file" ] || { echo "the build has no $file"; exit 1; }
done
[ "$setup" -nt "$B/build.start" ] || { echo "$setup is older than this build"; exit 1; }
# electron-updater rejects every update from an unsigned build whose feed names a publisherName.
! grep -q publisherName "$UNPACKED/app-update.yml" || { echo "app-update.yml carries publisherName on an unsigned build"; exit 1; }
for key in owner repo; do
  want=$(awk -v k="$key:" '$1 == k { print $2; exit }' "$S/electron-builder.yml")
  grep -qx "$key: $want" <(tr -d '\r' < "$UNPACKED/app-update.yml") || { echo "app-update.yml's $key is not $want"; exit 1; }
done

# The build took minutes; a turn may have started since the first check.
refuse_if_working

ports > "$B/ports.before"
healthy || echo "note: the app was not running before this install"
: > "$LOG"
setsid nohup "$REPO/scripts/win-install.sh" --install "$setup" >> "$LOG" 2>&1 < /dev/null &
echo "installing; log: $LOG"
until grep -qE '^=== INSTALL (OK|FAILED)' "$LOG" 2>/dev/null; do sleep 3; done
cat "$LOG"
grep -q '^=== INSTALL OK' "$LOG"
