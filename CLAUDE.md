@AGENTS.md

# Windows install

Run `scripts/win-install.sh` only when a new committed `HEAD` needs installing on this machine — restarting the app disconnects the owner's phone.

# Real-engine check

An engine request-reading change is done only after one turn runs on the real engine in the installed app and you have inspected its frames:

1. Sign this terminal in once (`node --experimental-strip-types server/openmausbot.ts login http://127.0.0.1:8799`; owner clicks Allow), then create a dedicated bot (`openmausbot new-bot NAME --model INSTANCE/MODEL`).
2. Run one turn with `HTTP_PROXY`/`HTTPS_PROXY` unset: `openmausbot run BOT "text" --task current|new`.
3. Inspect the recorded ACP frames (`C:\Users\admin\.openmausbot\native\<threadId>.ndjson`) and turn timing (`%APPDATA%\openmausbot\logs\server.log`, `[perf] engine turn`).

Reference:
- Approval cards: read `GET /api/threads/<threadId>/messages`, answer via `POST /api/threads/<threadId>/respond` (`{requestId, behavior}`).
- Antigravity MCP registrations: `C:\Users\admin\.gemini\antigravity-cli\mcp` (`<name>_<hash>` indicates a duplicate registration).
