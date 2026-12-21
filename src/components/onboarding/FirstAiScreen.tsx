import { useEffect, useRef, useState } from "react";
import { BotAvatar, MausAvatar } from "@/components/Avatar";
import { engineReady } from "@/components/EngineLibrary";
import { brand, productName } from "@/lib/brand";
import { ConnectAiPlaceContext, useConnectAiSteps } from "@/lib/connect-ai-events";
import { DEFAULT_BOT_NAME, myDefaultBot, pickFreeAi, useViewerEmail } from "@/lib/default-bot";
import { t } from "@/lib/i18n";
import { aiChoices, aiWorks, firstAis, type FirstAiKind } from "@/lib/onboarding";
import type { InstanceInfo } from "@/state/store";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { freeFallback } from "../../../shared/ai-ranking";
import { ConnectAiDialog } from "./ConnectAi";
import { SignInPill, useSignInPill } from "./SignInPill";
import { aiRuns, useWelcomeAi } from "./welcome-ai";

const MASCOT_SIZE = 72;

/** An AI the first run can land in the chat with: one that can run a bot, isn't OpenCode's free backup and hasn't failed
 * its test message. */
export const aiReadyForChat = (instance: InstanceInfo): boolean => aiRuns(instance) && !freeFallback(instance) && instance.aiTest !== "failed";

/** The first run's one screen, for a computer with no AI working yet: the sign-ins (Claude, ChatGPT and OpenCode), other
 * ways to connect, and Set up later.
 * `onConnected` once an AI has answered its test message. */
export function FirstAiScreen({ onConnected, onLater }: {
  onConnected: () => void; onLater: () => void;
}) {
  const state = useStoreSelector((s) => ({ bots: s.bots, instances: s.instances }), sameFields);
  const maus = myDefaultBot(state.bots, useViewerEmail());
  const { tested, chosen, choose, failed } = useWelcomeAi(state.instances, true, "meet");
  const ready = aiWorks(tested);
  const step = useConnectAiSteps("meet");
  useEffect(() => {
    if (!state.instances.length || tested?.state === "testing") return;
    step("opened", { aiReady: ready, ...(tested ? { driverKind: tested.instance.driverKind } : {}), ...(tested?.state === "failed" ? { reason: tested.reason ?? "other" } : {}) });
  }, [state.instances.length, ready, tested, step]);
  const freeAnswered = ready && Boolean(tested && freeFallback(tested.instance));
  useEffect(() => {
    if (!ready) return;
    pickFreeAi(freeAnswered);
    onConnected();
  }, [ready, freeAnswered, onConnected]);
  const works = (instance: InstanceInfo) => aiRuns(instance) && !freeFallback(instance) && !failed(instance);
  // Picked and installed, still listing its models: its pill waits until its test message.
  const settling = (instance: InstanceInfo | undefined) => Boolean(instance && instance.instanceId === chosen && engineReady(instance) && !aiRuns(instance));
  const testing = tested?.state === "testing" ? tested.instance.instanceId : null;
  // The AI under test keeps its place until it answers, and one that got no answer is checked again from there.
  const first = firstAis(state.instances, works)
    .filter(({ instance }) => (!works(instance) || instance.instanceId === testing) && (instance.install || engineReady(instance)));
  const { recommended } = aiChoices(state.instances.filter((instance) => instance.install && !engineReady(instance)));
  const choice = (kind: FirstAiKind) => first.find((entry) => entry.kind === kind)?.instance;
  const lead = first.length ? undefined : recommended;
  const pills = {
    claude: useSignInPill(choice("claude") ?? lead, "meet"),
    chatgpt: useSignInPill(choice("chatgpt"), "meet"),
    opencode: useSignInPill(choice("opencode"), "meet"),
  };
  // OpenCode's free model already answers here: it leads, needing no account.
  const free = first.find(({ instance }) => freeFallback(instance) && aiRuns(instance) && !failed(instance));
  const shown = free ? [free, ...first.filter((entry) => entry !== free)] : first.length ? first : [{ kind: "claude" as const, instance: lead }];
  const [dialog, setDialog] = useState<{ service?: string } | null>(null);

  const opener = useRef<HTMLElement | null>(null);
  const connect = (button: HTMLElement, service?: string) => {
    opener.current = button;
    setDialog({ service });
  };
  const logo = brand().logo;
  const failure = shown.map(({ kind }) => pills[kind].error).find(Boolean)
    ?? (tested?.state === "failed" ? tested.error ?? t("onboarding.engines.noAnswer", { name: tested.instance.displayName }) : null);
  return (
    <ConnectAiPlaceContext.Provider value="meet">
      <div className="flex min-h-full w-full flex-col items-center justify-center px-4 py-12 text-center">
        <span className="flex shrink-0" style={{ width: MASCOT_SIZE, height: MASCOT_SIZE }}>
          {logo ? (
            <img src={logo} alt="" width={MASCOT_SIZE} height={MASCOT_SIZE} className="size-full object-contain" />
          ) : maus ? (
            <BotAvatar bot={maus} size={MASCOT_SIZE} />
          ) : (
            <MausAvatar color="chrome" size={MASCOT_SIZE} label={DEFAULT_BOT_NAME} />
          )}
        </span>
        <h1 id="welcome-title" className="mt-6 max-w-[560px] text-[28px] font-normal leading-[34px] tracking-[-0.02em] text-ink">
          {t("onboarding.welcome.title", { app: productName() })}
        </h1>
        <p className="mt-2 max-w-[420px] text-[14px] leading-5 text-ink-secondary">{t("onboarding.welcome.connect")}</p>
        <div data-first-ais="" className="mt-8 flex w-[320px] max-w-full flex-col items-center gap-2">
          {shown.map(({ kind, instance }, index) => (
            <SignInPill key={kind} pill={pills[kind]} instance={instance} quiet={index > 0}
              name={kind === "chatgpt" ? t("cloudSignIn.codex") : undefined}
              setUp={kind === "chatgpt" && instance?.snapshot.state !== "available"}
              waiting={(testing !== null && instance?.instanceId === testing) || settling(instance)}
              retryFree={Boolean(instance && freeFallback(instance) && failed(instance))}
              onDialog={(button) => connect(button, instance?.instanceId)}
              onPick={instance && (() => choose(instance.instanceId))} />
          ))}
        </div>
        <p className="mt-3 text-[13px] leading-[18px] text-ink-secondary">
          <button type="button" onClick={(e) => connect(e.currentTarget)} className="rounded transition-colors hover:text-ink">{t("onboarding.meet.otherWays")}</button>
          <span aria-hidden="true"> · </span>
          <button type="button" data-welcome-later="" onClick={() => { step("later"); onLater(); }} className="rounded transition-colors hover:text-ink">{t("onboarding.meet.setupLater")}</button>
        </p>
        {failure && <p role="alert" className="mt-2 max-w-[420px] text-[13px] leading-[18px] text-danger">{failure}</p>}
        {dialog && <ConnectAiDialog tested={tested} service={dialog.service} onChoose={choose} onClose={() => { setDialog(null); opener.current?.focus(); }} />}
      </div>
    </ConnectAiPlaceContext.Provider>
  );
}
