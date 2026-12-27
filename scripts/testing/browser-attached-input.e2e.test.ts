// A person's input to a page in a Chrome the app attaches to by its address (My Chrome with a CDP address), while that
// Chrome shows another tab in front: the real server, agent-browser and Chrome. Runs when agent-browser resolves (tools
// directory, OMB_AGENT_BROWSER_PATH or PATH) or OMB_UI_E2E=1 asks for the download; otherwise skipped.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { closeBrowserSession, resolveAgentBrowserBinary } from "../../server/browser-engine.ts";
import { browserRuntimeEnv } from "../../server/browser-runtime.ts";
import { connectCdp } from "../../server/browser-sites.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import { launchVerificationServer, type VerificationServer } from "../control-omb.ts";
import { ensureUiBrowser, UI_TOOLS_DIR } from "./control-omb-ui.ts";

const enabled = process.env.OMB_UI_E2E === "1" || Boolean(resolveAgentBrowserBinary({ dataDir: UI_TOOLS_DIR, env: process.env }));
if (!enabled) console.log("skipping attached browser input e2e: no agent-browser binary resolves; set OMB_UI_E2E=1 to install the pinned release");

const PAGE = `<!doctype html><title>Sign in</title><body style="margin:0">
<form action="/done"><input name="user" style="position:absolute;left:400px;top:150px;width:200px;height:30px">
<input name="pin" type="password" style="position:absolute;left:400px;top:200px;width:200px;height:30px"><button style="position:absolute;left:400px;top:260px">Sign in</button></form>
<script>addEventListener("click", (event) => event.isTrusted && event.detail && fetch("/seen?" + new URLSearchParams({ click: event.clientX + "," + event.clientY })));</script>`;

let pages: Server;
let base = "";
let chrome: ChildProcess;
let profile = "";
let address = "";
let binary = "";
let fixture: VerificationServer;
const seen: string[] = [];

beforeAll(async () => {
  if (!enabled) return;
  const tools = await ensureUiBrowser(process.env, () => {}, UI_TOOLS_DIR);
  if (!tools.chrome) throw new Error("This recipe needs the pinned Chrome for Testing");
  binary = tools.binary;
  pages = createServer((req, res) => {
    if (req.url !== "/" && req.url !== "/favicon.ico") seen.push(decodeURIComponent(req.url ?? ""));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url === "/" ? PAGE : "<title>Done</title>");
  });
  await new Promise<void>((resolve) => pages.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(pages.address() as { port: number }).port}`;
  profile = mkdtempSync(join(tmpdir(), "omb-attached-chrome-"));
  chrome = spawn(tools.chrome, ["--headless", "--no-sandbox", "--no-first-run", "--password-store=basic", "--use-mock-keychain", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  await vi.waitFor(() => { if (!existsSync(portFile) || readFileSync(portFile, "utf8").trim().split("\n").length !== 2) throw new Error("Chrome has not opened its DevTools port"); }, { timeout: 20_000, interval: 100 });
  const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
  address = `ws://127.0.0.1:${port}${path}`;
  const cdp = await connectCdp(address);
  // In the background: a tab of the same window, so only one of the two is in front.
  await cdp.send("Target.createTarget", { url: "about:blank", background: true });
  cdp.close();
  fixture = await launchVerificationServer({}, undefined, undefined, { binaryPath: binary, executablePath: tools.chrome }, undefined, undefined, [], undefined, undefined, (config) => {
    config.features = { ...config.features, browser: true };
    config.browserEngine = { attachCdpUrl: address };
    config.browserProfiles = [{ id: "attached", name: "Attached", browser: "chrome" }];
  });
}, 600_000);

afterAll(async () => {
  if (!enabled) return;
  if (fixture) await closeBrowserSession(binary, browserRuntimeEnv({ HOME: fixture.info.dataDir, USERPROFILE: fixture.info.dataDir, PATH: process.env.PATH, XDG_RUNTIME_DIR: undefined, AGENT_BROWSER_SESSION: "attached" }));
  await fixture?.close();
  if (chrome) await waitForExit(chrome, { signal: "SIGTERM" });
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await new Promise((resolve) => pages?.close(resolve));
}, 60_000);

(enabled ? it : it.skip)("lets a person click, type and submit in the tab they see while another tab is in front", async () => {
  const { url } = fixture.info;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: await response.json() as any };
  };
  const { bot } = (await api("POST", "/api/bots", { name: "Visitor" })).body;
  expect((await api("PATCH", `/api/bots/${bot.id}`, { computer: "browser", browserProfile: "attached" })).status).toBe(200);
  const abort = new AbortController();
  const cdp = await connectCdp(address);
  try {
    const stream = await fetch(`${url}/api/bots/${bot.id}/browser/live?width=600&height=600`, { headers: { origin: url, accept: "text/event-stream" }, signal: abort.signal });
    let viewerId = "";
    const frames: Array<{ deviceWidth: number; deviceHeight: number }> = [];
    void (async () => {
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of stream.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}");
          if (block.startsWith("event: ready")) viewerId = data.viewerId;
          if (block.startsWith("event: frame")) { frames.push(data.metadata); void act({ type: "ack", seq: data.seq }).catch(() => undefined); }
        }
      }
    })().catch(() => undefined);
    const act = (body: Record<string, unknown>) => api("POST", `/api/bots/${bot.id}/browser/action`, { ...body, viewerId });
    await expect.poll(() => frames.length, { timeout: 60_000 }).toBeGreaterThan(0);

    expect((await act({ type: "take" })).status).toBe(200);
    expect((await act({ type: "navigate", url: `${base}/` })).status).toBe(200);
    const { targetInfos } = await cdp.send("Target.getTargets") as { targetInfos: Array<{ targetId: string; type: string; url: string }> };
    const other = targetInfos.find((target) => target.type === "page" && target.url === "about:blank")!;
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: targetInfos.find((target) => target.url === `${base}/`)!.targetId, flatten: true }) as { sessionId: string };
    const { result } = await cdp.send("Runtime.evaluate", { expression: "[innerWidth, innerHeight]", returnByValue: true }, sessionId) as { result: { value: number[] } };
    expect([frames.at(-1)!.deviceWidth, frames.at(-1)!.deviceHeight]).toEqual(result.value);

    await cdp.send("Target.activateTarget", { targetId: other.targetId });
    const shown = frames.length;
    const click = async (x: number, y: number) => {
      for (const eventType of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        expect((await act({ type: "input_mouse", eventType, x, y, button: eventType === "mouseMoved" ? "none" : "left", clickCount: eventType === "mouseMoved" ? 0 : 1, modifiers: 0 })).status).toBe(200);
      }
    };
    const type = (text: string) => act({ type: "input_keyboard", eventType: "char", text });
    const press = (key: string, windowsVirtualKeyCode: number) => act({ type: "input_keyboard", eventType: "keyDown", key, code: key, windowsVirtualKeyCode, modifiers: 0 });
    await click(500, 165);
    await type("你好");
    await press("Tab", 9);
    await type("1234");
    await expect.poll(() => frames.length, { timeout: 5_000 }).toBeGreaterThan(shown);
    await press("Enter", 13);
    await expect.poll(() => seen, { timeout: 5_000 }).toEqual(["/seen?click=500,165", "/done?user=你好&pin=1234"]);
  } finally {
    abort.abort();
    cdp.close();
  }
}, 120_000);
