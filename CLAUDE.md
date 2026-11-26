# Windows installer on this machine

This machine builds the Windows desktop app itself, from WSL, with the toolchain in `C:\Users\admin\mausbot-build` (WSL: `/mnt/c/Users/admin/mausbot-build`): a portable Node 24, pnpm through corepack, and the Electron caches. `build.cmd` there sets the environment and runs `pnpm install --frozen-lockfile` then `pnpm package:win`. Windows has no Node on PATH and WSL has no wine, so this folder is the build environment; GitHub's `Package Windows` workflow is only for a release.

Its `src` is a git clone whose `origin` is this checkout. It builds a commit, so the work goes into a commit here first. Run git on `src` from WSL: `origin` is a WSL path that Windows git cannot reach.

1. **Commit** here, then sync `src`:
   ```bash
   S=/mnt/c/Users/admin/mausbot-build/src
   git -C $S status --short        # empty, or the same changes you just committed here
   git -C $S fetch origin && git -C $S checkout --detach <sha> && git -C $S status --short
   ```
   Uncommitted changes in `src` are someone's unfinished build: bring them into a commit here, or ask, before the checkout.
2. **Build** in the background (several minutes); done when the log's last line is `=== BUILD OK`:
   ```bash
   cmd.exe /c 'C:\Users\admin\mausbot-build\build.cmd' > /mnt/c/Users/admin/mausbot-build/build.log 2>&1
   ```
3. **Check** `src/release/win-unpacked/resources/server/index.js` and `src/release/win-unpacked/resources/ui/index.html` exist, and `src/release/OpenMausBot-<version>-setup.exe` is newer than the build's start.
4. **Install**: quit the running app (`taskkill.exe /IM OpenMausBot.exe /F`), then run the per-user one-click installer silently: `cmd.exe /c 'C:\Users\admin\mausbot-build\src\release\OpenMausBot-<version>-setup.exe' /S`. It installs to `%LOCALAPPDATA%\Programs\openmausbot`; start `OpenMausBot.exe` from there. Server log: `%APPDATA%\openmausbot\logs\server.log`.
5. **Verify** in the installed app with a real turn on the engine the change touched, and read the server log for that turn.
