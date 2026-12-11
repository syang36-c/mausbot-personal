@AGENTS.md

# The installed app on this machine

`scripts/win-install.sh` builds the committed HEAD with this machine's Windows toolchain and installs it into the running app. It refuses while a bot is working or while the build folder holds someone's uncommitted changes. Quitting the app cuts off the owner's phone, so install only when a new build needs installing.

# Checking a change on the real engine

A fake engine answers in the shape its test was written for. A change to how an engine's requests are read is done only after one turn on the real engine in the installed app, with its frames read:

- Sign this terminal in once with `node --experimental-strip-types server/openmausbot.ts login http://127.0.0.1:8799`; the person presses Allow in the app. Then run `openmausbot run BOT "text" --task current|new` with `HTTP_PROXY`/`HTTPS_PROXY` unset, on a bot of your own (`new-bot NAME --model INSTANCE/MODEL`).
- Every ACP frame the engine sent and got is in `C:\Users\admin\.openmausbot\native\<threadId>.ndjson`. The turn's timing is in `%APPDATA%\openmausbot\logs\server.log` (`[perf] engine turn`).
- An approval card is in `GET /api/threads/<threadId>/messages`. Answer it with `POST /api/threads/<threadId>/respond {requestId, behavior}`.
- Antigravity's registered MCP servers are in `C:\Users\admin\.gemini\antigravity-cli\mcp`. A `<name>_<hash>` folder there is a duplicate registration.
