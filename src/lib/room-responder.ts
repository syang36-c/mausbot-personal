import type { Bot, Group, GroupDefaultResponder } from "@/state/store";
import { defaultResponderName, effectiveDefaultResponder } from "./group-routing";
import { t } from "./i18n";

export type ResponderChoice = `member:${string}` | "auto" | "everyone" | "mentions";

export function responderChoice(responder: GroupDefaultResponder, members: Bot[], jevOn: boolean): ResponderChoice {
  if (responder.kind === "auto" && !jevOn) {
    const id = responder.fallbackBotId ?? members[0]?.id;
    return id ? `member:${id}` : "mentions";
  }
  return responder.kind === "member" ? `member:${responder.botId}` : responder.kind;
}

export function chosenResponder(choice: string, current: GroupDefaultResponder): GroupDefaultResponder {
  if (choice === "everyone") return { kind: "everyone" };
  if (choice === "mentions") return { kind: "mentions" };
  if (choice === "auto") return current.kind === "member" ? { kind: "auto", fallbackBotId: current.botId } : { kind: "auto" };
  return { kind: "member", botId: choice.slice("member:".length) };
}

export function responderTitle(group: Group, members: Bot[], jevOn: boolean): string {
  const responder = effectiveDefaultResponder(group, members);
  const lead = responder.kind === "member" ? members.find((member) => member.id === responder.botId) : undefined;
  return responder.kind === "everyone"
    ? t("room.responder.everyone")
    : responder.kind === "mentions"
      ? t("room.responder.mentions")
      : responder.kind === "auto"
        ? jevOn
          ? t("room.responder.auto")
          : t("room.responder.autoOff", { name: defaultResponderName(group, members) ?? t("room.responder.leadFallback") })
        : t("room.responder.lead", { name: lead?.name ?? t("room.responder.leadFallback") });
}

export function responderShortLabel(group: Group, members: Bot[], jevOn: boolean): string {
  const responder = effectiveDefaultResponder(group, members);
  if (responder.kind === "everyone") return t("room.panel.responder.everyone");
  if (responder.kind === "mentions") return t("room.panel.responder.mentions");
  if (responder.kind === "auto") return jevOn ? t("room.panel.responder.auto") : responderTitle(group, members, false);
  return members.find((member) => member.id === responder.botId)?.name ?? t("room.responder.leadFallback");
}
