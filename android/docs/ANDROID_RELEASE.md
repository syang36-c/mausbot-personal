# Android release

`scripts/android-release.sh <x.y.z>` (from the repo root) builds, signs and publishes the APK; see `../AGENTS.md`.

## Signing secrets

`syang36-c/OpenMausBot-Android` → Settings → Secrets and variables → Actions holds the release key. Every update must be signed by the same key, so these never change:

| Secret | Value |
| --- | --- |
| `SIGNING_KEY_BASE64` | the `.jks` file, base64 |
| `KEYSTORE_PASSWORD` | keystore password |
| `KEY_ALIAS` | key alias (`openmausbot`) |
| `KEY_PASSWORD` | key password |

## Smoke checklist

The release APK is shrunk and obfuscated by R8, and a missing keep rule shows up only on a device. Before relying on a release:

1. Install it over the previous version and open it; the roster shows bots, departments and rooms.
2. Open a bot chat, send one message, and watch the reply stream in (no `SerializationException`). Open one room or department chat too.
3. Settings → Connection reads Connected, and Reconnect works. Relative times (today's time, Yesterday) update while the screen is open.
4. Start a voice call: with `RECORD_AUDIO` allowed the call screen opens and hangs up cleanly; refused, it shows a permission error without crashing.
5. Settings → Android Connector: allow calendar and contacts, and both lists load (no cancelled events; a search with `%` or `_` does not crash).
6. Open Spaces and one session in it.
7. On trouble, `adb logcat -s OpenMausSse` prints only the frame kind and exception class of an SSE decode failure; Settings → Stream diagnostics shows the count and the latest kind.
