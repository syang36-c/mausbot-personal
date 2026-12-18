# OpenMausBot Android

- **Contracts and network route**: Read `../docs/phone-app.md` before changing phone-read contracts or routing.
- **UI strings**: Route every `:app` string through `lang.pick(en = …, zh = …)`.

## Build and test

Run from `android/` (SDK at `~/android-sdk`, Gradle cache at `~/.gradle`):

```bash
ANDROID_HOME=~/android-sdk bash ./gradlew :core:test --tests '<Class.method>' :app:compileDebugKotlin --console=plain -q
```

`E2eTunnelInteropTest` spawns `../companion/src/e2e/interop-server.ts` with `node` and skips when `../companion` is absent.

## Release

1. Pick the next version after the newest `android-v*` tag in `gh release list -R syang36-c/mausbot-personal`.
2. From the repo root, on a clean commit already pushed to `origin`, run `scripts/android-release.sh <x.y.z>`; it builds and signs here and publishes a pre-release.
3. Verify the APK with the smoke checklist in `docs/ANDROID_RELEASE.md`.

- **Signing key**: Preserve `~/.config/openmausbot-android/release.jks` (alias and store password in `alias.txt` and `store-pass.txt` beside it); replacing it forces the owner to uninstall and re-pair.
