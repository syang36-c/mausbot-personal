import type { AppConfig } from "./config.ts";
import { maxTurnToolCalls, teammateSkillsMode, warnOnce } from "./config-switches.ts";

let running: Pick<AppConfig, "teammateSkills" | "maxTurnToolCalls"> = {};

export function bindConfigSwitches(cfg: AppConfig): void {
  running = cfg;
}

export const liveTeammateSkillsMode = () => teammateSkillsMode(running.teammateSkills, warnOnce);
export const liveMaxTurnToolCalls = () => maxTurnToolCalls(running.maxTurnToolCalls, warnOnce);
