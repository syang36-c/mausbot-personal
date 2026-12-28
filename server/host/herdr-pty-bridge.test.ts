import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { WebSocket } from "ws";

import { attachHerdrPtyWebSocket, resolvePtyTerminalAddress } from "./herdr-pty-bridge.ts";
import type { HerdrPtyServerMessage } from "../../shared/herdr-workspace-types.ts";

class FakeWebSocket extends EventEmitter {
  readyState = 1;
  readonly writes: Array<(error?: Error) => void> = [];
  readonly sent: HerdrPtyServerMessage[] = [];
  closed = false;

  send(payload: string, done?: (error?: Error) => void): void {
    if (done) this.writes.push(done);
    this.sent.push(JSON.parse(payload) as HerdrPtyServerMessage);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit("close");
  }

  clientSendJson(msg: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify(msg), "utf8"), false);
  }
}

function encodeFrame(ch: number, kind: number, payload: Buffer): Buffer {
  const hdr = Buffer.alloc(9);
  hdr.writeUInt32LE(ch, 0);
  hdr.writeUInt8(kind, 4);
  hdr.writeUInt32LE(payload.length, 5);
  return Buffer.concat([hdr, payload]);
}

describe("herdr-pty-bridge", () => {
  it("normalizes herdr agent IDs and raw terminal IDs across win32-bridge and wsl-local", () => {
    expect(resolvePtyTerminalAddress("herdr:wsl:t36", "win32-bridge")).toBe("wsl/t36");
    expect(resolvePtyTerminalAddress("herdr:wsl:t36", "wsl-local")).toBe("t36");
    expect(resolvePtyTerminalAddress("herdr:win32:t1", "win32-bridge")).toBe("t1");
    expect(resolvePtyTerminalAddress("wsl/t3f", "wsl-local")).toBe("t3f");
    expect(resolvePtyTerminalAddress("herdr:win32:lab:t42", "win32-bridge")).toBe("lab/t42");
  });

  it("streams multi-byte UTF-8 output with CREDIT flow control and forwards input/resize/focus/close frames", async () => {
    const ws = new FakeWebSocket();
    const serverOut = new PassThrough();
    const clientToCore: Buffer[] = [];
    let framed = false;

    const handleCoreWrite = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      clientToCore.push(buf);
      if (!framed) {
        const hello = JSON.parse(buf.toString("utf8")) as { id: number; params: { framed: boolean } };
        expect(hello.params.framed).toBe(true);
        framed = true;
        serverOut.write(`${JSON.stringify({ jsonrpc: "2.0", id: hello.id, result: { framed: true } })}\n`);
        return;
      }
      let offset = 0;
      while (offset + 9 <= buf.length) {
        const ch = buf.readUInt32LE(offset);
        const kind = buf.readUInt8(offset + 4);
        const len = buf.readUInt32LE(offset + 5);
        if (offset + 9 + len > buf.length) break;
        const payload = buf.subarray(offset + 9, offset + 9 + len);
        offset += 9 + len;
        if (ch === 0 && kind === 0) {
          const req = JSON.parse(payload.toString("utf8")) as {
            id: number;
            method: string;
            params: { terminal: string; cols: number; rows: number; history: number };
          };
          if (req.method === "terminal.attach") {
            expect(req.params).toMatchObject({ terminal: "wsl/t36", cols: 110, rows: 32, history: 1500, display: { bg: "#ffffff", fg: "#18181b" } });
            const attachReply = Buffer.from(
              JSON.stringify({
                jsonrpc: "2.0",
                id: req.id,
                result: { channel: 5, terminal: { cols: 110, rows: 32 } },
              }),
              "utf8",
            );
            serverOut.write(encodeFrame(0, 0, attachReply));
          }
        }
      }
    };

    const bridge = await attachHerdrPtyWebSocket(ws as unknown as WebSocket, {
      terminalOrAgentId: "herdr:wsl:t36",
      cols: 110,
      rows: 32,
      display: { bg: "#ffffff", fg: "#18181b" },
      endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" },
      openRawStream: () => ({
        readable: serverOut,
        write: (chunk, cb) => {
          handleCoreWrite(chunk);
          cb?.();
        },
        close: () => {
          serverOut.end();
        },
      }),
    });

    expect(ws.sent).toEqual([]);

    // Split a 6-byte UTF-8 Chinese string ("中文") mid-character across two DATA frames on channel 5
    const beforeData = clientToCore.length;
    const utf8Bytes = Buffer.from("中文\r\n", "utf8");
    serverOut.write(encodeFrame(5, 0, utf8Bytes.subarray(0, 2)));
    expect(ws.sent).toEqual([]);
    serverOut.write(encodeFrame(5, 0, utf8Bytes.subarray(2)));
    expect(ws.sent[1]).toEqual({ type: "ready", terminal: "wsl/t36", cols: 110, rows: 32 });

    expect(clientToCore).toHaveLength(beforeData);
    ws.writes.shift()!();
    serverOut.write(encodeFrame(5, 0, Buffer.from("!")));
    ws.writes.shift()!(new Error("disconnected"));

    const dataText = ws.sent
      .filter((m): m is Extract<HerdrPtyServerMessage, { type: "data" }> => m.type === "data")
      .map((m) => m.data)
      .join("");
    expect(dataText).toBe("中文\r\n!");

    // Verify client input, resize, focus, and ping
    ws.clientSendJson({ type: "input", data: "ls -la\r" });
    ws.clientSendJson({ type: "resize", cols: 140, rows: 44 });
    ws.clientSendJson({ type: "focus", focused: false });
    ws.clientSendJson({ type: "ping" });
    expect(ws.sent.some((m) => m.type === "pong")).toBe(true);

    ws.close();
    bridge.close();

    // Parse all framed packets sent on channel 5 to verify CREDIT, DATA, RESIZE, FOCUS, and CLOSE
    const combined = Buffer.concat(clientToCore.slice(1));
    const ch5Frames: Array<{ kind: number; payload: Buffer }> = [];
    let pos = 0;
    while (pos + 9 <= combined.length) {
      const ch = combined.readUInt32LE(pos);
      const kind = combined.readUInt8(pos + 4);
      const len = combined.readUInt32LE(pos + 5);
      const payload = combined.subarray(pos + 9, pos + 9 + len);
      pos += 9 + len;
      if (ch === 5) ch5Frames.push({ kind, payload });
    }

    // Kind 1 = CREDIT (sum of credits must equal utf8Bytes.length = 8)
    const totalCredited = ch5Frames
      .filter((f) => f.kind === 1)
      .reduce((sum, f) => sum + f.payload.readUInt32LE(0), 0);
    expect(totalCredited).toBe(utf8Bytes.length);

    // Kind 0 = DATA ("ls -la\r")
    expect(ch5Frames.some((f) => f.kind === 0 && f.payload.toString("utf8") === "ls -la\r")).toBe(true);

    // Kind 3 = RESIZE (140, 44)
    expect(
      ch5Frames.some((f) => f.kind === 3 && f.payload.readUInt16LE(0) === 140 && f.payload.readUInt16LE(2) === 44),
    ).toBe(true);

    // Kind 4 = FOCUS ([0] on blur)
    expect(ch5Frames.some((f) => f.kind === 4 && f.payload[0] === 0)).toBe(true);

    // Kind 2 = CLOSE on ws disconnect
    expect(ch5Frames.some((f) => f.kind === 2)).toBe(true);
  });
});

it("attaches a background pane without a foreground pulse and distinguishes transport loss from exit", async () => {
  const ws = new FakeWebSocket();
  const readable = new PassThrough();
  const frames: Buffer[] = [];
  const typed: string[] = [];
  const attached = attachHerdrPtyWebSocket(ws as unknown as WebSocket, {
    terminalOrAgentId: "t1", onInput: (data) => typed.push(data),
    endpoint: { kind: "socket", path: "/fixture", hostKind: "wsl-local" },
    openRawStream: () => ({
      readable,
      write: (chunk, cb) => { if (Buffer.isBuffer(chunk)) frames.push(chunk); cb?.(); },
      close: () => readable.end(),
    }),
  });
  ws.clientSendJson({ type: "focus", focused: false });
  await Promise.resolve();
  readable.write('{"result":{"framed":true}}\n');
  readable.write(encodeFrame(0, 0, Buffer.from('{"id":2,"result":{"channel":7}}')));
  await attached;
  expect(frames.slice(1)).toEqual([
    encodeFrame(7, 3, Buffer.from([120, 0, 36, 0])),
    encodeFrame(7, 4, Buffer.from([0])),
  ]);
  ws.clientSendJson({ type: "input", data: "h" });
  expect([typed, frames.at(-1)]).toEqual([["h"], encodeFrame(7, 0, Buffer.from("h"))]);
  readable.emit("close");
  expect(ws.closed).toBe(true);
  expect(ws.sent.some(message => message.type === "exit")).toBe(false);
});

it("announces ready only after forwarding the initial terminal state", async () => {
  const ws = new FakeWebSocket();
  const readable = new PassThrough();
  const attached = attachHerdrPtyWebSocket(ws as unknown as WebSocket, {
    terminalOrAgentId: "t1",
    endpoint: { kind: "socket", path: "/fixture", hostKind: "wsl-local" },
    openRawStream: () => ({ readable, write: (_chunk, cb) => cb?.(), close: () => readable.end() }),
  });
  await Promise.resolve();
  readable.write('{"result":{"framed":true}}\n');
  readable.write(encodeFrame(0, 0, Buffer.from('{"id":2,"result":{"channel":7}}')));
  const bridge = await attached;
  expect(ws.sent).toEqual([]);
  readable.write(encodeFrame(7, 0, Buffer.from("\x1b[?2004h")));
  readable.write(encodeFrame(7, 0, Buffer.from("next")));
  expect(ws.sent).toEqual([
    { type: "data", data: "\x1b[?2004h" },
    { type: "ready", terminal: "t1", cols: 120, rows: 36 },
    { type: "data", data: "next" },
  ]);
  bridge.close();
});
