import { t } from "@/lib/i18n";

/** How a working AI is made to read a message at once, in words; null for a program that has no way. */
export function readNowWords(program: string): { label: string; about: string } | null {
  switch (program) {
    case "claude": return { label: t("externalAgents.readNow"), about: t("externalAgents.readNow.about") };
    case "codex": return { label: t("externalAgents.readNow.interrupts"), about: t("externalAgents.readNow.interrupts.about") };
    case "antigravity": return { label: t("externalAgents.readNow.step"), about: t("externalAgents.readNow.step.about") };
    default: return null;
  }
}
