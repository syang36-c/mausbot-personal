# OpenMausBot Android

- **Contracts and network route**: Read `../docs/phone-app.md` before changing phone-read contracts or routing.
- **UI strings**: Route every `:app` string through `lang.pick(en = …, ja = …, zh = …)`.

## Build and test

Run from `android/` (SDK at `~/android-sdk`, Gradle cache at `~/.gradle`):

```bash
ANDROID_HOME=~/android-sdk bash ./gradlew :core:test --tests '<Class.method>' :app:compileDebugKotlin --console=plain -q
```

`E2eTunnelInteropTest` spawns `../companion/src/e2e/interop-server.ts` with `node` and skips when `../companion` is absent.

## Release and upstream sync

1. Pick the next version after `gh release list -R syang36-c/OpenMausBot-Android -L 1`.
2. From the repo root on a clean commit, run `scripts/android-release.sh <x.y.z>`.
3. Verify the APK with the smoke checklist in `docs/ANDROID_RELEASE.md` §5.

- **Upstream sync**: Run `scripts/android-upstream.sh` from the repo root.
- **Signing key**: Preserve `~/.config/openmausbot-android/release.jks` (mirrored in `syang36-c/OpenMausBot-Android` Actions secrets); replacing it forces the owner to uninstall and re-pair.
