import { useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { ChevronDown, Cpu, ScrollText } from "lucide-react";
import { LazyAttachmentPreviewDialog, type PreviewImage } from "@/components/AttachmentPreview";
import { agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { HandoverBar } from "@/components/herdr/ChangeCoordinator";
import { CoordinatorRules } from "@/components/herdr/CoordinatorRules";
import { countsOf, Overview, pageRows } from "@/components/herdr/CoordinatorOverview";
import { ModelButton, ModelMenu, ModelNote, useModelSwitch, type ModelInUse } from "@/components/herdr/ModelMenu";
import { LimitBar } from "@/components/herdr/LimitBar";
import type { SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { StatusMark } from "@/components/StatusMark";
import { usePointerUse } from "@/hooks/use-pointer-use";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { coordinatorAnswerArrived, updateCoordinatorAnswer, useCoordinatorAnswers, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { agentMark, compactSidebarRowTitle, resolveSpaceForAgent, revealWorkspaceAgent, useExternalAgentsStore } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { inTurn, moveTerminalDraft, updateTerminalComposer, type SendsMessage } from "@/lib/terminal-composer";
import { useCoordinatorOverview } from "@/lib/use-coordinator-overview";
import { ApiError } from "@/state/api";
import type { OverviewRow } from "../../../shared/coordinator-overview";
import { externalAgentMachineName, isCoordinatorDown, type ExternalAgentRecord, type ExternalAgentSendRequest, type ExternalAgentStep } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

/** A space's coordinator: the conversation with it, beside its task list and the terminals it started. */
export function CoordinatorPage({ agent, runsOn, space, steps, drag, controls, nameField, onSendMessage, children }: {
  agent: ExternalAgentRecord; /** Undefined until the server has told. */ runsOn: ModelInUse | undefined; space: HerdrSpace | null; steps: readonly ExternalAgentStep[]; drag: HTMLAttributes<HTMLElement>; controls: (lead: SidebarMenuItem[]) => ReactNode; /** Stands in for its name while that is changed. */ nameField?: ReactNode;
  onSendMessage: SendsMessage; children: ReactNode;
}) {
  const { agents, spaces } = useExternalAgentsStore();
  const { overview: inHand, act, reread } = useCoordinatorOverview(agent);
  const listOf = agent.space ?? "";
  const answers = useCoordinatorAnswers(listOf);
  const { formers = [] } = agent, replaced = formers[0]?.id;
  useEffect(() => { if (replaced) moveTerminalDraft(replaced, agent.id); }, [replaced, agent.id]);
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const model = useModelSwitch(agent, runsOn);
  const modelName = model.next?.name && model.next.name !== model.label ? `${model.label} → ${model.next.name}` : model.label, limit = steps.at(-1)?.limit;
  const modelButton = useRef<HTMLButtonElement>(null), header = useRef<HTMLElement>(null);
  const anchors = { button: modelButton, header };
  const panelId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const pointerUse = usePointerUse();
  const [pictures, setPictures] = useState<{ all: PreviewImage[]; at: number }>();
  usePopoverDismiss(open && !pictures, stripRef, () => setOpen(false));
  const home = space ?? resolveSpaceForAgent(agent, spaces) ?? null;
  const spaceName = home?.name ?? "";
  const rows = pageRows(inHand, answers);
  const lost = JSON.stringify(inHand.rows.flatMap(({ name, undelivered }) => (undelivered ? [name] : [])));
  useEffect(() => {
    const questions = JSON.parse(lost) as string[];
    if (questions.length) updateTerminalComposer(agent.id, ({ sent }) => ({ sent: sent.filter(({ question }) => question === undefined || !questions.includes(question)) }));
  }, [agent.id, lost]);
  const busy = agent.attention === "error" ? t("externalAgents.coordinator.worker.error")
    : agent.attention === "working" ? t(agent.helping ? "externalAgents.coordinator.busy.workers" : "externalAgents.coordinator.busy.self") : undefined;
  const started = inHand.goal !== "" || rows.length + inHand.rows.length + formers.length + (inHand.archived ?? 0) > 0 || Boolean(inHand.unread ?? inHand.leftover ?? inHand.putAway);
  /** Says something to the coordinator as the person, shown in the conversation at once and taken back when it does not go. */
  const tell = async (text: string, about?: ExternalAgentSendRequest["about"]): Promise<Pick<CoordinatorAnswer, "failed" | "reason"> | undefined> => {
    // Its terminal would take the words as the answer to the prompt that is open there.
    if (agent.attention === "blocked") return { failed: "blocked" };
    const message = { id: Date.now(), text, at: new Date().toISOString(), after: steps.at(-1)?.index ?? -1, ...(about && "question" in about ? { question: about.question } : {}) };
    updateTerminalComposer(agent.id, (now) => ({ sent: [...now.sent, message] }));
    try {
      await inTurn(agent.id, () => onSendMessage(text, about && { about }));
    } catch (cause) {
      updateTerminalComposer(agent.id, (now) => ({ sent: now.sent.filter((each) => each.id !== message.id) }));
      return { failed: "send", ...(cause instanceof ApiError && cause.status === 409 ? { reason: cause.message } : {}) };
    }
  };
  const reply = (question: OverviewRow, answer: string): boolean => {
    if (agent.attention === "blocked") {
      updateCoordinatorAnswer(listOf, question, { failed: "blocked", reason: undefined });
      return false;
    }
    const draft = answers[question.name]?.draft ?? "";
    updateCoordinatorAnswer(listOf, question, { sent: answer, to: agent.id, arrived: undefined, draft: "", failed: undefined, reason: undefined });
    void tell(t("externalAgents.coordinator.answer", { question: question.name, answer }), { question: question.name, ...(inHand.writtenAt ? { writtenAt: inHand.writtenAt } : {}) })
      .then((failed) => {
        if (failed) updateCoordinatorAnswer(listOf, question, { sent: undefined, draft, ...failed });
        else coordinatorAnswerArrived(listOf, question.name);
        reread();
      });
    return true;
  };
  const inOverview = {
    overview: inHand, rows, formers, lead: agent.id, agents, space: listOf, spaceName, onReply: reply, onAct: act, looking: pictures !== undefined, onPicture: (all: PreviewImage[], at: number) => setPictures({ all, at }),
    onSay: async (text: string, about?: { leftover: true }) => {
      const failed = await tell(text, about);
      reread();
      return failed === undefined;
    },
    onOpen: (peer: ExternalAgentRecord) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); },
  };

  return (
    <div data-coordinator-page="" className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header ref={header} {...drag} className="flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b border-hairline px-4 @container @[920px]:h-14">
          <div className="flex min-w-0 items-center gap-3">
            {home && <SpaceBadge name={home.name} color={home.color} size="md" className="size-7 text-[14px]" />}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {nameField || <h1 dir="auto" className="truncate text-[15px] font-semibold leading-5 text-ink">{compactSidebarRowTitle(agent, null)}</h1>}
                {!agent.helping && <StatusMark mark={agentMark(agent)} size={13} label={busy && ""} />}
                {busy && <span data-coordinator-busy="" className={cn("shrink-0 text-[12px] leading-4 @min-[448px]:@max-[608px]:hidden", agent.attention === "error" ? "text-danger" : "text-ink-secondary")}>{busy}</span>}
              </div>
              <p dir="auto" className="truncate text-[12px] leading-4 text-ink-tertiary">{[agent.named && t("externalAgents.coordinator.name"), spaceName, agentBrandLabel(agent.program, agent.source)].filter(Boolean).join(" · ")}</p>
            </div>
            <button type="button" aria-haspopup="dialog" onClick={() => setRulesOpen(true)} className="ui-button ui-button-sm ms-1 shrink-0 gap-1.5 touch:h-11! @max-[448px]:hidden!">
              <ScrollText size={14} aria-hidden="true" />
              {t("externalAgents.coordinator.rules")}
            </button>
            {!isCoordinatorDown(agent) && <ModelButton ref={modelButton} name={modelName} switching={model.switching} open={modelOpen} onToggle={() => { model.forget(); setModelOpen(!modelOpen); }}
              className={cn("max-w-24 shrink-0 touch:h-11! @max-[448px]:hidden!", model.next ? "@[608px]:max-w-72" : "@[608px]:max-w-40")} />}
          </div>
          {controls([
            { key: "rules", label: t("externalAgents.coordinator.rules"), icon: <ScrollText aria-hidden="true" />, onSelect: () => setRulesOpen(true) },
            ...(isCoordinatorDown(agent) ? [] : [{ key: "model", label: t("model.simple.model"), subtitle: modelName, icon: <Cpu aria-hidden="true" />, onSelect: () => { model.forget(); setModelOpen(true); } }]),
          ])}
        </header>

        {modelOpen && <ModelMenu {...anchors} agent={agent} now={model.now} next={model.next} switching={model.switching} onPick={(choice, name) => void model.change(choice, name)} onClose={() => setModelOpen(false)} />}
        {!modelOpen && (model.failed || (model.switching && !modelButton.current?.offsetWidth)) && <ModelNote key={model.failed ?? ""} {...anchors} failed={Boolean(model.failed)} onClose={model.forget}>{model.failed ?? t("externalAgents.model.switching", { name: modelName })}{model.held && <button type="button" onClick={model.held} className="ui-button ui-button-sm mt-2 block">{t("externalAgents.model.changeAnyway")}</button>}</ModelNote>}
        {rulesOpen && <CoordinatorRules machine={externalAgentMachineName(agent)} onTell={tell} onClose={() => setRulesOpen(false)} />}
        {started && <div ref={stripRef} {...pointerUse} className="relative shrink-0 border-b border-hairline @[920px]:hidden">
          <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-full items-center gap-2 px-4 text-start text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.06] focus-visible:-outline-offset-2! motion-reduce:transition-none touch:h-11">
            <span dir="auto" className="min-w-0 flex-1 truncate tabular-nums">{(!open && (countsOf(rows, inHand) || inHand.goal)) || t("externalAgents.coordinator.overview")}</span>
            <ChevronDown size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          <div id={panelId} hidden={!open} className="popover-surface absolute inset-x-2 top-full z-20 mt-1 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-xl border border-hairline/50 bg-menu"><Overview within {...inOverview} /></div>
        </div>}
        <HandoverBar key={agent.id} lead={agent} />
        {limit && !isCoordinatorDown(agent) && <LimitBar limit={limit} onChange={() => { model.forget(); setModelOpen(true); }} />}

        {children}
      </div>
      {started && <aside {...pointerUse} aria-label={t("externalAgents.coordinator.overview")} className="hidden w-[480px] shrink-0 border-s border-hairline bg-panel @[920px]:block">
        <Overview className="h-full" {...inOverview} />
      </aside>}
      {pictures && <LazyAttachmentPreviewDialog image={pictures.all[pictures.at]!} images={pictures.all} initialIndex={pictures.at} onClose={() => setPictures(undefined)} />}
    </div>
  );
}
