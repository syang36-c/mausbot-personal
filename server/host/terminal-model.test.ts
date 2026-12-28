import { describe, expect, it, vi } from "vitest";
import type { ExternalAgentAttention } from "../../shared/external-agents.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { CLAUDE_MODELS } from "./terminal-models.fixture.ts";
import { modelInUse, switchModel } from "./terminal-model.ts";

const MORE = "More models";
const listed = (older: boolean) => CLAUDE_MODELS.filter(({ overflow }) => Boolean(overflow) === older).map(({ displayName, description }): [string, string] => [displayName, description]);
const SHORT: [string, string][] = [["Default (recommended)", "Use the default model (currently Opus 5.6)"], ["Opus", "Opus 5.6 · For complex work"], ["Fable", "Fable 5.2 · Toughest"]];
const EFFORTS = ["Low", "Medium", "High", "xHigh", "Max"];

/** Claude Code 2.1's box and `/model` picker, as its screen words them for a signed-in account; `short` as for an API key. */
function claude({ draft = "", attention = "idle" as ExternalAgentAttention, opens = true, short = false, talked = false, vanishes = false } = {}) {
  let asking = false;
  let more = false;
  const rows = () => short ? SHORT : [...listed(false), [MORE, ""] as [string, string], ...(more ? listed(true) : [])];
  const name = ([shown, about]: [string, string]) => shown.startsWith("Default") || short ? /[A-Z]\w+ \d\.\d/.exec(about)![0] : shown;
  let box = draft, open = false, row = 1, effort = 1, said = "❯ /model\n  ⎿  Kept model as Opus 5.6";
  const before = said;
  const pressed: string[] = [];
  const press = (key: string) => {
    pressed.push(key);
    if (!open) {
      if (key === "Backspace") box = box.slice(0, -1);
      else if (key === "Enter") { open = opens && box === "/model"; box = ""; }
      else box += key;
    } else if (key === "Down" && vanishes) open = false;
    else if (key === "Down") row = (row + 1) % rows().length;
    else if (key === "Up") row = (row + rows().length - 1) % rows().length;
    else if (rows()[row]![0] === MORE && key !== "Escape") more = key === "Enter" ? !more : more;
    else if (key === "Right") effort = (effort + 1) % EFFORTS.length;
    else if (key === "Escape" && asking) asking = false;
    else if (key === "Escape") open = false;
    else if (key === "s" && talked && !asking) asking = true;
    else if (key === "s" || key === "Enter") {
      const once = key === "s" || asking;
      open = asking = false;
      said = `❯ /model\n  ⎿  Set model to ${name(rows()[row]!)} ${once ? "for this session only" : "and saved as your default for new sessions"} with ${EFFORTS[effort]!.toLowerCase()} effort`;
    }
  };
  const screen = () => {
    if (asking) return ["  Switch model?", "", "  Your next response will be slower and use more tokens", "", `  This conversation is cached for the current model. Switching to ${name(rows()[row]!)} means the full history gets re-read.`, "", `  ❯ 1. Yes, switch to ${name(rows()[row]!)}`, "    2. No, go back", "", "  enter to confirm · esc to cancel"].join("\n");
    if (!open) return [said, "────", `❯ ${box}`, "────"].join("\n");
    let number = 0;
    const onMore = rows()[row]![0] === MORE;
    return ["  Select model", "  Your pick is the default for new sessions. For other models, use --model.", "",
      ...rows().map(([shown, about], index) => `  ${index === row ? "❯" : " "} ${shown === MORE ? (more ? "▾ " : "▸ ") : `${++number}.`.padEnd(3)} ${`${shown}${index === 1 ? " ✔" : ""}`.padEnd(22)} ${about}`), "",
      ...(onMore ? [`  ↑/↓ to navigate · enter to ${more ? "collapse" : "expand"} · esc to cancel`]
        : [`  ● ${EFFORTS[effort]} effort (default) ←/→ to adjust`, "", "  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel"])].join("\n");
  };
  const agent = { id: "t1", program: "claude", attention, turn: 3 };
  const herdr = {
    getAgent: () => agent, getDetail: vi.fn(async () => ({ agent, screenText: screen() })), send: vi.fn(),
    sendKeys: vi.fn(async (_id: string, keys: string[]) => { keys.forEach(press); return { ok: true }; }), labelAgent: vi.fn(async () => null),
  };
  return { herdr: herdr as unknown as HerdrClient, spies: herdr, agent, pressed, said: () => said === before ? "" : said, box: () => box };
}

/** The label a pick leaves, at any time. */
const picked = (words: string) => ({ labels: { "herdr.model": expect.stringMatching(new RegExp(`^${words} \\d{13}$`)) } });

describe("a terminal's model", () => {
  it("changes in Claude Code for its session alone, never as the default of new ones", async () => {
    const { herdr, spies, said } = claude();
    await switchModel(herdr, "t1", { model: "claude-fable-5-2", effort: "xhigh" }, {});
    expect(said()).toContain("Set model to Fable 5.2 for this session only with xhigh effort");
    expect(spies.send).not.toHaveBeenCalled();
    expect(spies.labelAgent).toHaveBeenCalledWith("t1", picked("claude-fable-5-2 xhigh 3"));
  });

  it.each([["claude-opus-4-8", "Opus 4.8"], ["claude-haiku-4-5-20251001", "Haiku 4.5"], ["claude-sonnet-5", "Sonnet 5"], ["claude-opus-5-6", "Opus 5.6"]])("finds %s in Claude Code's picker, folded away or not", async (model, name) => {
    const { herdr, said } = claude();
    await switchModel(herdr, "t1", { model }, {});
    expect(said()).toContain(`Set model to ${name} for this session only`);
  });

  it("finds a model in the picker of an account that words it another way", async () => {
    const { herdr, said } = claude({ short: true });
    await switchModel(herdr, "t1", { model: "claude-fable-5-2" }, {});
    expect(said()).toContain("Set model to Fable 5.2 for this session only");
  });

  it("notes the model it is on when only the thinking level changes, and no level nobody picked", async () => {
    const { herdr, spies } = claude();
    await switchModel(herdr, "t1", { effort: "high" }, { model: "claude-fable-5-2" });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", picked("claude-fable-5-2 high 3"));
    await switchModel(herdr, "t1", { effort: "low" }, { unknown: true });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", picked("- low 3"));
    await switchModel(herdr, "t1", { model: "claude-sonnet-5-6" }, { model: "claude-fable-5-2", effort: "high" });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", picked("claude-sonnet-5-6 - 3"));
  });

  it("leaves Claude Code as it was when it does not offer the model", async () => {
    const { herdr, spies, pressed, said } = claude();
    await expect(switchModel(herdr, "t1", { model: "claude-opus-4-1" }, {})).rejects.toMatchObject({ status: 409 });
    expect(pressed.at(-1)).toBe("Escape");
    expect(said()).toBe("");
    expect(spies.labelAgent).not.toHaveBeenCalled();
  });

  it("neither sends nor changes words the person left in Claude Code's box", async () => {
    const { herdr, spies, pressed, box } = claude({ draft: "rm " });
    await expect(switchModel(herdr, "t1", { model: "claude-opus-5-6" }, {})).rejects.toMatchObject({ status: 409 });
    expect(spies.getDetail.mock.calls.length).toBeLessThan(5);
    expect(box()).toBe("rm ");
    expect(pressed).not.toContain("Enter");
  });

  it("answers Claude Code when it asks again before changing the model of a conversation under way", async () => {
    const { herdr, spies, said } = claude({ talked: true });
    await switchModel(herdr, "t1", { model: "claude-fable-5-2" }, {});
    expect(said()).toContain("Set model to Fable 5.2 for this session only");
    expect(spies.labelAgent).toHaveBeenCalledTimes(1);
  });

  it("changes the model of an AI at work, and keeps the pick until the turn after this one", async () => {
    const { herdr, spies, said, agent } = claude({ attention: "working", talked: true });
    await switchModel(herdr, "t1", { model: "claude-fable-5-2", effort: "high" }, {});
    expect(said()).toContain("Set model to Fable 5.2 for this session only");
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", picked("claude-fable-5-2 high 4"));
    Object.assign(agent, { program: "codex", helping: true });
    await switchModel(herdr, "t1", { model: "gpt-6.3-astra" }, {});
    expect(spies.send).toHaveBeenCalledWith("t1", { text: "/model gpt-6.3-astra" });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", picked("gpt-6.3-astra - 3"));
  });

  it("does not press Escape once the picker is gone, which would stop an AI at work", async () => {
    const { herdr, pressed } = claude({ attention: "working", vanishes: true });
    await expect(switchModel(herdr, "t1", { model: "claude-fable-5-2" }, {})).rejects.toMatchObject({ status: 409 });
    expect(pressed).not.toContain("Escape");
  });

  it.each(["blocked", "finished"] as const)("waits for a terminal that is %s", async (attention) => {
    const { herdr, spies } = claude({ attention });
    await expect(switchModel(herdr, "t1", { model: "claude-opus-5-6" }, {})).rejects.toMatchObject({ status: 409 });
    expect(spies.sendKeys).not.toHaveBeenCalled();
  });

  it.each([
    ["codex", { model: "gpt-6.3-astra", effort: "high" }, ["/model gpt-6.3-astra --reasoning=high"]],
    ["codex", { effort: "low" }, ["/model --reasoning=low"]],
    ["antigravity", { model: "gemini-helium", effort: "low" }, ["/model gemini-helium", "/effort low"]],
  ])("changes in %s by its own command: %j", async (program, choice, commands) => {
    const { herdr, spies } = claude();
    Object.assign(herdr.getAgent("t1")!, { program });
    await switchModel(herdr, "t1", choice, {});
    expect(spies.send.mock.calls.map(([, { text }]) => text)).toEqual(commands);
  });
});

describe("what a terminal's next message runs on", () => {
  const opus = { model: "claude-opus-5-6", name: "Opus 5.6" }, fable = { model: "claude-fable-5-2", name: "Fable 5.2" };
  const args = ["--model", "claude-fable-5-2", "--effort", "high"], used = { ...fable, effort: "high", at: 200 };
  const on = (facts: Partial<Parameters<typeof modelInUse>[0]>) => { const { name, effort, unknown } = modelInUse({ program: "claude", turn: 5, startedAt: 100, ...facts }); return [unknown ? "unknown" : name, effort]; };

  it("is what the last request ran on, until another is picked in the app", () => {
    expect(on({ used })).toEqual(["Fable 5.2", "high"]);
    expect(on({ used, picked: { ...opus, effort: "low", turn: 5, at: 300 } })).toEqual(["Opus 5.6", "low"]);
    expect(on({ used, picked: { effort: "low", turn: 5, at: 300 } })).toEqual(["Fable 5.2", "low"]);
    expect(on({ used: { ...used, at: 400 }, picked: { ...opus, turn: 4, at: 300 } })).toEqual(["Fable 5.2", "high"]);
  });

  it("is what Codex was set to in the terminal itself", () => {
    expect(on({ program: "codex", used, picked: { ...opus, turn: 5, at: 300 }, switched: { ...fable, at: 400 } })).toEqual(["Fable 5.2", undefined]);
  });

  it("is unknown once changed in Claude Code itself, until its next request or a pick in the app", () => {
    const changed = { model: 300, effort: 300 };
    expect(on({ used, changed })).toEqual(["unknown", undefined]);
    expect(on({ used, changed: { effort: 300 } })).toEqual(["Fable 5.2", undefined]);
    expect(on({ used, changed, picked: { ...opus, effort: "low", turn: 5, at: 250 } })).toEqual(["unknown", undefined]);
    expect(on({ used, changed, picked: { ...opus, effort: "low", turn: 5, at: 350 } })).toEqual(["Opus 5.6", "low"]);
    expect(on({ used, changed, picked: { effort: "low", turn: 5, at: 350 } })).toEqual(["unknown", "low"]);
  });

  it("is what its program was started with, whatever ran or was picked before, and unknown when it was not told a model", () => {
    const before = { picked: { ...opus, turn: 5, at: 90 }, changed: { model: 95 }, used: { ...used, at: 70 } };
    expect(on({ ...before, args })).toEqual(["Fable 5.2", "high"]);
    expect(on(before)).toEqual(["unknown", undefined]);
    expect(on({ ...before, program: "antigravity" })).toEqual(["unknown", undefined]);
    expect(on({ picked: before.picked })).toEqual(["unknown", undefined]);
  });

  it("is the default of new conversations only while nothing was said, and unknown when the session file cannot be read", () => {
    expect(on({ turn: 0 })).toEqual([undefined, undefined]);
    expect(on({ turn: 7 })).toEqual(["unknown", undefined]);
    expect(on({ turn: 7, args, unread: true })).toEqual(["unknown", undefined]);
  });

  it("counts everything on file for a conversation whose program is gone", () => {
    expect(on({ startedAt: undefined, args, used: { ...used, at: 1 }, picked: { ...opus, turn: 5 } })).toEqual(["Opus 5.6", undefined]);
  });
});
