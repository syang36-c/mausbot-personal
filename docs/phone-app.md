# Phone app

The Android app is `android/` (Kotlin, Gradle; build, test and release in `android/AGENTS.md`).

- `scripts/android-upstream.sh` applies what `Terry-Blossom/OpenMausBot-Android` changed since `android/.upstream`. That repo's history shares this repo's roots and deletes the server, so it comes in as a diff; `git subtree pull` and `git merge` of it would bring the deletion.
- `syang36-c/OpenMausBot-Android` only hosts releases. `scripts/android-release.sh <x.y.z>` pushes the tree of `android/` there as one commit and releases it; `git subtree push` would publish this repo's whole history.

## Contracts

The phone and this repo meet at these files. A change on one side lands with the matching change on the other, in one commit.

| Contract | This repo | `android/` |
|---|---|---|
| Pairing QR | `packages/phone-protocol/src/pairing-link.ts` | `core/.../Connection.kt` (`PairingInvite.parse`) |
| E2E protocol | `companion/src/e2e/` (spec in its `README.md`) | `core/.../e2e/`; `core/src/test/resources/e2e/` copies `companion/src/e2e/vectors/` |
| Routes a phone may call | `companion/src/routes.ts` | `core/.../Client.kt` |
| Spaces (herdr sessions) | `server/routes/external-agents.ts`, `shared/external-agents.ts` | `core/.../ExternalAgents.kt`, `app/.../SpacesScreen.kt` |
| Chat event stream | `/api/events` frames | `core/.../Frames.kt`, `core/.../Sse.kt` |

Tests that hold both sides: `companion/test/android-e2e-vectors.test.ts` (the vector copy), and `E2eTunnelInteropTest` in `android/`, which drives `companion/src/e2e/interop-server.ts`.

A server change reaches the phone after a commit and `scripts/win-install.sh`; a phone change after `scripts/android-release.sh <x.y.z>` and the owner installing the APK from that release page.

## Route

phone → `wss://phone.zhigroup.net:8813/v1/e2e` (DNS-only record to the owner's VPS, ssh alias `VPS`) → Caddy (`/etc/caddy/Caddyfile`: `/v1/e2e` and `/api/health` pass, the rest is 404) → ssh reverse tunnels `VPS:18810 → :8810` and `VPS:18812 → :8812` → companion. At home the phone also reaches `:8810` over Wi-Fi directly.

- Caddy listens on 8813 because xray owns 443 on the VPS.
- The tunnels run while OpenMausBot runs: the task `OpenMausBot_Cloudflared` runs `C:\Users\admin\.cloudflared\follow-mausbot-tunnel.vbs`, which also runs cloudflared for `bot.zhigroup.net`.
- The pairing QR advertises `OMB_COMPANION_HOSTED_URL` (a Windows user variable), read when the app starts.
- Check: `curl https://phone.zhigroup.net:8813/api/health` answers 200.
