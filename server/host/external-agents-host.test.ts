import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { createExternalAgentsHost, type ExternalAgentsHost } from "./external-agents-host.ts";
import type { HerdrClient } from "./herdr-client.ts";

const TRUST = [" Trust this folder?", "", " /repo", "", " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel"].join("\n");
const QUESTION = ["  Which fruit?", "  ❯ 1. Apple", "       Red", "    2. Banana", "       Yellow", "    3. Type something else", "  ↑/↓ to navigate · enter to select · esc to cancel"].join("\n");

const hosts: ExternalAgentsHost[] = [];
afterEach(async () => { await Promise.all(hosts.splice(0).map((host) => host.close())); });

function terminalShowing(screenText: string | undefined, attention: ExternalAgentRecord["attention"] = "blocked") {
  const agent: ExternalAgentRecord = {
    id: "herdr:win32:t1", source: "herdr", machine: "win32", program: "shell", title: "T", attention,
    terminalId: "t1", updatedAt: "2026-12-26T00:00:00.000Z", canSend: true, canKeys: true, canInterrupt: true,
  };
  const inputs: unknown[] = [];
  const herdr = {
    start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
    getAgent: () => agent, getAgents: () => [agent], listAgents: async () => [agent],
    getDetail: async () => ({ agent, ...(screenText === undefined ? {} : { screenText }) }),
    send: vi.fn(async (_id: string, options: { text: string }) => { inputs.push(options.text); return { ok: true }; }),
    sendKeys: vi.fn(async (_id: string, keys: string[]) => { inputs.push(keys); return { ok: true }; }),
  } as unknown as HerdrClient;
  const host = createExternalAgentsHost({ herdr, pollMs: 0 });
  hosts.push(host);
  return { inputs, host, answer: (text: string) => host.send(agent.id, { text, force: true }) };
}

describe("answering a blocked terminal", () => {
  it("presses the keys of the option the text words", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await answer("Yes, I trust this folder");
    expect(inputs).toEqual([["Down", "Enter"]]);
  });

  it("presses the keys of the option the text numbers", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await answer("2");
    expect(inputs).toEqual([["Down", "Enter"]]);
  });

  it("refuses text that names no option, and types nothing", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await expect(answer("信任")).rejects.toMatchObject({
      status: 409, message: "这里要选一项：1. No, exit / 2. Yes, I trust this folder。想说别的，先按 Esc 退出这个提示。",
    });
    expect(inputs).toEqual([]);
  });

  it("types free text on the row that takes it", async () => {
    const { inputs, answer } = terminalShowing(QUESTION);
    await answer("Mango");
    expect(inputs).toEqual([["Down", "Down"], "Mango"]);
  });

  it("types the text when the screen shows no options", async () => {
    const { inputs, answer } = terminalShowing("Enter a commit message:");
    await answer("fix: typo");
    expect(inputs).toEqual(["fix: typo"]);
  });

  it("types an answer a line prompt reads for itself", async () => {
    const { inputs, answer } = terminalShowing("Continue? [yes/no]");
    await answer("yes");
    await answer("No (n)");
    expect(inputs).toEqual(["yes", "n"]);
  });

  it("types nothing when the screen cannot be read", async () => {
    const { inputs, answer } = terminalShowing(undefined);
    await expect(answer("1")).rejects.toMatchObject({ status: 409 });
    expect(inputs).toEqual([]);
  });

  it("types a message into a working terminal whatever its screen lists", async () => {
    const { inputs, answer } = terminalShowing(TRUST, "working");
    await answer("stop that");
    expect(inputs).toEqual(["stop that"]);
  });

  it("gives a blocked terminal's options with its screen, and none otherwise", async () => {
    expect((await terminalShowing(TRUST).host.readDetail("herdr:win32:t1"))?.choices).toEqual(["No, exit", "Yes, I trust this folder"]);
    expect(await terminalShowing(TRUST, "idle").host.readDetail("herdr:win32:t1")).not.toHaveProperty("choices");
  });
});
