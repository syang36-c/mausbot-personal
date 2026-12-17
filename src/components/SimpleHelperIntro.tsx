import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import { ConnectAiPlaceContext } from "@/lib/connect-ai-events";
import { freeAiPicked, introChips, introStaged, pickFreeAi, stageIntro, useWelcomingBot } from "@/lib/default-bot";
import { aiWorks } from "@/lib/onboarding";
import { offersNotificationChip, useNotificationStatus } from "@/lib/notification-status";
import { activeLocale, t } from "@/lib/i18n";
import { detectSetupWithin, localSetupImport, setupImportApi } from "@/lib/setup-import";
import { api, type Message } from "@/state/store";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { useTeamPeople, type TeamPeople } from "@/state/team-people";
import { freeFallback } from "../../shared/ai-ranking";
import { greetingName } from "../../shared/greeting-name";
import { followupText, type HelperFollowupFacts } from "../../shared/helper-followup";
import { BotAvatar } from "./Avatar";
import { joinedCorners, SIMPLE_BOT_BUBBLE, SIMPLE_BUBBLE_MAX } from "./chat-bubble";
import { loadAppCards } from "./bot-settings/useBotApps";
import { ConnectAiDialog } from "./onboarding/ConnectAi";
import { aiRuns, useWelcomeAi } from "./onboarding/welcome-ai";
import { IntroChips } from "./HelperSetup";
import { usePrefersReducedMotion } from "./mascot-clock";
import { preloadConnectedApps } from "@/lib/connected-apps";

/** How long after the part before each part arrives, when a first run has just landed here: the three lines, the typing
 * row, the follow-up and its chips. With no AI there is no typing row, and the follow-up comes `noAi` after the last line. */
export const INTRO_TIMING = { first: 300, line: 700, typing: 600, followup: 2_400, chips: 150, noAi: 600 } as const;
const LOOK_MS = 3_000;
/** Parts in order: none, L1, L2, L3, typing, follow-up, chips. */
const ALL = 6;
const DELAYS = [INTRO_TIMING.first, INTRO_TIMING.line, INTRO_TIMING.line, INTRO_TIMING.typing, INTRO_TIMING.followup, INTRO_TIMING.chips];

/** MausBot's three lines: who it is, what it does here, and that it is looking around. A MausBot that is not the Chief
 * keeps its helper's lines; a Team Cloud member's leaves their day to the team's Chief. */
export function introLines(input: { name: string; chief: boolean; person?: string; team?: string }): string[] {
  const team = input.team ? t("helperIntro.team", { team: input.team }) : "";
  const lead = input.chief ? t("helperIntro.lead.chiefOfStaff") : input.team ? t("helperIntro.lead.member") : t("helperIntro.lead.helper");
  const hello = input.chief ? t("helperIntro.hello", { name: input.name })
    : input.person ? t("helperIntro.hi.helperNamed", { name: input.name, person: input.person }) : t("helperIntro.hi.helper", { name: input.name });
  return [hello, [lead, team].filter(Boolean).join(" "), t("helperIntro.lookingAround")];
}

/** The follow-up in the viewer's language. */
export function followupLine(facts: HelperFollowupFacts): string {
  return followupText(facts, (key, params) => t(key, params), (items) => new Intl.ListFormat(activeLocale(), { style: "long", type: "conjunction" }).format(items));
}

/** Who a User reads connects the AI, once the team's people are known; nothing for someone who can connect one themselves. */
export function whoConnectsAi(team: Pick<TeamPeople, "people" | "admin"> | null): string | undefined {
  return team && !team.admin ? team.people.find((person) => person.role === "owner")?.name ?? "" : undefined;
}

interface Look {
  apps: string[] | null;
  phonePaired?: boolean;
  importFound?: boolean;
  settled: boolean;
}

/** A real look around, without asking an AI: the apps connected here, a paired phone, skills to bring in. Settles within
 * LOOK_MS; anything not known by then is left out. `deep` also looks for skills on this computer. */
function useLookAround(deep: boolean): Look {
  const [found, setFound] = useState<Look>({ apps: null, settled: false });
  useEffect(() => {
    let active = true;
    const apps = Promise.all([preloadConnectedApps(), loadAppCards()])
      .then(([inventory, cards]) => Object.entries(inventory.services).filter(([, status]) => status.connected)
        .map(([slug]) => cards.get(slug)?.label ?? slug))
      .catch(() => null);
    const phones = api<{ phones?: unknown[] }>("/api/phones").then((response) => (response.phones?.length ?? 0) > 0).catch(() => undefined);
    const look = deep && localSetupImport(false) ? detectSetupWithin(setupImportApi) : null;
    const timer = setTimeout(() => { if (active) setFound((now) => ({ ...now, settled: true })); }, LOOK_MS);
    void Promise.all([apps, phones, look?.found ?? null]).then(([appNames, phonePaired, detection]) => {
      if (active) setFound({ apps: appNames, phonePaired, importFound: Boolean(detection), settled: true });
    });
    return () => {
      active = false;
      clearTimeout(timer);
      look?.cancel();
    };
  }, [deep]);
  return found;
}

/** How far the intro has come: everything at once, or part by part when a first run has just landed here (stageIntro).
 * The follow-up waits for its facts, and comes at once when they arrive after its time. Reduced motion shows everything
 * at once. */
function useArrival(first: boolean, ai: boolean, ready: boolean): { shown: number; staged: boolean } {
  const reduced = usePrefersReducedMotion();
  const animate = first && !reduced;
  const [run, setRun] = useState<number | null>(null);
  const [late, setLate] = useState(false);
  const readyNow = useRef(ready);
  readyNow.current = ready;
  useEffect(() => {
    if (animate) setRun(0);
  }, [animate]);
  useEffect(() => {
    if (run === null || run >= ALL) return;
    const next = run === 3 && !ai ? 5 : run + 1;
    if (next === 5 && late) {
      if (ready) setRun(5);
      return;
    }
    const wait = next === 5 && !ai ? INTRO_TIMING.noAi : DELAYS[next - 1]!;
    const timer = setTimeout(() => (next === 5 && !readyNow.current ? setLate(true) : setRun(next)), wait);
    return () => clearTimeout(timer);
  }, [run, ai, ready, late]);
  return { shown: run ?? (animate ? 0 : ALL), staged: run !== null };
}

/** MausBot's first messages in Simple mode, in the viewer's language: three short bubbles, its follow-up once it has looked
 * around (a real message, helperFollowup, which a first run asks the server for) and chips for what is still missing.
 * The chips go once the person writes anything after it (`answered`). */
export function SimpleHelperIntro({ botId, threadId, message, answered, followup }: {
  botId: string; threadId: string; message: Message; answered: boolean; followup?: Message;
}) {
  const state = useStoreSelector((s) => ({ bots: s.bots, config: s.config, instances: s.instances }), sameFields);
  const welcoming = useWelcomingBot();
  const hidden = welcoming === botId;
  const bot = state.bots.find((candidate) => candidate.id === botId);
  const team = bot?.defaultBot?.person ? state.config?.team?.name : undefined;
  const person = greetingName(state.config?.profile?.name) || undefined;
  const lines = introLines({ name: bot?.name ?? "MausBot", chief: Boolean(bot?.chiefOfStaff), person, team });
  const look = useLookAround(!answered);
  const [dialog, setDialog] = useState<"idle" | "open" | "closed">("idle");
  const [chosen, setChosen] = useState<string | null>(null);
  const tested = useWelcomeAi(state.instances, dialog === "open", chosen, "chat");
  const connected = aiWorks(tested);
  useEffect(() => {
    if (dialog !== "open" || !connected || !tested) return;
    pickFreeAi(freeFallback(tested.instance));
    setDialog("closed");
  }, [dialog, connected, tested]);
  const own = dialog === "idle"
    ? state.instances.some((instance) => aiRuns(instance) && instance.aiTest !== "failed" && (!freeFallback(instance) || freeAiPicked()))
    : connected;
  const ai = own ? "own" : state.instances.some((instance) => aiRuns(instance) && freeFallback(instance)) ? "backup" : "none";
  const connects = whoConnectsAi(useTeamPeople());

  // A first run's intro plays once: it asks for the follow-up, which then stays in the conversation. One the person could
  // already see when the first run landed keeps its lines rather than vanishing to arrive again.
  const [first, setFirst] = useState(false);
  const due = !hidden && introStaged(botId);
  const seen = useRef(false);
  useEffect(() => {
    if (!hidden && !first && !due && !document.querySelector("[data-welcome]")) seen.current = true;
  });
  useEffect(() => {
    if (!due) return;
    stageIntro(null);
    setFirst(true);
  }, [due]);
  const [posted, setPosted] = useState<HelperFollowupFacts | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    if (!first || !look.settled || followup || asked.current) return;
    asked.current = true;
    void api<{ message?: Message }>(`/api/bots/${encodeURIComponent(botId)}/helper-followup`, {
      method: "POST",
      body: JSON.stringify({ threadId, ai, apps: look.apps ?? [] }),
    }).then((answer) => (answer.message?.helperFollowup ? setPosted(answer.message.helperFollowup) : setUnsaved(true)), () => setUnsaved(true));
  }, [first, look.settled, look.apps, followup, botId, threadId, ai]);

  // An intro from before follow-ups were written says what it sees, without saving it.
  const local: HelperFollowupFacts | null = look.settled && (unsaved || !(first || due))
    ? { ai, apps: look.apps ?? [], bots: state.bots.filter((candidate) => !candidate.hidden && !candidate.defaultBot).length, routines: 0 }
    : null;
  const said = followup?.helperFollowup ?? posted ?? local;
  const facts = said && connects !== undefined ? { connects, ...said } : said;
  const { shown, staged } = useArrival((first || due) && !seen.current, ai !== "none", facts !== null);
  const notifications = useNotificationStatus().status;
  if (hidden) return null;

  const bubbles = [...lines.slice(0, Math.min(shown, 3)), ...(shown >= 5 && facts ? [followupLine(facts)] : [])];
  const chips = answered || shown < ALL || !facts ? [] : introChips({
    aiReady: ai === "own",
    ownBots: state.bots.filter((candidate) => !candidate.hidden && !candidate.defaultBot).length,
    team: Boolean(state.config?.team),
    appsConnected: Boolean(look.apps?.length),
    phonePaired: look.phonePaired,
    importFound: look.importFound,
    notificationsOff: offersNotificationChip(notifications),
  });
  const typing = staged && ai !== "none" && shown === 4 && Boolean(bot);
  return (
    <div data-helper-intro={message.id} className="flex w-full flex-col items-start gap-1">
      {bubbles.map((text, index) => (
        <div
          key={index}
          data-chat-bubble="simple"
          data-helper-line={index}
          {...(index === 3 ? { "data-helper-followup": "" } : {})}
          className={cn("w-fit", SIMPLE_BUBBLE_MAX, SIMPLE_BOT_BUBBLE, joinedCorners("start", { above: index > 0, below: index < bubbles.length - 1 }),
            staged && "animate-msg-in")}
        >
          {text}
        </div>
      ))}
      {typing && bot && (
        <div role="status" data-helper-typing="" className="mt-1.5 flex items-center gap-2">
          <BotAvatar bot={bot} size={32} state="thinking" />
          <span className="text-[14px] leading-5 text-ink-tertiary">{t("helperIntro.typing")}</span>
        </div>
      )}
      <IntroChips chips={chips} onConnect={() => setDialog("open")} />
      {dialog === "open" && <ConnectAiPlaceContext.Provider value="chat">
        <ConnectAiDialog tested={tested} onChoose={setChosen} onClose={() => setDialog("closed")} />
      </ConnectAiPlaceContext.Provider>}
    </div>
  );
}
