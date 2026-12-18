# Phone app

- Code: `~/project/OpenMausBot-Android` (`syang36-c/OpenMausBot-Android`, forked from `Terry-Blossom/OpenMausBot-Android`). Its `AGENTS.md` has the build, test and release steps.
- Contract on this side: the phone allowlist in `companion/src/routes.ts` and the E2E protocol in `companion/src/e2e/README.md`. The phone speaks only E2E; the companion answers a cleartext request on `:8810` with 426.
- A server change reaches the phone after a commit and `scripts/win-install.sh`. A phone change reaches it after a release and the owner installing the APK.

## Route

phone → `wss://phone.zhigroup.net:8813/v1/e2e` (DNS-only record to the owner's VPS, ssh alias `VPS`) → Caddy (`/etc/caddy/Caddyfile`: `/v1/e2e` and `/api/health` pass, the rest is 404) → ssh reverse tunnels `VPS:18810 → :8810` and `VPS:18812 → :8812` → companion.

- Caddy listens on 8813 because xray owns 443 on the VPS.
- The tunnels run while OpenMausBot runs: the task `OpenMausBot_Cloudflared` runs `C:\Users\admin\.cloudflared\follow-mausbot-tunnel.vbs`, which also runs cloudflared for `bot.zhigroup.net`.
- The pairing QR advertises `OMB_COMPANION_HOSTED_URL` (a Windows user variable), read when the app starts.
- Check: `curl https://phone.zhigroup.net:8813/api/health` answers 200.
