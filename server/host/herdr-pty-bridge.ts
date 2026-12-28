/**
 * Bidirectional WebSocket <-> herdr-core framed PTY bridge (`hello { framed: true }` ->
 * `terminal.attach`), handling UTF-8 streaming, `CREDIT` flow control, `RESIZE`, and `FOCUS`.
 */
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { StringDecoder } from "node:string_decoder";
import type { WebSocket } from "ws";

import { herdrAddressOfAgentId } from "../../shared/external-agents.ts";
import type { HerdrPtyClientMessage, HerdrPtyServerMessage } from "../../shared/herdr-workspace-types.ts";
import {
  discoverHerdrEndpoint,
  ensureHerdrDaemon,
  type HerdrEndpoint,
  type HerdrHostKind,
  type RawDuplexStream,
} from "./herdr-daemon.ts";

const FRAME_DATA = 0;
const FRAME_CREDIT = 1;
const FRAME_CLOSE = 2;
const FRAME_RESIZE = 3;
const FRAME_FOCUS = 4;
const WS_OPEN = 1;

export interface AttachHerdrPtyWebSocketOptions {
  terminalOrAgentId: string;
  cols?: number;
  rows?: number;
  history?: number;
  /** The viewer's colors as `#rrggbb`; Herdr answers the program's color queries with them from this attach on. */
  display?: { bg?: string; fg?: string; cursor?: string };
  /** What the viewer types, as it is passed on. */
  onInput?: (data: string) => void;
  endpoint?: HerdrEndpoint | null;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  resourcesPath?: string;
  wslMachineName?: string;
  autoEnsureDaemon?: boolean;
  openRawStream?: (endpoint: HerdrEndpoint) => Promise<RawDuplexStream> | RawDuplexStream;
  timeoutMs?: number;
}

function encodeFrame(channel: number, kind: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(9);
  header.writeUInt32LE(channel >>> 0, 0);
  header.writeUInt8(kind & 0xff, 4);
  header.writeUInt32LE(payload.length >>> 0, 5);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

function defaultOpenStream(endpoint: HerdrEndpoint): Promise<RawDuplexStream> {
  if (endpoint.kind === "socket") {
    return new Promise((resolveStream, rejectStream) => {
      const socket = createConnection(endpoint.path);
      let connected = false;
      socket.once("connect", () => {
        connected = true;
        resolveStream({
          readable: socket,
          write: (chunk, cb) => socket.write(chunk, cb),
          close: () => socket.destroy(),
        });
      });
      socket.once("error", (err) => {
        if (!connected) rejectStream(err);
      });
    });
  }
  return new Promise((resolveStream, rejectStream) => {
    const child = spawn(endpoint.command, endpoint.args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let spawned = false;
    child.once("error", (err) => {
      if (!spawned) rejectStream(err);
    });
    child.once("spawn", () => {
      spawned = true;
      resolveStream({
        readable: child.stdout,
        write: (chunk, cb) => {
          if (!child.stdin.destroyed) child.stdin.write(chunk, cb);
          else cb?.();
        },
        close: () => {
          try {
            child.stdin.end();
            child.kill();
          } catch {}
        },
      });
    });
  });
}

export function resolvePtyTerminalAddress(
  idOrTerminal: string,
  hostKind: HerdrHostKind,
  wslMachineName = "wsl",
): string {
  const trimmed = idOrTerminal.trim();
  if (trimmed.startsWith("herdr:")) {
    const parts = trimmed.split(":");
    if (parts.length >= 3) {
      const machine = parts[1]!;
      const localId = herdrAddressOfAgentId(trimmed);
      if (machine === "wsl") {
        return hostKind === "win32-bridge" && !localId.includes("/")
          ? `${wslMachineName}/${localId}`
          : localId.replace(/^wsl\//, hostKind === "wsl-local" ? "" : `${wslMachineName}/`);
      }
      return localId;
    }
  }
  if (hostKind === "wsl-local" && trimmed.startsWith(`${wslMachineName}/`)) {
    return trimmed.slice(wslMachineName.length + 1);
  }
  return trimmed;
}

function sendWsJson(ws: WebSocket, msg: HerdrPtyServerMessage): void {
  if (ws.readyState === WS_OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export async function attachHerdrPtyWebSocket(
  ws: WebSocket,
  options: AttachHerdrPtyWebSocketOptions,
): Promise<{ close(): void }> {
  const clampCols = (n: number) => Math.max(20, Math.min(500, Math.trunc(n)));
  const clampRows = (n: number) => Math.max(8, Math.min(300, Math.trunc(n)));
  let initialCols = clampCols(options.cols ?? 120);
  let initialRows = clampRows(options.rows ?? 36);
  const history = Math.max(0, Math.min(10_000, Math.trunc(options.history ?? 1500)));
  const timeoutMs = options.timeoutMs ?? 10_000;

  let disposed = false;
  let stream: RawDuplexStream | null = null;
  let streamChannel: number | null = null;
  const queuedClientFrames: Array<{ msg?: HerdrPtyClientMessage; rawBytes?: Buffer }> = [];
  let pendingBytes = 0;
  const decoder = new StringDecoder("utf8");

  const forwardClientItem = (item: { msg?: HerdrPtyClientMessage; rawBytes?: Buffer }) => {
    if (disposed || !stream || streamChannel === null) return;
    if (item.rawBytes) {
      stream.write(encodeFrame(streamChannel, FRAME_DATA, item.rawBytes));
      options.onInput?.(item.rawBytes.toString("utf8"));
      return;
    }
    const msg = item.msg;
    if (!msg) return;
    if (msg.type === "input" && typeof msg.data === "string" && msg.data.length > 0) {
      stream.write(encodeFrame(streamChannel, FRAME_DATA, Buffer.from(msg.data, "utf8")));
      options.onInput?.(msg.data);
    } else if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number") {
      const resizeBuf = Buffer.alloc(4);
      resizeBuf.writeUInt16LE(clampCols(msg.cols), 0);
      resizeBuf.writeUInt16LE(clampRows(msg.rows), 2);
      stream.write(encodeFrame(streamChannel, FRAME_RESIZE, resizeBuf));
    } else if (msg.type === "focus" && typeof msg.focused === "boolean") {
      stream.write(encodeFrame(streamChannel, FRAME_FOCUS, Buffer.from([msg.focused ? 1 : 0])));
    } else if (msg.type === "ping") {
      sendWsJson(ws, { type: "pong" });
    }
  };

  const cleanup = (closeWs = false) => {
    if (disposed) return;
    disposed = true;
    const activeStream = stream;
    const activeCh = streamChannel;
    stream = null;
    streamChannel = null;
    if (activeStream && activeCh !== null) {
      try {
        activeStream.write(encodeFrame(activeCh, FRAME_CLOSE, Buffer.alloc(0)), () => activeStream.close());
      } catch {
        activeStream.close();
      }
    } else {
      activeStream?.close();
    }
    if (closeWs && ws.readyState === WS_OPEN) {
      try { ws.close(); } catch {}
    }
  };

  ws.on("message", (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    if (disposed) return;
    const buf = Buffer.isBuffer(raw)
      ? raw
      : Array.isArray(raw)
        ? Buffer.concat(raw)
        : Buffer.from(raw);
    if (isBinary) {
      if (streamChannel !== null) forwardClientItem({ rawBytes: buf });
      else queuedClientFrames.push({ rawBytes: buf });
      return;
    }
    const text = buf.toString("utf8");
    let parsed: HerdrPtyClientMessage | null = null;
    try {
      const candidate = JSON.parse(text) as { type?: unknown };
      if (candidate && typeof candidate === "object" && typeof candidate.type === "string") {
        parsed = candidate as HerdrPtyClientMessage;
      }
    } catch {
      parsed = { type: "input", data: text };
    }
    if (!parsed) return;
    if (parsed.type === "ping") {
      sendWsJson(ws, { type: "pong" });
      return;
    }
    if (streamChannel === null) {
      if (parsed.type === "resize" && typeof parsed.cols === "number" && typeof parsed.rows === "number") {
        initialCols = clampCols(parsed.cols);
        initialRows = clampRows(parsed.rows);
      }
      queuedClientFrames.push({ msg: parsed });
    } else {
      forwardClientItem({ msg: parsed });
    }
  });

  ws.on("close", () => cleanup(false));
  ws.on("error", () => cleanup(false));

  const autoDaemon =
    options.autoEnsureDaemon ?? (options.openRawStream === undefined && options.endpoint === undefined);
  if (autoDaemon) {
    try {
      await ensureHerdrDaemon({
        platform: options.platform,
        env: options.env,
        resourcesPath: options.resourcesPath,
      });
    } catch {}
  }

  if (disposed) return { close: () => cleanup(true) };

  const endpoint =
    options.endpoint !== undefined
      ? options.endpoint
      : discoverHerdrEndpoint({
          platform: options.platform,
          env: options.env,
          resourcesPath: options.resourcesPath,
        });

  if (!endpoint) {
    sendWsJson(ws, { type: "error", message: "herdr-core endpoint is unavailable." });
    cleanup(true);
    return { close: () => cleanup(true) };
  }

  const terminal = resolvePtyTerminalAddress(
    options.terminalOrAgentId,
    endpoint.hostKind,
    options.wslMachineName ?? "wsl",
  );

  try {
    stream = await (options.openRawStream ?? defaultOpenStream)(endpoint);
  } catch (err) {
    sendWsJson(ws, { type: "error", message: err instanceof Error ? err.message : String(err) });
    cleanup(true);
    return { close: () => cleanup(true) };
  }

  if (disposed) {
    stream.close();
    return { close: () => cleanup(true) };
  }

  await new Promise<void>((resolveReady) => {
    let readySettled = false;
    let mode: "line" | "framed" = "line";
    let readBuf = Buffer.alloc(0);
    let ready: Extract<HerdrPtyServerMessage, { type: "ready" }> | undefined;

    const settleReady = () => {
      if (!readySettled) {
        readySettled = true;
        clearTimeout(handshakeTimer);
        resolveReady();
      }
    };

    const handshakeTimer = setTimeout(() => {
      sendWsJson(ws, { type: "error", message: `Timed out attaching terminal ${terminal}` });
      cleanup(true);
      settleReady();
    }, timeoutMs);
    handshakeTimer.unref?.();

    const activeStream = stream!;
    activeStream.readable.on("error", (err) => {
      if (!disposed) sendWsJson(ws, { type: "error", message: err instanceof Error ? err.message : String(err) });
      cleanup(true);
      settleReady();
    });

    activeStream.readable.on("close", () => {
      const remaining = decoder.end();
      if (remaining && !disposed) sendWsJson(ws, { type: "data", data: remaining });
      cleanup(true);
      settleReady();
    });

    activeStream.readable.on("data", (chunk: Buffer) => {
      if (disposed) return;
      readBuf = Buffer.concat([readBuf, chunk]);

      if (mode === "line") {
        const nl = readBuf.indexOf(10);
        if (nl === -1) return;
        const line = readBuf.subarray(0, nl).toString("utf8").trim();
        readBuf = readBuf.subarray(nl + 1);
        interface HelloWire { result?: { framed?: boolean }; error?: { message?: string } }
        let hello: HelloWire | null = null;
        try { hello = JSON.parse(line) as HelloWire; } catch {}
        if (!hello?.result?.framed) {
          sendWsJson(ws, { type: "error", message: hello?.error?.message || "herdr-core rejected framed mode" });
          cleanup(true);
          settleReady();
          return;
        }
        mode = "framed";
        const attachPayload = Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "terminal.attach",
            params: { terminal, cols: initialCols, rows: initialRows, history, observe: false, display: options.display ?? {} },
          }),
          "utf8",
        );
        activeStream.write(encodeFrame(0, FRAME_DATA, attachPayload));
      }

      while (mode === "framed" && readBuf.length >= 9) {
        const ch = readBuf.readUInt32LE(0);
        const kind = readBuf.readUInt8(4);
        const len = readBuf.readUInt32LE(5);
        if (readBuf.length < 9 + len) break;
        const payload = readBuf.subarray(9, 9 + len);
        readBuf = readBuf.subarray(9 + len);

        if (ch === 0 && kind === FRAME_DATA) {
          interface AttachRpcWire {
            id?: number;
            result?: { channel?: number; terminal?: { cols?: number; rows?: number } };
            error?: { message?: string };
          }
          let rpc: AttachRpcWire | null = null;
          try { rpc = JSON.parse(payload.toString("utf8")) as AttachRpcWire; } catch {}
          if (rpc?.id === 2) {
            if (rpc.error) {
              sendWsJson(ws, { type: "error", message: rpc.error.message || `Cannot attach ${terminal}` });
              cleanup(true);
              settleReady();
              return;
            }
            const assignedCh = rpc.result?.channel ?? 1;
            streamChannel = assignedCh;
            const readyCols = rpc.result?.terminal?.cols ?? initialCols;
            const readyRows = rpc.result?.terminal?.rows ?? initialRows;
            ready = { type: "ready", terminal, cols: readyCols, rows: readyRows };
            const resizeBuf = Buffer.alloc(4);
            resizeBuf.writeUInt16LE(initialCols, 0);
            resizeBuf.writeUInt16LE(initialRows, 2);
            activeStream.write(encodeFrame(assignedCh, FRAME_RESIZE, resizeBuf));
            while (queuedClientFrames.length > 0) {
              forwardClientItem(queuedClientFrames.shift()!);
            }
            settleReady();
          }
          continue;
        }

        if (streamChannel !== null && ch === streamChannel) {
          if (kind === FRAME_DATA) {
            if (len > 0) {
              pendingBytes += len;
              const text = decoder.write(payload);
              if (!text || ws.readyState !== WS_OPEN) continue;
              const sent = pendingBytes;
              pendingBytes = 0;
              ws.send(JSON.stringify({ type: "data", data: text }), (error) => {
                if (error || disposed || !stream || ws.readyState !== WS_OPEN) return;
                const credit = Buffer.alloc(4);
                credit.writeUInt32LE(sent, 0);
                stream.write(encodeFrame(ch, FRAME_CREDIT, credit));
              });
              if (ready) {
                sendWsJson(ws, ready);
                ready = undefined;
              }
            }
          } else if (kind === FRAME_CLOSE) {
            const tail = decoder.end();
            if (tail) sendWsJson(ws, { type: "data", data: tail });
            sendWsJson(ws, { type: "exit", reason: payload.toString("utf8") || "closed" });
            cleanup(true);
          }
        }
      }
    });

    activeStream.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { generation: 1, framed: true } })}\n`,
    );
  });

  return { close: () => cleanup(true) };
}
