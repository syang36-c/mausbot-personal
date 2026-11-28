/**
 * Bundled binary discovery, background daemon supervision (`hc server start` + WSL auto-bridge),
 * and multiplexed binary-framed PTY sizer (`hello { framed: true }` -> `terminal.attach` +
 * `FOCUS`/`RESIZE`/`CREDIT`) for herdr-core.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir, userInfo } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

export type HerdrHostKind = "win32-bridge" | "wsl-local";
export type HerdrEndpoint =
  | { kind: "command"; command: string; args: string[]; hostKind: HerdrHostKind }
  | { kind: "socket"; path: string; hostKind: HerdrHostKind };

export interface HerdrBinaryLookupOptions {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; resourcesPath?: string;
  exists?: (path: string) => boolean; readDir?: (path: string) => string[];
}

export interface EnsureHerdrDaemonOptions extends HerdrBinaryLookupOptions {
  hcBinary?: string; timeoutMs?: number;
  runCommand?: (file: string, args: string[], timeoutMs: number) => Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface EnsureHerdrDaemonResult {
  ok: boolean; hcBinary?: string; started: boolean; pid?: number; version?: string; wslState?: string; reason?: string;
}

export interface RawDuplexStream {
  readable: Readable; write(chunk: Buffer | string, cb?: () => void): void; close(): void; unref?(): void;
}

export interface ResizeHerdrOptions {
  timeoutMs?: number; settleMs?: number;
  openRawStream?: (endpoint: HerdrEndpoint) => Promise<RawDuplexStream> | RawDuplexStream;
}

export interface HerdrFramedSizer {
  resize(endpoint: HerdrEndpoint | string | null, terminal: string, cols: number, rows: number): Promise<{ cols: number; rows: number }>;
  detach(terminal: string): void;
  close(): void;
}

const REPO_DEV_STAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist-native/herdr-core/win32-x64");
const MAX_SIZER_CHANNELS = 8;

function safeUsername(): string { try { return userInfo().username; } catch { return ""; } }
function parseJsonSafe<T>(raw: string): T | null { try { return JSON.parse(raw.trim()) as T; } catch { return null; } }

/** Resolves bundled `resources/herdr-core/hc.exe` first, then standalone installs and sockets. */
export function discoverHerdrEndpoint(options: HerdrBinaryLookupOptions = {}): HerdrEndpoint | null {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const listDir = options.readDir ?? ((dir: string) => { try { return readdirSync(dir); } catch { return []; } });
  const resourcesPath = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? "";

  const explicitSocket = env.HC_SOCKET?.trim();
  if (explicitSocket) return { kind: "socket", path: explicitSocket, hostKind: platform === "win32" ? "win32-bridge" : "wsl-local" };

  const explicitBin = env.HERDR_CORE_BIN?.trim() || env.HC_BIN?.trim();
  if (explicitBin && exists(explicitBin)) {
    const isExe = explicitBin.toLowerCase().endsWith(".exe") || platform === "win32";
    return { kind: "command", command: explicitBin, args: ["connect"], hostKind: isExe ? "win32-bridge" : "wsl-local" };
  }

  if (platform === "win32") {
    const winDirs: string[] = [];
    if (resourcesPath) winDirs.push(win32.join(resourcesPath, "herdr-core"));
    if (options.exists === undefined) winDirs.push(REPO_DEV_STAGE);
    const localAppData = env.LOCALAPPDATA || win32.join(env.USERPROFILE || homedir(), "AppData", "Local");
    winDirs.push(win32.join(localAppData, "Programs", "openmausbot", "resources", "herdr-core"));
    winDirs.push(win32.join(localAppData, "Programs", "herdr-core"));

    for (const dir of winDirs) {
      for (const binName of ["hc.exe", "herdr-core.exe"]) {
        const candidate = win32.join(dir, binName);
        if (exists(candidate)) return { kind: "command", command: candidate, args: ["connect"], hostKind: "win32-bridge" };
      }
    }
    const username = env.USERNAME || safeUsername();
    if (username) {
      const pipe = `\\\\.\\pipe\\herdr-core-${username}-${env.HC_SESSION?.trim() || "default"}.sock`;
      if (exists(pipe)) return { kind: "socket", path: pipe, hostKind: "win32-bridge" };
    }
    return null;
  }

  const wslInterop = Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || exists("/proc/sys/fs/binfmt_misc/WSLInterop");
  if (wslInterop && exists("/mnt/c/Users")) {
    const skip = new Set(["Public", "Default", "Default User", "All Users"]);
    const users = ["admin", ...listDir("/mnt/c/Users").filter((u) => u !== "admin" && !skip.has(u))];
    for (const user of users) {
      for (const rel of ["AppData/Local/Programs/openmausbot/resources/herdr-core", "AppData/Local/Programs/herdr-core"]) {
        for (const binName of ["hc.exe", "herdr-core.exe"]) {
          const winBin = posix.join("/mnt/c/Users", user, rel, binName);
          if (exists(winBin)) return { kind: "command", command: winBin, args: ["connect"], hostKind: "win32-bridge" };
        }
      }
    }
  }

  const home = env.HOME || homedir();
  for (const binName of ["hc", "herdr-core"]) {
    const localBin = join(home, ".local", "bin", binName);
    if (exists(localBin)) return { kind: "command", command: localBin, args: ["connect"], hostKind: "wsl-local" };
  }
  const runtimeDir = env.XDG_RUNTIME_DIR?.trim() || (typeof process.getuid === "function" ? `/run/user/${process.getuid()}` : "");
  if (runtimeDir) {
    const sock = posix.join(runtimeDir, "herdr-core", `${env.HC_SESSION?.trim() || "default"}.sock`);
    if (exists(sock)) return { kind: "socket", path: sock, hostKind: "wsl-local" };
  }
  return null;
}

function defaultRunCommand(file: string, args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    execFile(file, args, { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const exitCode = err && typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : err ? 1 : 0;
      resolvePromise({ code: exitCode, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

async function detectWslViaCommand(runCmd: NonNullable<EnsureHerdrDaemonOptions["runCommand"]>): Promise<string | null> {
  const listRes = await runCmd("wsl.exe", ["-l", "-q"], 4_000);
  const distros = listRes.stdout.replace(/\0/g, "").split(/\r?\n/).map((s) => s.trim()).filter((s) => Boolean(s) && !s.toLowerCase().startsWith("docker-desktop"));
  const probeScript = 'export PATH="$HOME/.local/bin:$PATH"; command -v hc || command -v herdr-core';
  for (const distro of distros.length > 0 ? distros : [""]) {
    const probeArgs = distro ? ["-d", distro, "-e", "sh", "-c", probeScript] : ["-e", "sh", "-c", probeScript];
    const probe = await runCmd("wsl.exe", probeArgs, 5_000);
    if (probe.code === 0 && probe.stdout.trim()) return distro ? `wsl.exe -d ${distro} --cd ~ -e sh -c` : "wsl.exe --cd ~ -e sh -c";
  }
  return null;
}

/** Ensures `herdr-core` is running and (on Windows) bridges the WSL machine automatically. */
export async function ensureHerdrDaemon(options: EnsureHerdrDaemonOptions = {}): Promise<EnsureHerdrDaemonResult> {
  const runCmd = options.runCommand ?? defaultRunCommand;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const endpoint: HerdrEndpoint | null = options.hcBinary
    ? { kind: "command", command: options.hcBinary, args: ["connect"], hostKind: options.hcBinary.toLowerCase().endsWith(".exe") ? "win32-bridge" : "wsl-local" }
    : discoverHerdrEndpoint(options);

  if (!endpoint || endpoint.kind !== "command") {
    return { ok: Boolean(endpoint), started: false, reason: endpoint ? "socket_only" : "binary_not_found" };
  }

  const hcBin = endpoint.command;
  let started = false;
  let statusRes = await runCmd(hcBin, ["server", "status", "--json"], 5_000);
  let statusJson = statusRes.code === 0 ? parseJsonSafe<{ pid?: number; version?: string }>(statusRes.stdout) : null;

  if (!statusJson?.pid) {
    const startRes = await runCmd(hcBin, ["server", "start", "--json"], timeoutMs);
    started = startRes.code === 0;
    statusRes = await runCmd(hcBin, ["server", "status", "--json"], 5_000);
    statusJson = statusRes.code === 0 ? parseJsonSafe<{ pid?: number; version?: string }>(statusRes.stdout) : null;
    if (!statusJson?.pid) return { ok: false, hcBinary: hcBin, started: false, reason: startRes.stderr.trim() || "start_failed" };
  }

  let wslState: string | undefined;
  if (endpoint.hostKind === "win32-bridge") {
    const machRes = await runCmd(hcBin, ["machine", "ls", "--json"], 6_000);
    const machList = parseJsonSafe<{ machines?: Array<{ name: string; state: string; via?: boolean; target: string }> }>(machRes.stdout)?.machines ?? [];
    const wslEntry = machList.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
    if (wslEntry) {
      wslState = wslEntry.state;
      if (wslEntry.state !== "connected") {
        await runCmd(hcBin, ["exec", "--on", wslEntry.name, "true"], 8_000);
        const recheck = await runCmd(hcBin, ["machine", "ls", "--json"], 5_000);
        wslState = parseJsonSafe<{ machines?: Array<{ name: string; state: string }> }>(recheck.stdout)?.machines?.find((m) => m.name === wslEntry.name)?.state ?? wslEntry.state;
      }
    } else if ((options.platform ?? process.platform) === "win32") {
      const viaCmd = await detectWslViaCommand(runCmd);
      if (viaCmd) {
        const addRes = await runCmd(hcBin, ["machine", "add", "--name", "wsl", "--via", viaCmd, "--json"], 15_000);
        wslState = addRes.code === 0 ? "connected" : "unreachable";
      }
    }
  }

  return {
    ok: true, hcBinary: hcBin, started,
    ...(typeof statusJson.pid === "number" ? { pid: statusJson.pid } : {}),
    ...(typeof statusJson.version === "string" ? { version: statusJson.version } : {}),
    ...(wslState ? { wslState } : {}),
  };
}

function encodeFrame(channel: number, kind: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(9);
  header.writeUInt32LE(channel >>> 0, 0);
  header.writeUInt8(kind & 0xff, 4);
  header.writeUInt32LE(payload.length >>> 0, 5);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

function toEndpoint(endpointOrBinary: HerdrEndpoint | string | null): HerdrEndpoint | null {
  return typeof endpointOrBinary === "string"
    ? { kind: "command", command: endpointOrBinary, args: ["connect"], hostKind: endpointOrBinary.toLowerCase().endsWith(".exe") ? "win32-bridge" : "wsl-local" }
    : endpointOrBinary;
}

function defaultOpenRawStream(endpoint: HerdrEndpoint): Promise<RawDuplexStream> {
  if (endpoint.kind === "socket") {
    return new Promise((resolveStream, rejectStream) => {
      const socket = createConnection(endpoint.path);
      let connected = false;
      socket.once("connect", () => {
        connected = true;
        resolveStream({ readable: socket, write: (c, cb) => socket.write(c, cb), close: () => socket.destroy(), unref: () => socket.unref() });
      });
      socket.once("error", (err) => { if (!connected) rejectStream(err); });
    });
  }
  return new Promise((resolveStream, rejectStream) => {
    const child = spawn(endpoint.command, endpoint.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let spawned = false;
    child.once("error", (err) => { if (!spawned) rejectStream(err); });
    child.once("spawn", () => {
      spawned = true;
      resolveStream({
        readable: child.stdout,
        write: (c, cb) => { if (!child.stdin.destroyed) child.stdin.write(c, cb); else cb?.(); },
        close: () => { try { child.stdin.end(); child.kill(); } catch {} },
        unref: () => {
          child.unref();
          for (const s of [child.stdout, child.stderr, child.stdin]) (s as unknown as { unref?: () => void }).unref?.();
        },
      });
    });
  });
}

function writeFocusAndResize(stream: RawDuplexStream, ch: number, cols: number, rows: number, settleMs: number): Promise<void> {
  const resizeBuf = Buffer.alloc(4);
  resizeBuf.writeUInt16LE(cols, 0);
  resizeBuf.writeUInt16LE(rows, 2);
  return new Promise((done) => {
    stream.write(Buffer.concat([encodeFrame(ch, 4, Buffer.from([1])), encodeFrame(ch, 3, resizeBuf)]), () => { setTimeout(done, settleMs).unref?.(); });
  });
}

/** Multiplexed framed connection holding viewer channels (`CREDIT`-drained) so PTYs keep their viewport size. */
export function createHerdrFramedSizer(options: {
  timeoutMs?: number; settleMs?: number; unrefStream?: boolean;
  openRawStream?: (endpoint: HerdrEndpoint) => Promise<RawDuplexStream> | RawDuplexStream;
} = {}): HerdrFramedSizer {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const settleMs = options.settleMs ?? 50;
  const openStream = options.openRawStream ?? defaultOpenRawStream;
  let stream: RawDuplexStream | null = null;
  let connecting: Promise<RawDuplexStream> | null = null;
  let nextRpcId = 2;
  const channels = new Map<string, number>();
  const byChannel = new Map<number, string>();
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  function resetState(err?: Error): void {
    const active = stream;
    stream = null; connecting = null; channels.clear(); byChannel.clear();
    for (const [, p] of pending) { clearTimeout(p.timer); p.reject(err ?? new Error("herdr sizer closed")); }
    pending.clear(); active?.close();
  }

  async function ensureConnected(endpoint: HerdrEndpoint): Promise<RawDuplexStream> {
    if (stream) return stream;
    if (connecting) return connecting;
    connecting = (async () => {
      const raw = await openStream(endpoint);
      if (options.unrefStream) raw.unref?.();
      let mode: "line" | "framed" = "line";
      let buf = Buffer.alloc(0);

      await new Promise<void>((resolveHello, rejectHello) => {
        let helloDone = false;
        const helloTimer = setTimeout(() => { if (!helloDone) { helloDone = true; rejectHello(new Error("herdr framed hello timed out")); } }, timeoutMs);
        helloTimer.unref?.();
        raw.readable.on("error", (err) => {
          const e = err instanceof Error ? err : new Error(String(err));
          if (!helloDone) { helloDone = true; clearTimeout(helloTimer); rejectHello(e); } else resetState(e);
        });
        raw.readable.on("close", () => {
          if (!helloDone) { helloDone = true; clearTimeout(helloTimer); rejectHello(new Error("herdr framed stream closed during hello")); }
          else resetState();
        });
        raw.readable.on("data", (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          if (mode === "line") {
            const nl = buf.indexOf(10);
            if (nl === -1) return;
            const line = buf.subarray(0, nl).toString("utf8").trim();
            buf = buf.subarray(nl + 1);
            const hello = parseJsonSafe<{ result?: { framed?: boolean }; error?: { message?: string } }>(line);
            if (!hello?.result?.framed) { helloDone = true; clearTimeout(helloTimer); rejectHello(new Error(hello?.error?.message || "herdr-core rejected framed mode")); return; }
            mode = "framed"; helloDone = true; clearTimeout(helloTimer); resolveHello();
          }
          while (mode === "framed" && buf.length >= 9) {
            const ch = buf.readUInt32LE(0), kind = buf.readUInt8(4), len = buf.readUInt32LE(5);
            if (buf.length < 9 + len) break;
            const payload = buf.subarray(9, 9 + len);
            buf = buf.subarray(9 + len);
            if (ch === 0 && kind === 0) {
              const msg = parseJsonSafe<{ id?: number; result?: unknown; error?: { message?: string } }>(payload.toString("utf8"));
              const entry = typeof msg?.id === "number" ? pending.get(msg.id) : undefined;
              if (entry && typeof msg?.id === "number") {
                pending.delete(msg.id); clearTimeout(entry.timer);
                if (msg.error) entry.reject(new Error(msg.error.message || "herdr framed RPC error")); else entry.resolve(msg.result);
              }
            } else if (ch > 0 && kind === 0 && len > 0) {
              const credit = Buffer.alloc(4); credit.writeUInt32LE(len >>> 0, 0);
              raw.write(encodeFrame(ch, 1, credit));
            } else if (ch > 0 && kind === 2) {
              const term = byChannel.get(ch);
              if (term) { channels.delete(term); byChannel.delete(ch); }
            }
          }
        });
        raw.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { generation: 1, framed: true } })}\n`);
      });
      stream = raw;
      return raw;
    })();
    try { return await connecting; } finally { connecting = null; }
  }

  function detach(terminal: string): void {
    const ch = channels.get(terminal);
    if (ch !== undefined) { channels.delete(terminal); byChannel.delete(ch); stream?.write(encodeFrame(ch, 2, Buffer.alloc(0))); }
  }

  return {
    async resize(endpointOrBinary, terminal, cols, rows) {
      const clampedCols = Math.max(20, Math.min(500, Math.trunc(cols)));
      const clampedRows = Math.max(8, Math.min(300, Math.trunc(rows)));
      const endpoint = toEndpoint(endpointOrBinary);
      if (!endpoint) throw new Error("herdr-core endpoint unavailable for resize");
      const raw = await ensureConnected(endpoint);
      for (const [otherTerm, otherCh] of channels) if (otherTerm !== terminal) raw.write(encodeFrame(otherCh, 4, Buffer.from([0])));
      let ch = channels.get(terminal);
      if (ch === undefined) {
        if (channels.size >= MAX_SIZER_CHANNELS) { const oldest = channels.keys().next().value; if (oldest) detach(oldest); }
        const id = nextRpcId++;
        const attached = await new Promise<{ channel?: number }>((res, rej) => {
          const timer = setTimeout(() => { pending.delete(id); rej(new Error("terminal.attach timed out")); }, timeoutMs);
          timer.unref?.();
          pending.set(id, { resolve: (v) => res(v as { channel?: number }), reject: rej, timer });
          raw.write(encodeFrame(0, 0, Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, method: "terminal.attach", params: { terminal, cols: clampedCols, rows: clampedRows, observe: false, history: 0 } }), "utf8")));
        });
        ch = attached.channel ?? 1;
        channels.set(terminal, ch); byChannel.set(ch, terminal);
      } else {
        channels.delete(terminal); channels.set(terminal, ch);
      }
      await writeFocusAndResize(raw, ch, clampedCols, clampedRows, settleMs);
      return { cols: clampedCols, rows: clampedRows };
    },
    detach,
    close: () => resetState(),
  };
}

let sharedSizer: HerdrFramedSizer | null = null;

/** Resizes a live local or remote (`wsl/*`) Herdr PTY via framed `terminal.attach` + `FOCUS`/`RESIZE`. */
export async function resizeHerdrTerminal(
  endpointOrBinary: HerdrEndpoint | string | null,
  terminal: string,
  cols: number,
  rows: number,
  options: ResizeHerdrOptions = {},
): Promise<{ cols: number; rows: number }> {
  if (options.openRawStream) {
    const sizer = createHerdrFramedSizer({ ...options });
    try { return await sizer.resize(endpointOrBinary, terminal, cols, rows); }
    finally { sizer.detach(terminal); sizer.close(); }
  }
  sharedSizer ??= createHerdrFramedSizer({ timeoutMs: options.timeoutMs, settleMs: options.settleMs, unrefStream: true });
  return sharedSizer.resize(endpointOrBinary, terminal, cols, rows);
}
