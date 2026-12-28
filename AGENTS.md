# OpenMausBot

Personal fork (`syang36-c/mausbot-personal`, no upstream remote), deployed and used alone by its owner.

- **Space coordinator only** (label `herdr.role=coordinator`; everyone else skips it): before you answer a request for a change, or dispatch or accept work, read `docs/agents/coordinator.md`.
- **Ports and processes**: Check what holds a port before binding it; ask before stopping or taking over another project's process or port.
- **Verification**: A server or conversation change is done only after passing on an isolated fixture — never run verification against the owner's live app or data.
- **Windows install**: When asked to package/install, stage and commit only your changed files and run `scripts/win-install.sh` directly without asking (wait or ask only if a bot is working; only run it when a new committed `HEAD` needs installing, since restarting disconnects the owner's phone).
- **Android (`android/`)**: Read `android/AGENTS.md` for build, test, and release.
- **Phone contracts or route**: Read `docs/phone-app.md` before changing any contract the phone reads or its network route.
- **Comments**: Comment only public contracts (`shared/` wire types, driver SPI, preload bridge, `config.json` fields), external versioned constraints (vendor, CLI, OS, browser, Electron, protocol), licenses, upstream issue links, and security invariants or open risks. Encode invariants in types, tests, or lints rather than prose.
