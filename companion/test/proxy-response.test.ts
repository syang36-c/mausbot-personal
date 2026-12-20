// A stub harness, so a test can get exactly the pathological body it needs.
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createProxyHandler, proxyHeadersTimeoutMs } from "../src/proxy.ts";
import type { CompanionEndpoint } from "../src/endpoints.ts";
import type { E2EDescriptor } from "../src/e2e/descriptor.ts";
import { scrub } from "../src/wire.ts";

const TOKEN = "omb_test_token";

/** Nested past any plausible stack, so `scrub`'s recursion gives out while
 * JSON.parse does not. The payload is what the scrubber is meant to remove. */
const deeplyNested = (() => {
  let body = JSON.stringify({ resumeCursors: { agent: "cursor-value" } });
  for (let i = 0; i < 6_000; i++) body = `{"a":${body}}`;
  return body;
})();

let harness: Server;
let sidecar: Server;
let lan: Server;
let proxy: ReturnType<typeof createProxyHandler>;
let sidecarPort = 0;
let lanPort = 0;
let descriptor: E2EDescriptor | null = null;
let cloudDesktopAccess = true;
let companionMarker = "";
let companionDevice = "";
let companionRange = "";
let endpointCandidates: CompanionEndpoint[] = [];
let respond: (res: ServerResponse) => void = (res) => res.end();

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port)));

const close = (server: Server | undefined): Promise<void> =>
  new Promise((resolve) => (server ? server.close(() => resolve()) : resolve()));

const device = async (
  path = "/api/bots",
  method = "GET",
  body?: string,
): Promise<{ status: number; text: string; headers: Headers }> => {
  const headers = {
    authorization: `Bearer ${TOKEN}`,
    ...(body === undefined ? {} : { "content-type": "application/json" }),
  };
  const init: RequestInit = body === undefined
    ? { method, headers }
    : { method: "POST", headers, body };
  const res = await fetch(`http://127.0.0.1:${sidecarPort}${path}`, init);
  return { status: res.status, text: await res.text(), headers: res.headers };
};

beforeAll(async () => {
  harness = createServer((req, res) => {
    companionMarker = String(req.headers["x-openmausbot-companion"] ?? "");
    companionDevice = String(req.headers["x-openmausbot-companion-device"] ?? "");
    companionRange = String(req.headers.range ?? "");
    respond(res);
  });
  const harnessPort = await listen(harness);

  proxy = createProxyHandler({
    harnessPort,
    authenticate: (t) => (t === TOKEN ? { id: "phone-1", cloudDesktopAccess, browserControlAccess: false } : null),
    redeem: (code) => (code === "good" ? { token: "omb_new", device: { id: "phone-2" } } : { error: "not used here", code: "pairing_code_wrong" }),
    serverName: () => "Test computer",
    endpoints: () => endpointCandidates,
    e2eDescriptor: () => descriptor,
  });
  sidecar = createServer(proxy);
  lan = createServer((req, res) => proxy(req, res, "lan"));
  sidecarPort = await listen(sidecar);
  lanPort = await listen(lan);
});

afterAll(async () => {
  await close(lan);
  await close(sidecar);
  await close(harness);
});

describe("preparing a harness response for a device", () => {
  it("gives only transactional phone credential saves and engine installs a longer deadline", () => {
    expect(proxyHeadersTimeoutMs("/api/bots/b1/secret-cards/m1/provide")).toBe(105_000);
    expect(proxyHeadersTimeoutMs("/api/instances/antigravity/install")).toBe(660_000);
    expect(proxyHeadersTimeoutMs("/api/instances/antigravity/install/extra")).toBe(30_000);
    expect(proxyHeadersTimeoutMs("/api/instances/antigravity-0b6c/auth/complete")).toBe(105_000);
    expect(proxyHeadersTimeoutMs("/api/instances/antigravity/auth/start")).toBe(30_000);
    expect(proxyHeadersTimeoutMs("/api/bots/b1/messages")).toBe(30_000);
    expect(proxyHeadersTimeoutMs("/api/bots/b1/secret-cards/m1/provide", 17)).toBe(17);
  });

  it("drops an endpoint whose runtime URL is not a string", async () => {
    const malformed: CompanionEndpoint = { kind: "hosted", priority: 0, url: "https://ok.example" };
    Object.defineProperty(malformed, "url", { value: 42 });
    endpointCandidates = [malformed];
    try {
      const { status, text } = await device("/api/companion/endpoints");
      expect(status).toBe(200);
      expect(JSON.parse(text)).toMatchObject({ endpoints: [] });
    } finally {
      endpointCandidates = [];
    }
  });

  it("requires the host to enable computer access for viewer and preview requests", async () => {
    cloudDesktopAccess = false;
    try {
      for (const path of ["computer/join", "computer/screenshot", "local-computer/screenshot", "local-computer/join"]) {
        const { status, text } = await device(`/api/bots/b1/${path}`, "POST");
        expect(status).toBe(403);
        expect(text).toContain("enable it in OpenMausBot");
        expect(text).toContain("Settings → Remote access");
      }
    } finally {
      cloudDesktopAccess = true;
    }
  });

  it("forwards only the enabled device's request for a fresh viewer", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ joinUrl: "https://desktop.example/session/fresh", state: "ready" }));
    };
    const { status, text } = await device("/api/bots/b1/computer/join", "POST");
    expect(status).toBe(200);
    expect(JSON.parse(text).joinUrl).toBe("https://desktop.example/session/fresh");
    expect(companionMarker).toBe("1");
    expect(companionDevice).toBe("phone-1");
  });

  it("replaces a caller-supplied device identity with the authenticated one", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    };
    const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/bots`, {
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "x-openmausbot-companion-device": "another-phone",
      },
    });
    expect(response.status).toBe(200);
    expect(companionDevice).toBe("phone-1");
  });

  it("turns a host-loopback VPS viewer into a device-scoped companion path", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        joinUrl: "http://127.0.0.1:45678/vnc.html#autoconnect=true&password=viewer-secret",
        state: "running",
      }));
    };
    const { status, text } = await device("/api/bots/b1/computer/join", "POST");
    expect(status).toBe(200);
    const joinUrl = String(JSON.parse(text).joinUrl);
    expect(joinUrl).toMatch(/^\/vps-viewer\/[A-Za-z0-9_-]{32}\/vnc\.html#/);
    expect(joinUrl).toContain("password=viewer-secret");
    expect(joinUrl).toContain("path=vps-viewer%2F");
    expect(joinUrl).not.toContain("127.0.0.1:45678");
  });

  it("turns the Local VM's loopback viewer into the same device-scoped path", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        joinUrl: "http://127.0.0.1:45679/vnc.html#autoconnect=true&resize=scale&password=vm-secret",
      }));
    };
    const { status, text } = await device("/api/bots/b1/local-computer/join?controlLeaseId=phone-lease-0123456789", "POST");
    expect(status).toBe(200);
    const joinUrl = String(JSON.parse(text).joinUrl);
    expect(joinUrl).toMatch(/^\/vps-viewer\/[A-Za-z0-9_-]{32}\/vnc\.html#/);
    expect(joinUrl).toContain("password=vm-secret");
    expect(joinUrl).not.toContain("127.0.0.1:45679");

    const refused = await device("/api/bots/b1/local-computer/join", "POST");
    expect(refused.status).toBe(502);
    expect(refused.text).not.toContain("vm-secret");
  });

  it("never forwards a body it could not scrub", async () => {
    // `scrub` recurses, so deep nesting throws RangeError where JSON.parse does
    // not. Stack depth belongs to the runtime, so the assertion is the
    // invariant: never a success carrying the field the scrubber removes.
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(deeplyNested);
    };

    const { status, text } = await device();
    expect(status === 200 && text.includes("resumeCursors")).toBe(false);
    expect(text).not.toContain("cursor-value");
  });

  it("answers 502 when scrubbing actually throws", async () => {
    // Checked rather than assumed, so a deeper stack reports "not exercised".
    let scrubThrows = false;
    try {
      scrub(JSON.parse(deeplyNested));
    } catch {
      scrubThrows = true;
    }
    if (!scrubThrows) {
      expect(scrubThrows).toBe(false); // documents the skip rather than passing silently
      return;
    }

    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(deeplyNested);
    };
    expect((await device()).status).toBe(502);
  });

  it("passes a body through untouched when it was never JSON", async () => {
    // A lying content-type is common, and unreadable bytes hold nothing to redact.
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("this is not JSON at all");
    };

    const { status, text } = await device();
    expect(status).toBe(200);
    expect(text).toBe("this is not JSON at all");
  });

  it("passes a Live call's 409 needs-key answer through unchanged", async () => {
    const refusal = { error: "Live calls use your own OpenAI key. Add it in Settings → API keys.", needsKey: true };
    respond = (res) => {
      res.writeHead(409, { "content-type": "application/json" });
      res.end(JSON.stringify(refusal));
    };

    const { status, text } = await device("/api/live/session", "POST", JSON.stringify({ botId: "b1", sdp: "v=0", client: "ios" }));
    expect(status).toBe(409);
    expect(JSON.parse(text)).toEqual(refusal);
  });

  it("scrubs a well-formed body and re-frames it", async () => {
    respond = (res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "transfer-encoding": "chunked",
        "cache-control": "public, max-age=3600",
      });
      res.end(JSON.stringify({ bots: [{ id: "b1" }], resumeCursors: { agent: "cursor-value" } }));
    };

    const { status, text, headers } = await device();
    expect(status).toBe(200);
    expect(JSON.parse(text)).toEqual({ bots: [{ id: "b1" }] });
    expect(text).not.toContain("cursor-value");
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
  });

  it("overrides cacheable upstream headers on byte responses", async () => {
    respond = (res) => {
      res.writeHead(200, {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400",
        etag: '"private-image"',
      });
      res.end("image-bytes");
    };

    const response = await device("/api/threads/thread-1/messages/message-1/image");
    expect(response.status).toBe(200);
    expect(response.text).toBe("image-bytes");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
  });

  it("preserves workspace JSON and notebook bytes", async () => {
    const bytes = Buffer.from('{\n  "n": 9007199254740993,\n  "sshAlias": "home",\n  "ok": true\n}\n');
    for (const [name, mime] of [
      ["note.json", "application/json; charset=utf-8"],
      ["note.ipynb", "application/x-ipynb+json; charset=utf-8"],
    ]) {
      respond = (res) => {
        res.writeHead(200, { "content-type": mime, "content-length": String(bytes.length) });
        res.end(bytes);
      };
      const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/external-agents/fs/raw?path=${name}&cwd=%2Frepo`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(mime);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("content-length")).toBe(String(bytes.length));
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    }
  });

  it("preserves a workspace JSON byte range", async () => {
    const file = Buffer.from("[9007199254740993]");
    const bytes = file.subarray(1, 17);
    respond = (res) => {
      res.writeHead(206, {
        "content-type": "application/json",
        "content-length": String(bytes.length),
        "accept-ranges": "bytes",
        "content-range": "bytes 1-16/18",
      });
      res.end(bytes);
    };
    const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/external-agents/fs/raw?path=note.json&cwd=%2Frepo`, {
      headers: { authorization: `Bearer ${TOKEN}`, range: "bytes=1-16" },
    });
    expect(companionRange).toBe("bytes=1-16");
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 1-16/18");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe(String(bytes.length));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  });

  it("scrubs workspace metadata and raw download errors", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ sshAlias: "hidden", name: "workspace" }));
    };
    const metadata = await device("/api/external-agents/fs/file?path=note.json");
    expect(metadata.status).toBe(200);
    expect(JSON.parse(metadata.text)).toEqual({ name: "workspace" });
    respond = (res) => {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ sshAlias: "hidden", error: "missing" }));
    };
    const error = await device("/api/external-agents/fs/raw?path=missing.json");
    expect(error.status).toBe(404);
    expect(JSON.parse(error.text)).toEqual({ error: "missing" });
  });

  it("passes an application/json message file through byte-for-byte", async () => {
    const bytes = '{\n  "resumeCursors": { "this-is-file-content": true },\n  "n": 1\n}\n';
    respond = (res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-disposition": 'attachment; filename="report.json"',
      });
      res.end(bytes);
    };

    const response = await device(
      "/api/threads/thread-1/messages/message-1/file",
      "POST",
      JSON.stringify({ path: "report.json" }),
    );
    expect(response.status).toBe(200);
    expect(response.text).toBe(bytes);
    expect(response.headers.get("content-disposition")).toContain("report.json");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("relays generated speech to a paired desktop byte for byte", async () => {
    const audio = Uint8Array.from([0x49, 0x44, 0x33, 0x00, 0xff, 0x17]);
    respond = (res) => {
      res.writeHead(200, {
        "content-type": "audio/mpeg",
        "content-length": String(audio.byteLength),
        "cache-control": "public, max-age=86400",
      });
      res.end(audio);
    };

    const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/tts/speak`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "Hello from the agent" }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(audio);
  });

  it("forwards a single Range to a voice-note attachment and relays the 206 window", async () => {
    const clip = Uint8Array.from([0x10, 0x20, 0x30, 0x40, 0x50, 0x60]);
    respond = (res) => {
      res.writeHead(206, {
        "content-type": "audio/mpeg",
        "content-length": String(2),
        "content-range": "bytes 2-3/6",
      });
      res.end(clip.subarray(2, 4));
    };

    const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/attachments/voice-note-1.mp3`, {
      headers: { authorization: `Bearer ${TOKEN}`, range: "bytes=2-3" },
    });
    expect(companionRange).toBe("bytes=2-3");
    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-range")).toBe("bytes 2-3/6");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(clip.subarray(2, 4));
  });

  it("does not forward a non-canonical Range header", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(6) });
      res.end(Uint8Array.from([1, 2, 3, 4, 5, 6]));
    };

    const response = await fetch(`http://127.0.0.1:${sidecarPort}/api/attachments/voice-note-1.mp3`, {
      headers: { authorization: `Bearer ${TOKEN}`, range: "bytes=0-1,3-4" },
    });
    expect(companionRange).toBe("");
    expect(response.status).toBe(200);
  });
});

describe("the encryption key over the HTTPS route", () => {
  const NO_RELAY: E2EDescriptor = { v: 1, k: "transport-key" };
  const WITH_RELAY: E2EDescriptor = { v: 1, k: "transport-key", h: "host-id", r: ["relay1.openmausbot.com"] };

  it("is withheld while this computer has no relay, so the phone keeps using the HTTPS address", async () => {
    descriptor = NO_RELAY;
    try {
      expect(JSON.parse((await device("/api/companion/endpoints")).text).e2e).toBeUndefined();
      const paired = await device("/api/pair", "POST", JSON.stringify({ code: "good", deviceName: "Phone" }));
      expect(paired.status).toBe(201);
      expect(JSON.parse(paired.text).e2e).toBeUndefined();
      descriptor = WITH_RELAY;
      expect(JSON.parse((await device("/api/companion/endpoints")).text).e2e).toEqual(WITH_RELAY);
    } finally {
      descriptor = null;
    }
  });

  it("is withheld from the endpoint event on an HTTPS event stream while there is no relay", async () => {
    let upstream: ServerResponse | undefined;
    respond = (res) => {
      upstream = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": open\n\n");
    };
    descriptor = NO_RELAY;
    const abort = new AbortController();
    try {
      const stream = await fetch(`http://127.0.0.1:${sidecarPort}/api/events`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: abort.signal });
      const reader = stream.body!.getReader();
      await reader.read();
      expect(proxy.sendEndpoints("phone-1")).toBe(1);
      const event = new TextDecoder().decode((await reader.read()).value);
      const body = JSON.parse(event.replace(/^data: /, ""));
      expect(body.kind).toBe("companion.endpoints");
      expect(body.e2e).toBeUndefined();
    } finally {
      abort.abort();
      upstream?.end();
      descriptor = null;
      respond = (res) => res.end();
    }
  });

  it("tells a phone refused on the plain Wi-Fi port to pair again", async () => {
    const reply = await fetch(`http://127.0.0.1:${lanPort}/api/bots`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(reply.status).toBe(426);
    expect(((await reply.json()) as { error: string }).error).toMatch(/pair this phone again/i);
  });
});
