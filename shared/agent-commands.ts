import type { ExternalAgentCommand } from "./external-agents.ts";

const builtin = (name: string, about: string, tap: ExternalAgentCommand["tap"] = "send"): ExternalAgentCommand => ({ text: `/${name}`, about, group: "builtin", tap });
const COMPACT = builtin("compact", "压缩对话，腾出空间");
const CLEAR = builtin("clear", "清空对话，从头开始", "confirm");
const MENUS = [
  COMPACT, builtin("model", "换模型"), CLEAR, builtin("effort", "调思考强度"),
  builtin("context", "看上下文用了多少"), builtin("usage", "看额度还剩多少"),
];

/** The commands each program has of its own. Checked against Claude Code 2.1.358, Codex 0.180.0 and Antigravity 1.6.4.
 * Codex sets the effort in `/model`. */
export const BUILTIN_COMMANDS: Readonly<Record<string, readonly ExternalAgentCommand[]>> = {
  claude: [
    ...MENUS, builtin("goal", "定个目标，做到为止", "fill"), builtin("loop", "隔一段时间重复做一件事", "fill"),
    builtin("simplify", "精简改过的代码", "fill"), builtin("security-review", "检查改动的安全问题", "fill"),
    builtin("init", "给项目写 CLAUDE.md", "fill"), builtin("recap", "一句话说说做到哪了"),
  ],
  codex: [
    COMPACT, builtin("model", "换模型和思考强度"), CLEAR, builtin("status", "看上下文、额度和当前设置"),
    builtin("review", "审查改动"), builtin("init", "给项目写 AGENTS.md", "fill"),
  ],
  antigravity: [
    ...MENUS, builtin("plan", "先想好方案再动手", "fill"), builtin("goal", "定个目标，做到为止", "fill"),
    builtin("grill-me", "反复提问，把方案问清楚", "fill"), builtin("browser", "用浏览器办事", "fill"),
    builtin("schedule", "定时或重复做一件事", "fill"), builtin("teamwork", "让几个 AI 一起做大项目", "fill"),
    builtin("learn", "把刚学到的记成规则或技能", "fill"), builtin("boost", "多个 AI 合力解决难题", "fill"),
  ],
};
