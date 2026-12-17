import { type IncomingMessage } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isProxied, resolveRequestAuth } from "./request-auth.ts";
import { createShareComputerRoutes, linkOrigin, shareAddresses, type ShareAddress, type ShareComputerDeps } from "./routes/share-computer.ts";
import { createOwnHome, ownServerOwner } from "./own-home.ts";
import { SessionRegistry } from "./sessions.ts";

let dir: string;
let clock: number;
let sessions: SessionRegistry;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "omb-share-"));
  clock = 1_700_000_000_000;
  sessions = new SessionRegistry({ file: join(dir, "sessions.json"), now: () => clock });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the same device paired again", () => {
  it("ends its previous session and marks the new one, so the list keeps one row", () => {
    const first = sessions.exchange({ code: sessions.openPairing().code, label: "MausBot on Mac", source: "a" });
    if (!first.ok) throw new Error("first pairing failed");
    clock += 60_000;
    const again = sessions.exchange({ code: sessions.openPairing().code, label: "MausBot on Mac", source: "a" });
    if (!again.ok) throw new Error("second pairing failed");
    sessions.pairedAgain(first.session.id, again.session.id);
    const listed = sessions.list();
    expect(listed.map((one) => one.id)).toEqual([again.session.id]);
    expect(listed[0]!.pairedAgainAt).toBe(clock);
    expect(sessions.authenticate(first.token)).toBeNull();
  });

  it("changes nothing when the cookie was already this session's", () => {
    const only = sessions.exchange({ code: sessions.openPairing().code, label: "MausBot on Mac", source: "a" });
    if (!only.ok) throw new Error("pairing failed");
    sessions.pairedAgain(only.session.id, only.session.id);
    expect(sessions.list()).toHaveLength(1);
    expect(sessions.list()[0]!.pairedAgainAt).toBeUndefined();
  });
});

const LISTED: ShareAddress[] = [
  { kind: "tailnet", origin: "http://ada-macbook.tail4c2e.ts.net:8799" },
];

describe("the address a link names", () => {
  it("allows only the current Tailscale origin over HTTP", () => {
    expect(linkOrigin("http://ada-macbook.tail4c2e.ts.net:8799/", LISTED)).toBe(LISTED[0].origin);
    expect(linkOrigin("http://ada-macbook.tail4c2e.ts.net:9000/", LISTED)).toBeNull();
    expect(linkOrigin(LISTED[0].origin, [])).toBeNull();
  });

  it("accepts typed HTTPS origins without credentials or paths", () => {
    expect(linkOrigin("https://maus.example.com", LISTED)).toBe("https://maus.example.com");
    for (const refused of ["http://127.0.0.1:8799", "http://localhost:8799", "http://[::1]:8799", "http://maus.example.com", "https://a@maus.example.com",
      "https://maus.example.com/pair", "https://maus.example.com/?x=1", "ftp://maus.example.com", "not an address", 42, null]) {
      expect(linkOrigin(refused, LISTED)).toBeNull();
    }
  });
});

const deps = (over: Partial<ShareComputerDeps> = {}): ShareComputerDeps => ({
  port: 8799, sessions, publicUrl: () => "https://maus.example.com",
  tailnetOrigin: () => LISTED[0].origin, remoteRefusal: () => null, ...over,
});

describe("where this computer can be reached", () => {
  it("offers Tailscale and configured HTTPS without opening a home listener", () => {
    expect(shareAddresses(deps()).addresses).toEqual([...LISTED, { kind: "https", origin: "https://maus.example.com" }]);
    expect(shareAddresses(deps({ publicUrl: () => "http://10.0.0.8", tailnetOrigin: () => null })).addresses).toEqual([]);
  });

  it("refuses a link from a loopback caller without the desktop's own token, so a bot's shell can't make one", () => {
    const shell = { method: "POST", url: "/api/share/link", headers: { host: "127.0.0.1:8799" }, socket: { remoteAddress: "127.0.0.1", remoteFamily: "IPv4" } } as unknown as IncomingMessage;
    const gate = resolveRequestAuth(shell, { sessions, cookieName: "omb_session", streamPath: "/api/events", url: new URL("http://127.0.0.1:8799/api/share/link"), loopbackMutationToken: "t".repeat(43) });
    expect(gate.auth).toBeNull();
    expect(gate.status).toBe(403);
  });
});

describe("home network access", () => {
  it("gives a request from another device on the home network no owner trust, whatever Host it sends", () => {
    for (const host of ["192.168.1.23:8799", "127.0.0.1:8799", "localhost:8799"]) {
      const req = { method: "GET", url: "/api/config", headers: { host }, socket: { remoteAddress: "192.168.1.30", remoteFamily: "IPv4" } } as unknown as IncomingMessage;
      expect(isProxied(req)).toBe(true);
      const gate = resolveRequestAuth(req, { sessions, cookieName: "omb_session", streamPath: "/api/events", url: new URL("http://x/api/config") });
      expect(gate.auth?.kind).not.toBe("loopback");
    }
  });
});

describe("who a link is for", () => {
  const make = async (body: Record<string, unknown>) => {
    let answer: { status: number; body: any } | null = null;
    const route = createShareComputerRoutes(deps());
    await route({
      req: { headers: {} } as never, res: {} as never, url: new URL("http://127.0.0.1/api/share/link"), path: "/api/share/link", method: "POST",
      auth: { kind: "loopback", scopes: ["admin", "client"] }, readBody: (async () => body) as never,
      json: ((_res: unknown, status: number, sent: unknown) => { answer = { status, body: sent }; }) as never,
    });
    return answer!;
  };
  const signIn = (link: string) => {
    const paired = sessions.exchange({ code: link.split("code=")[1]!, label: "Someone’s laptop", source: "192.168.1.30" });
    if (!paired.ok) throw new Error("pairing failed");
    return paired.session;
  };
  const facts = () => ({ managed: false, shared: false, guests: sessions.hasGuests(), admins: [] });
  const asSession = (session: { id: string; scopes: string[] }) => ({ kind: "session" as const, via: "cookie" as const, scopes: session.scopes as never, session: { id: session.id } as never });
  const owns = (session: { id: string; scopes: string[] }) => ownServerOwner(facts(), asSession(session));

  it("never mints a share code for listed or typed home HTTP addresses", async () => {
    for (const address of ["http://192.168.1.23:8799", "http://10.0.0.8:9000", "http://studio.local", "http://other.ts.net"]) {
      expect((await make({ address, audience: "own" })).status).toBe(400);
    }
    expect(sessions.openPairings()).toEqual([]);
  });

  it("gives someone else chat and approvals only, whatever access is asked, and never ownership", async () => {
    const made = await make({ address: "https://maus.example.com", audience: "guest", scope: "full" });
    expect(made.status).toBe(200);
    const friend = signIn(made.body.link);
    expect(friend).toMatchObject({ scopes: ["client"], audience: "guest" });
    expect(owns(friend)).toBe(false);
  });

  it("keeps the owner the owner with a friend paired, but takes no moves or lending while a friend can sign in", async () => {
    const mine = signIn((await make({ address: "https://maus.example.com", audience: "own" })).body.link);
    expect(mine.scopes).toEqual(["admin", "client"]);
    const home = createOwnHome({ dataDir: dir, facts });
    expect(owns(mine)).toBe(true);
    expect(home.takesMove()).toBe(true);
    const friend = signIn((await make({ address: "https://maus.example.com", audience: "guest" })).body.link);
    expect(sessions.hasGuests()).toBe(true);
    expect(home.owner(asSession(mine)), "the owner's own computer still links bots, moves them and reads its places").toBe(true);
    expect(home.ownServer(), "who owns it doesn't change").not.toBeNull();
    expect(home.owner(asSession(friend))).toBe(false);
    expect(home.takesMove(), "no computer adopts it as a single-owner home, and none is lent to it, while a friend's turns run here").toBe(false);
    sessions.revoke(friend.id);
    expect(home.takesMove()).toBe(true);
  });

  it("treats a link that doesn't say who it is for as someone else's", async () => {
    expect(signIn((await make({ address: "https://maus.example.com" })).body.link)).toMatchObject({ scopes: ["client"], audience: "guest" });
  });
});
