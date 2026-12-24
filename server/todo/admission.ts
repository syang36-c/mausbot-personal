// Which models passed the capture check and may write the person's to-dos (`config.json` `todoAdmission`).
import type { AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";

export function todoAdmission(config: AppConfig, selection: ModelSelection): NonNullable<AppConfig["todoAdmission"]>[string] {
  return config.todoAdmission?.[`${selection.instanceId}/${selection.model}`] ?? { write: false, seesToolReads: false, inputs: [] };
}

/** What a screen says about this bot's to-do writes: at once, after a press, or not at all. */
export function todoWrites(config: AppConfig, bot: { modelSelection: ModelSelection; seesTodos?: boolean }): "direct" | "confirm" | "none" {
  const { write, seesToolReads } = todoAdmission(config, bot.modelSelection);
  return !write || bot.seesTodos === false ? "none" : seesToolReads ? "direct" : "confirm";
}
