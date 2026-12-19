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

Tests that hold both sides: `companion/test/android-e2e-vectors.test.ts` (the vector copy), `companion/test/android-routes-contract.test.ts` (`Client.kt` vs `companion/src/routes.ts`), and `E2eTunnelInteropTest` in `android/`, which drives `companion/src/e2e/interop-server.ts`.

A server change reaches the phone after a commit and `scripts/win-install.sh`; a phone change after `scripts/android-release.sh <x.y.z>` and the owner installing the APK from that release page.

## Route

phone → `OMB_COMPANION_HOSTED_URL` on the owner's VPS → Caddy (only `/v1/e2e` and `/api/health` pass) → ssh reverse tunnels to the companion's `:8810` and `:8812`. At home the phone also reaches `:8810` over Wi-Fi directly. Everything past the phone is E2E ciphertext, so the VPS never sees requests.

The host names, ports, and Windows task behind it are in docs/phone-route.local.md, which lives only on the owner's machine (gitignored).
