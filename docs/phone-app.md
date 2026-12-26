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
| Cards | `server/routes/cards.ts`, `shared/cards.ts` | not read yet |
| Answers to a reminder | `server/routes/todos.ts`, `packages/phone-protocol/src/todo.ts` | not sent yet |

Query parameters only the phone sends: `GET /api/bots?soul=0` drops each bot's `soul` text (the desktop still reads it, so without the parameter the reply is unchanged); `GET /api/external-agents/:id/screen?limit=N` returns the newest `N` steps when there is no `after` (parsed as an integer; above 200 reads as 200, zero, negative or non-numeric as absent). `before=<step index>` returns up to 200 steps older than that index, and `subagent=<id>` returns that subagent's own steps, with `after`, `limit` and `before` as usual. The `/screen` reply for a terminal waiting on an answer, or left on an open menu such as `/model`, carries `choices`, the options shown (without the "Type something" row); the phone sends one back word for word to `/api/external-agents/:id/send` with `force`, and the computer reads the screen again and presses the keys. `subagents` in the reply is the latest batch of a Claude session's background subagents (absent when it never had one). A step's `images` holds opaque refs, never image data: `GET /api/external-agents/:id/image?ref=<ref>[&subagent=<id>]` returns one image's bytes (png, jpeg, gif or webp, up to 25 MB), and 404 for any other ref, session or type. The phone takes department order and colours from the `sections` and `departmentMeta` of `/api/bots` and no longer calls the `/api/sidebar-sections` routes. Its event stream asks `frames=thread`: a `bot` frame flagged `tasksPartial` carries only the changed threads in `bot.tasks`, and the phone keeps the others.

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
