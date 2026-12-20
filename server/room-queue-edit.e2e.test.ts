// A line waiting in a busy room is edited where it stands: its place in the line and its goal mode stay, and a window
// that opens afterwards lists the edited line, on an isolated fixture.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { request } from "../scripts/mcp-server.ts";

it("edits a queued goal in place and lists the waiting lines to a window that opens later", async () => {
  const session = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, { scripted: true });
  const env = { OPENMAUSBOT_URL: session.info.url };
  const cli = (...args: string[]) => runControlOmb(args, { env }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") => request(path, body === undefined ? {} : { method, headers: { Origin: session.info.url }, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  try {
    const lead = (await cli("new-bot", "--name", "Lead", "--section", "A")).bot;
    const room = (await api("/api/groups", {
      name: "Studio", memberIds: [lead.id],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId: lead.id } },
    })).group;
    const gate = join(session.info.dataDir, "lead.gate");
    const ready = join(session.info.dataDir, "lead.ready");
    writeFileSync(join(session.info.dataDir, "room-plan.json"), JSON.stringify({ [lead.id]: { reply: "Done", gateFile: gate, readyFile: ready } }));
    await cli("send-channel", "--channel", room.id, "--text", "Start the long job");
    await expect.poll(() => existsSync(ready), { timeout: 30_000 }).toBe(true);

    const goal = await api(`/api/groups/${room.id}/messages`, { text: "Ship the repot", mode: "goal" });
    const chat = await api(`/api/groups/${room.id}/messages`, { text: "And then say hello" });
    expect(goal).toMatchObject({ queued: true });
    expect(chat).toMatchObject({ queued: true });

    expect(await api(`/api/groups/${room.id}/queue/${goal.queueId}`, { text: "Ship the report" }, "PATCH")).toEqual({ ok: true });
    expect(await api(`/api/groups/${room.id}/queue/${goal.queueId}`, { text: "  " }, "PATCH").catch((error) => String(error))).toContain("400");

    const listed = (await api("/api/bots?messages=1", undefined, "GET")).botQueuedMessages[room.threadId];
    expect(listed.map((line: any) => [line.queueId, line.text])).toEqual([[goal.queueId, "Ship the report"], [chat.queueId, "And then say hello"]]);

    writeFileSync(gate, "release");
    expect((await cli("wait", "--channel", room.id, "--timeout", "60")).status).toBe("settled");
    const sent = (await api(`/api/threads/${room.threadId}/messages`, undefined, "GET")).messages.filter((m: any) => m.role === "user");
    expect(sent.map((m: any) => m.text)).toContain("Ship the report");
    expect(sent.find((m: any) => m.text === "Ship the report")?.channelMode).toBe("goal");
    expect(JSON.stringify(sent)).not.toContain("Ship the repot");
    expect(await api(`/api/groups/${room.id}/queue/${goal.queueId}`, { text: "Too late" }, "PATCH").catch((error) => String(error))).toContain("404");
  } finally {
    await session.close();
  }
}, 120_000);
