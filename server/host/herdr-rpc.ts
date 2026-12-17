import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import type { Readable } from "node:stream";

import type { HerdrEndpoint, HerdrTransport } from "./herdr-client.ts";

export class HerdrRpcError extends Error {
  readonly code: number; readonly kind: string; readonly hint?: string;
  constructor(message: string, options: { code?: number; kind?: string; hint?: string } = {}) {
    super(options.hint ? `${message} (${options.hint})` : message);
    this.name = "HerdrRpcError"; this.code = options.code ?? -32000;
    this.kind = options.kind ?? "rpc_error"; this.hint = options.hint;
  }
}

function wireLineStream(readable: Readable, writeRaw: (t: string) => void, disposeRaw: () => void) {
  const lineListeners: Array<(line: string) => void> = [];
  const closeListeners: Array<(error?: Error) => void> = [];
  let buffer = "";
  let closed = false;
  readable.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.length > 0) for (const cb of lineListeners) cb(line);
    }
  });
  return {
    transport: {
      writeLine(line: string) { if (!closed) writeRaw(line.endsWith("\n") ? line : `${line}\n`); },
      onLine(cb: (line: string) => void) { lineListeners.push(cb); },
      onClose(cb: (err?: Error) => void) { closeListeners.push(cb); },
      close() { closed = true; disposeRaw(); },
    } satisfies HerdrTransport,
    emitClose(err?: Error) {
      if (closed) return;
      closed = true;
      for (const cb of closeListeners) cb(err);
    },
  };
}

export function defaultOpenTransport(endpoint: HerdrEndpoint): Promise<HerdrTransport> {
  if (endpoint.kind === "socket") {
    return new Promise((resolve, reject) => {
      const socket = createConnection(endpoint.path);
      let settled = false;
      const { transport, emitClose } = wireLineStream(socket, (s) => socket.write(s), () => socket.destroy());
      socket.once("connect", () => { settled = true; resolve(transport); });
      socket.on("error", (err) => { if (!settled) { settled = true; reject(err); } else emitClose(err); });
      socket.on("close", () => emitClose());
    });
  }
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try { child = spawn(endpoint.command, endpoint.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); }
    catch (err) { reject(err); return; }
    let stderrBuf = "";
    let spawned = false;
    child.stderr?.on("data", (chunk: Buffer) => { if (stderrBuf.length < 16_384) stderrBuf += chunk.toString("utf8"); });
    const { transport, emitClose } = wireLineStream(
      child.stdout!,
      (s) => { if (child.stdin && !child.stdin.destroyed) child.stdin.write(s); },
      () => { try { child.stdin?.end(); child.kill(); } catch { /* exited */ } },
    );
    child.once("error", (err) => { if (!spawned) reject(err); else emitClose(err); });
    child.once("spawn", () => { spawned = true; resolve(transport); });
    child.once("close", (code) => emitClose(code && code !== 0 ? new Error(stderrBuf.trim() || `hc connect exited with code ${code}`) : undefined));
  });
}

export class JsonRpcLineSession {
  private readonly transport: HerdrTransport;
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private notificationHandler: ((msg: Record<string, unknown>) => void) | null = null;
  private closeHandler: ((error?: Error) => void) | null = null;

  constructor(transport: HerdrTransport) {
    this.transport = transport;
    this.transport.onLine((line) => this.handleLine(line));
    this.transport.onClose((err) => this.handleClose(err));
  }
  isClosed(): boolean { return this.closed; }
  onNotification(handler: (msg: Record<string, unknown>) => void): void { this.notificationHandler = handler; }
  onClose(handler: (error?: Error) => void): void { this.closeHandler = handler; }

  call<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<T> {
    if (this.closed) return Promise.reject(new HerdrRpcError(`${method}: connection closed`, { kind: "unavailable" }));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HerdrRpcError(`${method}: timed out after ${timeoutMs}ms`, { kind: "timeout" }));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.transport.writeLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(new HerdrRpcError("herdr connection closed", { kind: "unavailable" }));
    this.transport.close();
  }

  private handleLine(line: string): void {
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(line) as Record<string, unknown>; } catch { return; }
    if (typeof parsed.id === "number") {
      const entry = this.pending.get(parsed.id);
      if (!entry) return;
      this.pending.delete(parsed.id);
      clearTimeout(entry.timer);
      if (parsed.error && typeof parsed.error === "object") {
        const errObj = parsed.error as Record<string, unknown>;
        const dataObj = errObj.data && typeof errObj.data === "object" ? (errObj.data as Record<string, unknown>) : {};
        entry.reject(new HerdrRpcError(typeof errObj.message === "string" ? errObj.message : "herdr-core RPC failed", {
          code: typeof errObj.code === "number" ? errObj.code : -32000,
          kind: typeof dataObj.kind === "string" ? dataObj.kind : "rpc_error",
          hint: typeof dataObj.hint === "string" ? dataObj.hint : undefined,
        }));
      } else entry.resolve(parsed.result);
      return;
    }
    this.notificationHandler?.(parsed);
  }

  private handleClose(error?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(error ?? new HerdrRpcError("lost connection to herdr-core", { kind: "unavailable" }));
    this.closeHandler?.(error);
  }

  private rejectAll(error: Error): void {
    for (const [, entry] of this.pending) { clearTimeout(entry.timer); entry.reject(error); }
    this.pending.clear();
  }
}
