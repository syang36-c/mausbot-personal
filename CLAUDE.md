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
2. **Build** in the background (about 3 minutes); done when the log's last line is `=== BUILD OK`:
   ```bash
   cmd.exe /c 'C:\Users\admin\mausbot-build\build.cmd' > /mnt/c/Users/admin/mausbot-build/build.log 2>&1
   ```
   A `fetch failed` for `dl.google.com` in the log is the network: run it again.
3. **Check** `src/release/win-unpacked/resources/server/index.js` and `src/release/win-unpacked/resources/ui/index.html` exist, and `src/release/OpenMausBot-<version>-setup.exe` is newer than the build's start.
4. **Install**, from a `/mnt/c` folder. The version does not change between builds, so the installed bundle's hash is the proof:
   ```bash
   node --experimental-strip-types server/openmausbot.ts status      # every bot idle
   netstat.exe -ano | grep LISTENING | grep -E ':(8799|88[0-9]{2}) '   # what the app serves now: the same ports must be back after the start
   taskkill.exe /IM OpenMausBot.exe /F /T
   cmd.exe /c 'C:\Users\admin\mausbot-build\src\release\OpenMausBot-<version>-setup.exe' /S   # about 30 s, starts nothing
   sha256sum $S/release/win-unpacked/resources/server/index.js /mnt/c/Users/admin/AppData/Local/Programs/openmausbot/resources/server/index.js
   explorer.exe 'C:\Users\admin\AppData\Local\Programs\openmausbot\OpenMausBot.exe'
   ```
   Start it through `explorer.exe`, as a double-click does: a program started from WSL with `cmd.exe /c start` does not get the Windows user's environment variables, and without `OMB_COMPANION_HOSTED_URL` the app does not open the phone gateway on 8812 that this machine's Cloudflare tunnel (`phone.zhigroup.net`) forwards to. Then `curl --noproxy '*' http://127.0.0.1:8799/api/health`, and `netstat.exe -ano | grep ':8812 '` shows the gateway listening.
   Quitting the app cuts off the owner's phone and anything else connected to it: restart it only when a new build needs installing, and compare the ports afterwards.
5. **Verify** with a real turn on the engine the change touched. The app answers reads from WSL as its owner, but a change needs this terminal signed in once: `node --experimental-strip-types server/openmausbot.ts login http://127.0.0.1:8799`, and the person presses Allow on the card in the app (a `--name` takes letters, digits, dots and dashes only). Then `openmausbot run BOT "text" --task current|new`; unset `HTTP_PROXY`/`HTTPS_PROXY` for these commands. Use a bot of your own (`new-bot NAME --model INSTANCE/MODEL`), not the person's.
   - What the engine was sent and asked: `C:\Users\admin\.openmausbot\native\<threadId>.ndjson` (every ACP frame). The turn's timing line: `%APPDATA%\openmausbot\logs\server.log` (`[perf] engine turn`).
   - An approval card is answered with `POST /api/threads/<threadId>/respond {requestId, behavior}`; the card is in `GET /api/threads/<threadId>/messages`.
   - Antigravity's registered MCP servers: `C:\Users\admin\.gemini\antigravity-cli\mcp`; a `<name>_<hash>` folder there is a duplicate registration.

# What the fake engines do not show

A fake engine answers in the shape its test was written for. Before a change to how an engine's requests are read is called done, run one turn on the real engine in the installed app and read the frames in `native\<threadId>.ndjson`: real agy 1.5.18 sends an MCP permission request in two shapes (`MCP Tool <ToolName>` through its own `call_mcp_tool`, and `Run mcp_<server>_<tool>` when it declares the tool as a function), and re-registers every server as `<name>_<hash>` when a session is resumed in the process that holds it. Both were found only in the installed app.

