# OpenMausBot Android

Personal fork of `Terry-Blossom/OpenMausBot-Android` (remote `upstream`; take its changes with `git fetch upstream && git merge upstream/main`). The server it talks to is `~/project/OpenMausBot`; that repo's `docs/phone-app.md` has the wire contract and the phone's network route.

- `:core` is pure JVM: wire models, `Client.kt`, `Session.kt`, and the E2E tunnel in `core/src/main/kotlin/com/openmausbot/companion/core/e2e/`.
- `:app` is the Compose UI. UI strings go through `lang.pick(en = …, ja = …, zh = …)`.

## Build and test

The SDK and Gradle home sit in the repo, excluded from git:

```bash
export ANDROID_HOME=$PWD/.local-sdk ANDROID_SDK_ROOT=$PWD/.local-sdk GRADLE_USER_HOME=$PWD/.gradle-home
bash ./gradlew :core:test --tests '<Class.method>' :app:compileDebugKotlin --console=plain -q
```

`E2eTunnelInteropTest` runs against the real companion code only with `OMB_E2E_INTEROP_SERVER=~/project/OpenMausBot/companion/src/e2e/interop-server.ts` set; otherwise it is skipped.

## Release

```bash
gh workflow run android-release.yml -R syang36-c/OpenMausBot-Android -f version_name=<x.y.z> -f version_code=<xyz>
```

- Take the next version after `gh release list -R syang36-c/OpenMausBot-Android -L 1`.
- Check the download: `sha256sum -c *.sha256`, and the APK contains the certificate name `OpenMausBot Android personal`.
- Every update is signed by `~/.config/openmausbot-android/release.jks` (also in the repo's Actions secrets). Keep that key: a new one makes the owner uninstall and pair again.
- Smoke checklist: `docs/ANDROID_RELEASE.md` §5.
