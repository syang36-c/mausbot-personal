# OpenMausBot Android

The phone app for this repo's companion. Its contracts with the rest of the repo, and the phone's network route, are in `../docs/phone-app.md`.

- `:core` is pure JVM: wire models, `Client.kt`, `Session.kt`, and the E2E tunnel in `core/src/main/kotlin/com/openmausbot/companion/core/e2e/`.
- `:app` is the Compose UI. UI strings go through `lang.pick(en = …, ja = …, zh = …)`.

## Build and test

The SDK is `~/android-sdk` (`local.properties` points there); Gradle uses `~/.gradle`. From `android/`:

```bash
ANDROID_HOME=~/android-sdk bash ./gradlew :core:test --tests '<Class.method>' :app:compileDebugKotlin --console=plain -q
```

`E2eTunnelInteropTest` starts `../companion/src/e2e/interop-server.ts` with `node`; in a checkout without the companion beside it, it is skipped.

## Release

From the repo root, after committing: `scripts/android-release.sh <x.y.z>`, taking the next version after `gh release list -R syang36-c/OpenMausBot-Android -L 1`. The script pushes the tree of `android/` to `syang36-c/OpenMausBot-Android`, whose Actions build and sign the APK, and checks the download. Upstream changes come in with `scripts/android-upstream.sh`.

Every update is signed by `~/.config/openmausbot-android/release.jks` (also in that repo's Actions secrets). Keep that key: a new one makes the owner uninstall and pair again. Smoke checklist: `docs/ANDROID_RELEASE.md` §5.
