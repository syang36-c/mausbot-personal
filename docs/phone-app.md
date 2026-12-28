# Phone app

The Android app is `android/` (Kotlin, Gradle; build, test and release in `android/AGENTS.md`).

- It began as `Terry-Blossom/OpenMausBot-Android` and is maintained here alone; nothing is taken from that repo any more.
- `scripts/android-release.sh <x.y.z>` builds and signs the APK here and publishes it as an `android-v<x.y.z>` pre-release of `syang36-c/mausbot-personal`.

## Contracts

The phone and this repo meet at these files. A change on one side lands with the matching change on the other, in one commit.

| Contract | This repo | `android/` |
|---|---|---|
| Pairing QR | `packages/phone-protocol/src/pairing-link.ts` | `core/.../Connection.kt` (`PairingInvite.parse`) |
| E2E protocol | `companion/src/e2e/` (spec in its `README.md`) | `core/.../e2e/`; `core/src/test/resources/e2e/` copies `companion/src/e2e/vectors/` |
| Routes a phone may call | `companion/src/routes.ts` | `core/.../Client.kt` |
| Spaces (herdr sessions) | `server/routes/external-agents.ts`, `shared/external-agents.ts` | `core/.../ExternalAgents.kt`, `app/.../SpacesScreen.kt` |
| Chat event stream | `/api/events` frames | `core/.../Frames.kt`, `core/.../Sse.kt` |
| Cards | `server/routes/cards.ts`, `shared/cards.ts` | `core/.../Cards.kt`, `app/.../ui/home/InboxCards.kt` |
| Answers to a reminder | `server/routes/todos.ts`, `packages/phone-protocol/src/todo.ts` | `app/.../notifications/ReminderActionReceiver.kt` |

Query parameters only the phone sends: `GET /api/bots?soul=0` drops each bot's `soul` text (the desktop still reads it, so without the parameter the reply is unchanged); `GET /api/external-agents/:id/screen?limit=N` returns the newest `N` steps when there is no `after` (parsed as an integer; above 200 reads as 200, zero, negative or non-numeric as absent). `before=<step index>` returns up to 200 steps older than that index, and `subagent=<id>` returns that subagent's own steps, with `after`, `limit` and `before` as usual. The `/screen` reply for a terminal waiting on an answer, or left on an open menu such as `/model`, carries `choices`, the options shown (without the "Type something" row); the phone sends one back word for word to `/api/external-agents/:id/send` with `force`, and the computer reads the screen again and presses the keys. `subagents` in the reply is the latest batch of a Claude session's background subagents (absent when it never had one). A step's `images` holds opaque refs, never image data: `GET /api/external-agents/:id/image?ref=<ref>[&subagent=<id>]` returns one image's bytes (png, jpeg, gif or webp, up to 25 MB), and 404 for any other ref, session or type. `model` in the reply is the short name of the model a terminal's session file last names ("Opus 5.6", "GPT-6.3 Astra", "Gemini Neon"), and `contextLeft` the percent of its context still free, a whole number from 0 to 100 that agrees with what the program shows itself. Each is left out when the file does not say: a new conversation has neither until its first answer, `contextLeft` goes away after a Claude compaction until the next answer, and an Antigravity terminal never has it. For Claude it counts against `autoCompactWindow` in `~/.claude/settings.json`, as Claude Code does, and is left out without one, as no file names the window then. `conversationUnknown` in the reply means the computer cannot tell which conversation the terminal's program is in: `steps`, `model`, `contextLeft` and the agent's `sessionId` and `said` are then absent, and `screenText` is still the terminal's own. While a terminal works it can be a point or two behind the screen. A model switched in Codex or Antigravity shows once it has answered; Claude's shows at once. The phone takes department order and colours from the `sections` and `departmentMeta` of `/api/bots` and no longer calls the `/api/sidebar-sections` routes. Its event stream asks `frames=thread`: a `bot` frame flagged `tasksPartial` carries only the changed threads in `bot.tasks`, and the phone keeps the others.

### Files between the phone and a terminal

- `POST /api/external-agents/fs/resolve` `{ "rawRef": "todo/shots/", "cwd"?, "machine"?, "threadId"? }` says what a path in a message names: `{ found, isDir, machine, absolutePath, line? }`. `rawRef` may end in `:42`; a relative one is looked for under `cwd`; `threadId` gives a bot chat's own machine and folder. `found: false` without a `hostPath` means a remote machine, which was not looked at. It tells no more than `fs/file` would.
- `GET /api/external-agents/fs/tree?cwd=<folder>&path=<folder under it>&machine=` lists any folder of the owner's machines, not only a terminal's own, as `fs/file` and `fs/raw` read any file. It gives at most 500 entries, then `truncated`.
- `POST /api/external-agents/:id/paste-image` `{ "mimeType", "dataBase64", "fileName" }` puts a picture, or any other file that has a `fileName`, where that terminal's machine reads it and returns its `path`: `/tmp/openmausbot-clipboard/paste-…` for WSL, the Windows temp folder for Windows. Up to 25 MB; removed after a day. The phone adds the path to the message when it sends. `/api/files` is for bot chats: its path is a Windows one.

### A terminal's commands

`GET /api/external-agents/:id/commands` returns what the program in a terminal takes, in the order to show:

```json
{ "commands": [
  { "text": "/compact", "about": "压缩对话，腾出空间", "group": "builtin", "tap": "send" },
  { "text": "/clear", "about": "清空对话，从头开始", "group": "builtin", "tap": "confirm" },
  { "text": "/writing-plans", "about": "TDD 实施规划：…", "group": "skill", "tap": "fill" }
] }
```

- `text` is sent through `/api/external-agents/:id/send` as it stands: `/name`, or `$name` for a Codex skill. A skill's name can hold colons, and an Antigravity one can be long (`/config:..:..:..:.claude:plugins:marketplaces:ponytail:skills:ponytail`).
- `about` is one line of at most 160 characters: ours in Chinese for `builtin`, the first sentence of the skill's own description, in its own language, for `skill`.
- `tap`: `send` goes at once, `fill` goes in the box with a space after it, `confirm` is asked about first.
- With `?now=1`, which only the computer's page asks for, the reply comes at once with what is known already, and `asking: true` while the program is still being asked for the rest.
- `/send` with a command that opens a panel, such as `/model`, answers as soon as the panel is on the screen, with `opened: true`; `opened: false` means none was seen.
- `/send` with a command the program does not have, or one Codex refuses while it works, answers 409 with a Chinese `error` to show, and nothing is left in the terminal's box. A panel such as `/usage`, left open over that box, is closed before a message is typed.
- `/send` takes `now` while the program works. `"new"` sends the text and has it read at once; `"waiting"` does it for one sent before, with the same text. Claude Code moves a running command to the background for it, Codex is interrupted, and Antigravity ends the step it is on first.
- `/send` without `force` answers 409 while the terminal waits for an answer; `force` says the text is that answer. `/keys` with `"panel": true` presses its keys only while a panel is open.
- `/send` also answers 409, forced or not, while an AI asks something before it starts (only the words of one of `choices` answer that) and to a coordinator whose AI has ended. While a Codex or Antigravity terminal waits for a permission, the detail's `agent.statusMessage` is the whole request, over several lines.
- 404 for anything but a live terminal (`canKeys`). A plain shell, or a program without a list, gives an empty `commands`.
- The first answer takes about a second, 5 at most, longer while another terminal's program is being asked; the computer keeps it for five minutes. When the program does not answer only the `builtin` ones come, and it is asked again after half a minute; a program running on Windows itself, not in WSL, always gives only those.

### What a coordinator has in hand

`GET /api/external-agents/:id/overview`, for a terminal whose `coordinator` is true (404 otherwise), returns `CoordinatorOverview` in `shared/coordinator-overview.ts`, where every field is described. The computer works it out from the open terminals, from why herdr says the others ended, from what the person did on this page, and from the coordinator's own notes; the phone draws the rows in the order they come and does not read `~/.local/share/herdr-coordinator/<space>.md` itself. A paired phone reaches it through the companion.

- A client shows a `state` it does not know as `unclear` and drops a `trouble` it does not know.
- `stopped` rows have nobody on them and are not being done; `trouble` says why. Those with the same `trouble` are drawn as one. `gone` are the ended terminals of a row, to be sent back in `putAway`; `resumable` those of them whose conversations are on record, the only ones to send in `resume`. A worker the coordinator closed itself is in no row.
- `topics` comes only when much is being done at once, and stands in place of the `doing` rows; the rows of one are those with its name in `topic`.
- `asks` rows are questions with `options` to pick from. `decide` waits for the person (`later`: it can wait). An answer is sent to `/send` with `about: {"question": <the row's name>, "writtenAt": <that of the overview it was read in>}`, which is what takes the question away on every device. A question takes one answer: `/send` replies `ok` without sending when the same words were sent for it already, from any device, and 409 when others were. `writtenAt` tells a question asked again from the one before: an answer to the notes as they were before the last answer was read counts as one more to that.
- `undelivered` on a question says that the last answer to it never reached the coordinator.
- `answered` is not drawn with the rows: an answered question leaves no trace there, and the conversation marks the message that is not `read`. They are the questions of the notes that are answered already and so in no row: `text` is the message that counts, `read` is there once the coordinator has taken it in. The question comes back in `rows` when the coordinator, having read the answer, writes its notes with the question still in them, or when the answer never reached it.
- `leftover` is the notes of an earlier coordinator that this one has not taken up. Nothing in it waits for the person or counts in a badge. Telling this one to go on with it is a `/send` with `about: {"leftover": true}`.
- `POST /api/external-agents/:id/overview` takes `OverviewAction` and returns `OverviewActionResult` with the overview as it is after. `resume` with many terminals takes a while.
- `items` are the jobs of a space whose work goes on by itself (`FlowItem`); a space without the field has none, and `itemsUnread: true` means they could not be read just now. They are read from `<space>.items.json` beside the coordinator's notes, which only `coord item` writes.
- `GET …/overview?archived=1` returns `ArchivedOverview`, the lines the coordinator moved out of its notes (`archived` counts them).
- `writtenAt` (ISO) is when the notes were last written. It says nothing of which answers were read. A client hides a question it has just answered until `/send` has replied and an overview it asked for after that is there, and then goes by that. `unread: true` means the notes could not be read and only terminals are in `rows`.
- Read it again whenever a terminal of `/api/external-agents` changes, and every 15 s while the coordinator works or an `answered` one is not `read`.

### What waits for the person

A terminal. Frame on `/api/events`: `{"kind":"terminal.waits","id":"<uuid>","agentId":"herdr:wsl:t3f5","title":"<terminal title>"}`, sent once when a terminal has waited 60 s without a break for an answer (`attention` is `blocked` in `/api/external-agents`). `agentId` is that list's `id`; `title` is the terminal's name, and the phone words the rest. A terminal that another one started (`parent` in the list, an agent id) sends none. A new wait of the same terminal has a new `id`, and the earlier one is withdrawn first. A restart of the computer's app does not send a wait again.

A reminder. A `notify` frame of kind `reminder` also carries `todoId`, `ringId` and `attempt` (a number); `body` is the to-do's title. One whose to-do came from no chat names MausBot and its main conversation. Only the live frame has these three, not `GET /api/notifications`. A ring is sent once. The same `ringId` comes again in two cases: with a higher `attempt`, after it was withdrawn, when an `insist` to-do was closed but not done; and with the same `attempt` when the computer's app restarted before its own screen had shown the reminder, which must not sound again. "In 10 minutes" ends the ring, and what sounds then is a new `ringId`.

Withdrawal. `{"kind":"notifications.read","threadId":"…","ids":["…"]}` takes down what is posted under those ids; go by `ids` alone, as `threadId` is the agent id for a terminal and empty for a reminder. An id is a notification's `id`, a `terminal.waits` `id`, or a reminder's `ringId`. Post a reminder under its `ringId`, never its `id`: its `id` comes in such a frame when its chat was opened, which does not answer it. After a `hello` with `resumed: false`, one such frame follows with the latest ended waits and reminders, for a phone that missed them; ids it does not know mean nothing.

Answers to a reminder: `POST /api/todos/ops`, also at night with the bedtime header.

- Done: `{"sentAt":<ms>,"ops":[{"opId":"<new uuid>","at":<ms>,"kind":"done","target":{"id":"<todoId>","ringId":"<ringId>","attempt":<attempt>}}]}`.
- In 10 minutes: the same with `"kind":"snooze"` and `"fields":{"minutes":10}` in the op. The 10 minutes count from the op's `at`.
- The reply is 200 with `results[0].status`: `applied` or `already` (answered before) both mean handled; `ignored` and `gone` mean there is nothing left to answer; `rejected` (with `code`) wrote nothing. The rest of the reply is the to-do list, which the phone does not read. A retry sends the same `opId`, so nothing is done twice.

Cards. `GET /api/cards` returns `CardsView` (`shared/cards.ts`): `cards` holds the open ones, `act` (to do), then `learn`, then `news`, each newest first; `act` stays until handled, `learn` goes after 3 days, `news` after 1. `POST /api/cards/<id>` with `{"action":"done"}`, `{"action":"deleted"}` or `{"action":"reopen"}` (undo) returns the new `CardsView`, 404 when the card is gone. After any change on either side the stream sends `{"kind":"cards"}` with nothing in it: read the list again, and also after a `hello` with `resumed: false`. A card's `choices` are sent word for word as a message to its `threadId`, which closes the card; one that ends in `<…>` has to be finished by the person first (`openChoice`). A card with the `messageId` of an inbox line is that same question. `/talk`, `todo` and the knowledge base stay on the computer.

Daily routines: `time` and `weekdays` of a `daily` schedule are in the person's own time zone (`personTimeZone`, `server/time-zone.ts`), whatever zone the computer's clock is in.

Bedtime, 23:00 to 8:00 Beijing time: the app shows one page and posts only `reminder` notifications (`android/.../lifecycle/SleepHours.kt`). The companion holds the same hours by the computer's clock (`companion/src/sleep-hours.ts`): a request without the app's `X-OpenMausBot-Bedtime: 1` gets a 503, and one with it reaches only the event stream, what the stream needs to load, the answers to a reminder, and the phone's own tool jobs. A new route the app needs for its reminders at night goes in `AT_NIGHT` there.

Tests that hold both sides: `companion/test/android-e2e-vectors.test.ts` (the vector copy), `companion/test/android-routes-contract.test.ts` (`Client.kt` vs `companion/src/routes.ts`), and `E2eTunnelInteropTest` in `android/`, which drives `companion/src/e2e/interop-server.ts`.

A server change reaches the phone after a commit and `scripts/win-install.sh`; a phone change after `scripts/android-release.sh <x.y.z>` and the owner installing the APK from that release page.

## Route

Away from home: phone → `OMB_COMPANION_HOSTED_URL` (Caddy on the owner's Shanghai VPS, only `/v1/e2e` and `/api/health` pass) → ssh reverse tunnels to `:8810` and `:8812`. At home the phone also reaches `:8810` over Wi-Fi directly. The phone does not run Tailscale, so the hosted route is its only one outside the home network and a dead tunnel cuts it off. Past the phone everything is E2E ciphertext, so the VPS never sees requests.

The phone keeps what it downloads small (`/api/bots?soul=0&messages=1`, `/screen?limit=40`) and shows its local roster snapshot before the link is up.

The host names, ports, and Windows task behind it are in docs/phone-route.local.md, which lives only on the owner's machine (gitignored).
