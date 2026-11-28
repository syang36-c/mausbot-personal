// Claude Code, Codex and Antigravity run this with the hook's JSON on stdin and wait for it, so it ALWAYS exits 0, stops
// within OMB_HOOK_TIMEOUT_MS (default 4000, below the CLI's own hook timeout) and only forwards to the loopback harness.
// The token is read from OMB_HOOK_TOKEN_FILE at run time: it rotates per turn while the CLI lives on.
// stdout is the hook channel: never console.log anything else here.
import { readFileSync } from "node:fs";

// WSL2 `autoProxy=true` and Codex snapshots set HTTP(S)_PROXY / NODE_USE_ENV_PROXY, which otherwise send 127.0.0.1
// loopback hook requests into the user's proxy (:7897 -> HTTP 502). This helper only ever talks to local 127.0.0.1.
for (const proxyVar of ["NODE_USE_ENV_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
  delete process.env[proxyVar];
}
process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1,localhost,::1";

const CONTEXT_EVENTS = new Set(["SessionStart", "UserPromptSubmit"]);
const requestedBudget = Number(process.env.OMB_HOOK_TIMEOUT_MS);
const budgetMs = Number.isFinite(requestedBudget) && requestedBudget > 0 ? Math.min(requestedBudget, 4_000) : 4_000;
const MAX_INPUT_BYTES = 1024 * 1024;
const url = process.env.OMB_HOOK_URL ?? "";
const rawTokenFile = process.env.OMB_HOOK_TOKEN_FILE ?? "";

function resolveCrossHostPath(filePath: string): string {
  if (!filePath) return filePath;
  if (process.platform !== "win32") {
    const winDrive = /^(?:\\\\\?\\)?([a-zA-Z]):[\\/](.*)$/.exec(filePath);
    if (winDrive) {
      return `/mnt/${winDrive[1]!.toLowerCase()}/${winDrive[2]!.replace(/\\/g, "/")}`;
    }
  } else {
    const wslMount = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(filePath);
    if (wslMount) {
      const rest = (wslMount[2] ?? "").replace(/\//g, "\\");
      return rest ? `${wslMount[1]!.toUpperCase()}:\\${rest}` : `${wslMount[1]!.toUpperCase()}:\\`;
    }
  }
  return filePath;
}

const done = (out?: string) => {
  if (out === undefined) process.exit(0);
  process.stdout.write(out, () => process.exit(0));
};
process.stdout.on("error", () => process.exit(0));
const fuse = setTimeout(() => done(), budgetMs);
fuse.unref();

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    let bytes = 0;
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > MAX_INPUT_BYTES) return done();
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

async function main(): Promise<void> {
  const raw = await readStdin();
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return done();
    payload = parsed as Record<string, unknown>;
  } catch {
    return done();
  }
  const event = typeof payload.hook_event_name === "string"
    ? payload.hook_event_name
    : typeof payload.hookEventName === "string"
      ? payload.hookEventName
      : "";
  const tokenFile = resolveCrossHostPath(rawTokenFile);
  if (!event || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(url) || !tokenFile) return done();
  let token = "";
  try {
    token = readFileSync(tokenFile, "utf8").trim();
  } catch {
    return done();
  }
  if (!token) return done();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, budgetMs - 300));
  try {
    const response = await fetch(`${url}/api/internal/hook`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ event, payload }),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return done();
    const body = (await response.json().catch(() => null)) as { hookSpecificOutput?: unknown; context?: unknown } | null;
    if (body && typeof body === "object" && body.hookSpecificOutput && typeof body.hookSpecificOutput === "object") {
      return done(JSON.stringify({ hookSpecificOutput: body.hookSpecificOutput }));
    }
    // Claude Code reads plain-text stdout as model context only on SessionStart and UserPromptSubmit.
    if (body && typeof body === "object" && typeof body.context === "string" && body.context && CONTEXT_EVENTS.has(event)) {
      return done(body.context);
    }
    return done();
  } catch {
    return done();
  } finally {
    clearTimeout(timer);
  }
}

void main();
