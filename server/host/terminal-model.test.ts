import { describe, expect, it, vi } from "vitest";
import type { ExternalAgentAttention } from "../../shared/external-agents.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { switchModel } from "./terminal-model.ts";

const MODELS = [["Default (recommended)", "Use the default model (currently Opus 5.6)"], ["Opus", "Opus 5.6 · For complex work"], ["Fable", "Fable 5.2 · Toughest"], ["Sonnet", "Sonnet 5.6 · Simpler"]];
const EFFORTS = ["Low", "Medium", "High", "xHigh", "Max"];

/** Claude Code 2.1's box and `/model` picker, as its screen words them. */
function claude({ draft = "", attention = "idle" as ExternalAgentAttention, opens = true } = {}) {
  let box = draft, open = false, row = 0, effort = 1, said = "❯ /model\n  ⎿  Kept model as Opus 5.6";
  const before = said;
  const pressed: string[] = [];
  const press = (key: string) => {
    pressed.push(key);
    if (!open) {
      if (key === "Backspace") box = box.slice(0, -1);
      else if (key === "Enter") { open = opens && box === "/model"; box = ""; }
      else box += key;
    } else if (key === "Down") row = Math.min(row + 1, MODELS.length - 1);
    else if (key === "Up") row = Math.max(row - 1, 0);
    else if (key === "Right") effort = (effort + 1) % EFFORTS.length;
    else if (key === "Escape") open = false;
    else if (key === "s" || key === "Enter") {
      open = false;
      said = `❯ /model\n  ⎿  Set model to ${MODELS[row]![1]!.split(" · ")[0]} ${key === "s" ? "for this session only" : "and saved as your default for new sessions"} with ${EFFORTS[effort]!.toLowerCase()} effort`;
    }
  };
  const screen = () => open
    ? ["  Select model", ...MODELS.map(([name, about], index) => `  ${index === row ? "❯" : " "} ${index + 1}. ${name}${index === 0 ? " ✔" : ""}   ${about}`), `  ● ${EFFORTS[effort]} effort ←/→ to adjust`, "  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel"].join("\n")
    : [said, "────", `❯ ${box}`, "────"].join("\n");
  const agent = { id: "t1", program: "claude", attention, turn: 3 };
  const herdr = {
    getAgent: () => agent, getDetail: vi.fn(async () => ({ agent, screenText: screen() })), send: vi.fn(),
    sendKeys: vi.fn(async (_id: string, keys: string[]) => { keys.forEach(press); return { ok: true }; }), labelAgent: vi.fn(async () => null),
  };
  return { herdr: herdr as unknown as HerdrClient, spies: herdr, agent, pressed, said: () => said === before ? "" : said, box: () => box };
}

describe("a terminal's model", () => {
  it("changes in Claude Code for its session alone, never as the default of new ones", async () => {
    const { herdr, spies, said } = claude();
    await switchModel(herdr, "t1", { model: "claude-fable-5-2", effort: "xhigh" });
    expect(said()).toContain("Set model to Fable 5.2 for this session only with xhigh effort");
    expect(spies.send).not.toHaveBeenCalled();
    expect(spies.labelAgent).toHaveBeenCalledWith("t1", { labels: { "herdr.model": "claude-fable-5-2 xhigh 3" } });
  });

  it("keeps naming the model picked before when only the thinking level changes, until a later turn may have changed it", async () => {
    const { herdr, spies, agent } = claude();
    Object.assign(agent, { chosenModel: { model: "claude-fable-5-2", turn: 3 } });
    await switchModel(herdr, "t1", { effort: "high" });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", { labels: { "herdr.model": "claude-fable-5-2 high 3" } });
    Object.assign(agent, { turn: 4 });
    await switchModel(herdr, "t1", { effort: "low" });
    expect(spies.labelAgent).toHaveBeenLastCalledWith("t1", { labels: { "herdr.model": "- low 4" } });
  });

  it("leaves Claude Code as it was when it does not offer the model", async () => {
    const { herdr, spies, pressed, said } = claude();
    await expect(switchModel(herdr, "t1", { model: "claude-opus-4-1" })).rejects.toMatchObject({ status: 409 });
    expect(pressed.at(-1)).toBe("Escape");
    expect(said()).toBe("");
    expect(spies.labelAgent).not.toHaveBeenCalled();
  });

  it("neither sends nor changes words the person left in Claude Code's box", async () => {
    const { herdr, spies, pressed, box } = claude({ draft: "rm " });
    await expect(switchModel(herdr, "t1", { model: "claude-opus-5-6" })).rejects.toMatchObject({ status: 409 });
    expect(spies.getDetail.mock.calls.length).toBeLessThan(5);
    expect(box()).toBe("rm ");
    expect(pressed).not.toContain("Enter");
  });

  it.each(["working", "blocked", "finished"] as const)("waits for a terminal that is %s", async (attention) => {
    const { herdr, spies } = claude({ attention });
    await expect(switchModel(herdr, "t1", { model: "claude-opus-5-6" })).rejects.toMatchObject({ status: 409 });
    expect(spies.sendKeys).not.toHaveBeenCalled();
  });

  it.each([
    ["codex", { model: "gpt-6.3-astra", effort: "high" }, ["/model gpt-6.3-astra --reasoning=high"]],
    ["codex", { effort: "low" }, ["/model --reasoning=low"]],
    ["antigravity", { model: "gemini-helium", effort: "low" }, ["/model gemini-helium", "/effort low"]],
  ])("changes in %s by its own command: %j", async (program, choice, commands) => {
    const { herdr, spies } = claude();
    Object.assign(herdr.getAgent("t1")!, { program });
    await switchModel(herdr, "t1", choice);
    expect(spies.send.mock.calls.map(([, { text }]) => text)).toEqual(commands);
  });
});
