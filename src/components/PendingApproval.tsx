import { memo, useState, type ReactNode } from "react";
import { useStoreDispatch } from "@/state/store-select";
import { changeApprovalDecision, useApprovalDecision, type ApprovalDecision } from "@/state/approval-decisions";
import { openBotSettings } from "./bot-panel/panel-link";
import { ChevronDown, Monitor, Send, ShieldCheck, TriangleAlert } from "lucide-react";
import { useStopping } from "@/lib/stop-turn";
import { api, type Bot, type Message } from "@/state/store";
import { cn } from "@/lib/cn";
import { t, tFromServer } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { SkillRequestPreview } from "@/components/SkillRequestPreview";
import { SkillBatchPreview } from "@/components/SkillBatchPreview";
import { deletionWords, titledCard, titledCardAction, toolLabel } from "./ApprovalCard";
import { ASK_BUTTON_SHAPE, ASK_DARK_PRIMARY, ASK_QUIET_ANSWER, ASK_QUIET_BUTTON, ASK_SECONDARY_BUTTON, AskDetail, AskHeader, AskKickerRow, askPrimary, type Asker } from "./AskCard";
import { approvalDetailText, grantLabel, outboundSummary } from "@/lib/approval-summary";
import { reviewedSkillSha256 } from "../../shared/skill-request";
import { awaitsScriptApproval } from "../../shared/routine-request";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { useInboxOrigin } from "./InboxLine";
import { yourComputerAsk } from "@/lib/your-computer";
import { computerAskWords } from "@/lib/computer-ask";
import { NOTES_CHANGED_HELP_URL, openExternalLink } from "@/lib/app-links";
import { LearnMore } from "./SettingsPrimitives";
import { DESKTOP_DOWNLOAD_URL } from "../../shared/computer-ask";

interface ApprovalLabels {
  [tool: string]: LocaleKey;
}

export interface Pending {
  message: Message;
  requestId: string;
  tool: string;
  allowKey?: string;
  allowSession?: boolean;
  commandAllowlist?: { command: string; cwd: string; providerInstanceId: string };
  detail: string;
  held?: string;
  heldCode?: string;
}

/** Security: the persisted payload is the marker; provider-authored tool names can collide with ours. */
export function isRoutineApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.routineRequest);
}

export function isSkillApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.skillRequest || pending.message.card?.skillBatch);
}

export function isProfileApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.profileRequest);
}

export function pendingApprovals(messages: Message[]): Pending[] {
  return messages
    // A routine card left open from before Triggers v2 can't be confirmed: trigger changes apply on their own. A bot's
    // routine script waits on its card for the person.
    .filter((m) => m.kind === "options" && m.card?.requestId && m.card.tool && !m.card.answered && !m.card.dismissed && !m.card.expired)
    .filter((m) => !m.card!.routineRequest || awaitsScriptApproval(m.card!.routineRequest))
    .map((m) => ({
      message: m,
      requestId: m.card!.requestId!,
      tool: m.card!.tool!,
      allowKey: m.card!.allowKey,
      allowSession: m.card!.allowSession,
      commandAllowlist: m.card!.commandAllowlist,
      detail: approvalDetailText(m.card!),
      held: m.card!.held,
      heldCode: m.card!.heldCode,
    }));
}

export function spokenApprovalPrompt(pending: Pending, requester: string): string {
  const turnOn = computerAskWords(pending.message.card, requester);
  if (turnOn) return `${turnOn.line}. ${turnOn.reason}`;
  const ask = yourComputerAsk(pending.message.card, requester);
  if (ask) return `${requester}: ${ask.line}`;
  const card = pending.message.card;
  if (card && titledCard(card)) return t("approval.voice.titled", {
    requester,
    title: card.title,
    allow: titledCardAction(card),
    cancel: t("approval.action.cancel"),
  });
  const isSkillRequest = isSkillApproval(pending);
  const isProfileRequest = isProfileApproval(pending);
  if (isSkillRequest) {
    const updating = pending.message.card?.skillRequest?.action === "update";
    const title = pending.message.card?.title.trim() || t(
      updating ? "approval.voice.defaultUpdateSkill" : "approval.voice.defaultEnableSkill",
    );
    return t("approval.voice.skill", {
      requester,
      title: `${title}${/[.!?]$/.test(title) ? "" : "."}`,
      action: t(updating ? "approval.voice.actionUpdate" : "approval.voice.actionEnable"),
    });
  }
  if (isProfileRequest) {
    const title = pending.message.card?.title.trim() || t("approval.voice.defaultUpdateProfile");
    return t("approval.voice.profile", { requester, title });
  }
  return t("approval.voice.command", { requester, tool: toolLabel(pending.tool), detail: card ? approvalDetailText(card) : pending.detail });
}

function label(pending: Pending): string {
  const card = pending.message.card;
  if (card && titledCard(card)) return card.title;
  if (isSkillApproval(pending)) {
    return pending.message.card?.skillRequest?.action === "update"
      ? t("approval.label.updateSkill")
      : t("approval.label.enableSkill");
  }
  if (isProfileApproval(pending)) {
    return t("approval.label.confirmProfileChange");
  }
  const nice: ApprovalLabels = {
    Bash: "approval.label.commandRequested",
    shell: "approval.label.commandRequested",
    Read: "approval.label.fileReadRequested",
    Write: "approval.label.fileChangeRequested",
    Edit: "approval.label.fileChangeRequested",
    edit: "approval.label.fileChangeRequested",
  };
  const key = nice[pending.tool];
  return key ? t(key) : t("approval.label.requested");
}

const COMMAND_TOOLS = new Set(["Bash", "shell"]);

function isDurable(pending: Pending): boolean {
  const card = pending.message.card;
  return isSkillApproval(pending) || isProfileApproval(pending) ||
    titledCard(card) || Boolean(card?.modelRequest);
}

/** What will happen, in plain words; the command shown whole when it is what will run, and everything the card holds
 * behind Details. */
function approvalWords(pending: Pending, botName?: string): { line: string; summary?: string; inline?: string; note?: string; detail: string } {
  const card = pending.message.card;
  const outbound = card ? outboundSummary(card) : undefined;
  const turnOn = computerAskWords(card, botName ?? t("approval.someone"));
  if (turnOn) return { line: turnOn.line, summary: turnOn.why ?? turnOn.reason, ...(turnOn.why ? { note: turnOn.reason } : {}), detail: "" };
  const ask = yourComputerAsk(card, botName ?? t("approval.someone"));
  const detail = (pending.commandAllowlist?.command ?? (card ? approvalDetailText(card) : pending.detail)).trim();
  if (outbound) return { line: outbound.headline, ...(outbound.summary ? { summary: outbound.summary } : {}), detail };
  if (ask) return { line: ask.line, summary: ask.detail, detail: "" };
  if (card?.mcpRequest || card?.lendingLift) return { line: card.title, inline: detail, detail };
  if (isDurable(pending)) return { line: label(pending), detail };
  const action = COMMAND_TOOLS.has(pending.tool) ? t("approval.tool.runCommand") : toolLabel(pending.tool);
  return { line: botName ? t("approval.card.namedWantsTo", { name: botName, action }) : label(pending), summary: card?.reviewReason, inline: card?.reviewCommand ?? detail, detail };
}

/** An inbox's copy names the conversation it was asked in, as the way back there. */
function CopyHeader({ message, asker, line }: { message: Message; asker: Asker; line: string }) {
  return <AskHeader asker={asker} line={line} origin={useInboxOrigin(message)} />;
}

interface PanelProps {
  pending: Pending;
  count: number;
  index: number;
  botName?: string;
  /** The bot that asks, whose face leads the card. */
  asker?: Asker;
  actions?: ReactNode;
  more?: ReactNode;
  locale?: string;
  threadId?: string;
  composer?: { bot?: Bot; onCancelTurn: () => void };
}

export const PendingApprovalPanel = memo(function PendingApprovalPanel(props: PanelProps) {
  const { pending, composer, threadId } = props;
  const stopping = useStopping(threadId ?? "");
  if (composer && threadId) return (
    <PendingApprovalActions key={pending.requestId} pending={pending} threadId={threadId} {...composer} stopping={stopping}
      part={pending.message.inbox ? "primary" : undefined}
      render={(actions, more, error) => <ApprovalBody {...props} actions={actions} more={more} error={error} />} />
  );
  return <ApprovalBody {...props} />;
});

function ApprovalBody({ pending, count, index, botName, asker, actions, more, threadId, composer, error }: PanelProps & { error?: string }) {
  const [open, setOpen] = useState(false);
  const outbound = pending.message.card ? outboundSummary(pending.message.card) : undefined;
  const appTool = outbound && pending.allowKey?.startsWith("app-tool:") ? pending.allowKey.slice("app-tool:".length) : undefined;
  const heldNote = outbound?.opaque && pending.heldCode === "approval.held.outbound"
    ? t("approval.opaqueCode")
    : tFromServer(pending.heldCode, pending.held);
  const deletion = composer && deletionWords(pending.message.card);
  const { line, summary, inline, note, detail } = deletion ? { ...deletion, inline: undefined, detail: "" } : approvalWords(pending, botName ?? asker?.name);
  const detailsId = `approval-details-${pending.requestId}`;
  const hidden = detail && detail !== inline ? detail : "";
  const skill = pending.message.card?.skillRequest;
  const batch = pending.message.card?.skillBatch;
  const placeCard = Boolean(pending.message.card?.computerAsk);
  const details = (hidden || skill || batch || more) && (
    <div id={detailsId} hidden={!open} className="mt-3 space-y-2">
      {hidden && (
        <pre tabIndex={0} aria-label={t("approval.aria.reviewDetails")}
          className={cn(!composer && "max-h-40 overflow-auto", "whitespace-pre-wrap break-words rounded-xl bg-ink/[0.045] px-3 py-2 font-mono text-[12px] leading-[18px] text-ink-secondary")}>
          {hidden}
        </pre>
      )}
      {skill && <SkillRequestPreview request={skill} />}
      {batch && <SkillBatchPreview batch={batch} threadId={threadId} interactive />}
      {more}
    </div>
  );
  return (
    <div
      role="region"
      aria-label={
        isSkillApproval(pending)
          ? t("approval.aria.pendingSkill")
          : isRoutineApproval(pending)
            ? t("approval.aria.pendingRoutine")
            : isProfileApproval(pending)
              ? t("approval.aria.pendingProfile")
              : t("approval.aria.pending")
      }
      data-ask-card="approval" data-look="approval-card" data-shell={placeCard ? "kicker" : undefined}
      className={cn(placeCard ? "px-4 pb-4 pt-3.5" : "px-4 pb-3.5 pt-3", composer && "flex max-h-[45dvh] flex-col")}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-2" aria-live="polite">
        <div className="min-w-0 flex-1">
          {!placeCard && !pending.message.card?.yourComputer && <h3 data-approval-title className="mb-1 text-[14px] font-medium leading-5 text-ink">{t("approval.required")}</h3>}
          {placeCard ? <AskKickerRow kicker={{ icon: <Monitor />, label: line }} /> : asker ? pending.message.inbox?.origin ? <CopyHeader message={pending.message} asker={asker} line={line} /> : <AskHeader asker={asker} line={line} /> : (
            <div className="flex items-center gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
              <ShieldCheck size={15} className="shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{line}</span>
            </div>
          )}
        </div>
        {count > 1 && (
          <span className="shrink-0 rounded-full bg-ink/[0.06] px-2 text-[12px] leading-5 tabular-nums text-ink-secondary">
            {t("approval.position", { index: index + 1, count })}
          </span>
        )}
        {details && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            aria-label={open ? t("approval.applied.hideDetails") : t("approval.applied.details")}
            title={open ? t("approval.applied.hideDetails") : t("approval.applied.details")}
            onClick={() => setOpen((value) => !value)}
            className={cn(ASK_QUIET_BUTTON, "-me-2 w-7 px-0")}
          >
            <ChevronDown size={16} aria-hidden="true" className={cn("motion-safe:transition-transform", open && "rotate-180")} />
          </button>
        )}
      </div>
      <div className={composer ? "min-h-0 overflow-y-auto overscroll-contain" : "contents"}>
        {summary && <p dir="auto" className={cn("whitespace-pre-wrap break-words text-[15px] leading-[22px] text-ink", placeCard ? "mt-2 font-semibold" : "mt-1.5 font-medium")}>{summary}</p>}
        {pending.message.card?.lendingLift?.memoryToken && (
          <p className="mt-2 break-words text-[13px] leading-[18px] text-ink-secondary">
            {t("approval.lendingLift.why")}{" "}
            <LearnMore onClick={() => void openExternalLink(NOTES_CHANGED_HELP_URL)} />
          </p>
        )}
        {inline && <AskDetail text={inline} scrollable={Boolean(composer)} mono label={t("approval.aria.reviewDetails")} />}
        {note && <p dir="auto" data-computer-ask-reason className="mt-1 break-words text-[13px] leading-[18px] text-ink-secondary">{note}</p>}
        {heldNote && (outbound ? (
          <p className="mt-2 flex items-center gap-1.5 text-[13px] leading-[18px] text-warning">
            <Send size={13} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 break-words" title={appTool ? undefined : heldNote}>{appTool
              ? t(outbound.opaque ? "approval.alwaysCode" : "approval.alwaysFile", { tool: appTool })
              : t("approval.compact.maySend")}</span>
          </p>
        ) : (
          <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-[18px] text-warning">
            <TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{heldNote}</span>
          </p>
        ))}
        {composer && details}
      </div>
      {error && <p role="alert" className="mt-2 max-h-16 shrink-0 overflow-y-auto break-words text-[13px] text-danger">{error}</p>}
      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>
      {!composer && details}
    </div>
  );
}

export function PendingApprovalActions({
  pending,
  threadId,
  bot,
  onCancelTurn,
  part,
  tag,
  render,
  stopping,
}: {
  pending: Pending;
  threadId: string;
  bot?: Bot;
  onCancelTurn: () => void;
  part?: "primary" | "more";
  /** Marks each answer for the surface that shows it, as data-<tag>-action. */
  tag?: string;
  stopping?: boolean;
  render?: (actions: ReactNode, more?: ReactNode, error?: string) => ReactNode;
}) {
  const dispatch = useStoreDispatch();
  const ownerOrAdmin = useOwnerOrAdmin();
  const isRoutineRequest = isRoutineApproval(pending);
  const isSkillRequest = isSkillApproval(pending);
  const isProfileRequest = isProfileApproval(pending);
  const titled = titledCard(pending.message.card);
  const durableRequest = isRoutineRequest || isSkillRequest || isProfileRequest || titled;
  const canRememberCommand = ownerOrAdmin === true && !durableRequest && !pending.allowKey && Boolean(pending.commandAllowlist);
  const reviewedSha256 = pending.message.card?.skillRequest
    ? reviewedSkillSha256(pending.message.card.skillRequest)
    : undefined;
  const batch = pending.message.card?.skillBatch;
  const batchReviewed = batch ? Object.fromEntries(batch.items.filter((item) => item.status === "pending").flatMap((item) => {
    const sha256 = reviewedSkillSha256(item);
    return sha256 ? [[item.stagedId, sha256]] : [];
  })) : undefined;
  const state = useApprovalDecision(threadId, pending.requestId);
  const change = (previous: ApprovalDecision | undefined, next: ApprovalDecision | undefined) =>
    changeApprovalDecision(threadId, pending.requestId, previous, next);
  const clicked = state?.status === "sending" ? state.button : undefined;
  const sending = Boolean(clicked || stopping);
  const busy = (button: string) => Boolean(render && clicked === button);
  const error = state?.status === "failed" ? state.error : undefined;
  const inlineError = error && <p role="alert" className="w-full break-words text-[13px] text-danger">{error}</p>;
  const tool = pending.allowKey && grantLabel(pending.allowKey);
  const refresh = async (previous: ApprovalDecision, grant: NonNullable<ApprovalDecision["grant"]>) => {
    const checking = { status: "checking", grant } as const;
    if (!change(previous, checking)) return;
    try {
      const { messages } = await api<{ messages: Message[] }>(`/api/threads/${encodeURIComponent(threadId)}/messages?around=${encodeURIComponent(pending.message.id)}&limit=1`);
      const message = messages.find(m => m.id === pending.message.id && m.card?.requestId === pending.requestId);
      if (!message?.card) throw new Error(t("approval.statusUnknown"));
      if (message.card.answered || message.card.expired || message.card.dismissed) {
        dispatch({ type: "messagePatched", threadId, message });
        dispatch({ type: "forkPanelMessage", threadId, message, patch: true });
      } else change(checking, { status: "pending", grant });
    } catch (cause) {
      change(checking, { status: "unknown", grant, error: cause instanceof Error ? cause.message : String(cause) });
    }
  };
  const decide = (behavior: "allow" | "deny", always = false, rememberCommand = false) => {
    if (sending) return;
    const submitting: ApprovalDecision = state?.status === "pending"
      ? { status: "sending", button: "retry", grant: state.grant }
      : { status: "sending", button: always || rememberCommand ? "always" : behavior };
    if (!change(state, submitting)) return;
    dispatch({
      type: "decideRequest",
      threadId,
      requestId: pending.requestId,
      behavior,
      message: behavior === "deny" ? "Denied by the user." : undefined,
      reviewedSha256: behavior === "allow" ? reviewedSha256 : undefined,
      reviewedSha256ByStage: behavior === "allow" ? batchReviewed : undefined,
      skillDecisions: batch && behavior === "allow"
        ? Object.fromEntries(batch.items.filter((item) => item.status === "pending").map((item) => [item.stagedId, "allow"]))
        : undefined,
      alwaysAllow: always && bot && pending.allowKey ? { botId: bot.id, key: pending.allowKey } : undefined,
      always: always && !pending.allowKey && pending.allowSession ? true : undefined,
      rememberCommand: rememberCommand || undefined,
      onError: () => change(submitting, undefined),
      onDecisionFailure: (message, saved) => {
        const grant = submitting.grant ?? (saved && bot && tool ? { botId: bot.id, name: bot.name, tool } : undefined);
        if (grant) return refresh(submitting, grant);
        change(submitting, { status: "failed", error: always && pending.allowKey ? t("approval.grantFailed", { error: message }) : message });
      },
    });
  };

  const deletion = render && pending.message.card?.teamSetupRequest?.deletion;
  const allow = askPrimary(bot?.color);
  const marked = (action: string) => (tag ? { [`data-${tag}-action`]: action } : {});
  const showPrimary = part !== "more";
  const showMore = part !== "primary";
  const turnOn = computerAskWords(pending.message.card, bot?.name ?? t("approval.someone"));
  if (turnOn) {
    if (!showPrimary) return null;
    const choices = (
      <>
        {turnOn.getApp && (
          <a key="get" {...marked("get-app")} href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer" className={ASK_SECONDARY_BUTTON}>{turnOn.getApp}</a>
        )}
        <button key="deny" {...marked("deny")} type="button" onClick={() => decide("deny")} disabled={sending} className={turnOn.turnOn ? ASK_SECONDARY_BUTTON : ASK_QUIET_ANSWER}>
          {busy("deny") ? t("approval.submitting") : t("computerAsk.action.notNow")}
        </button>
        {turnOn.turnOn && (
          <button key="allow" {...marked("allow")} type="button" onClick={() => decide("allow")} disabled={sending} aria-busy={clicked === "allow" || undefined} className={ASK_DARK_PRIMARY}>{busy("allow") ? t("approval.submitting") : turnOn.turnOn}</button>
        )}
      </>
    );
    return render ? render(choices, null, error) : <>{inlineError}{choices}</>;
  }
  const appGrant = Boolean(pending.message.card?.outboundRequest && pending.allowKey?.startsWith("app-tool:"));
  const sessionLabel = [t("approval.action.allowSession"), pending.message.card?.sessionRules].filter(Boolean).join(" · ");
  if (state?.grant) {
    if (!showPrimary) return null;
    const { grant } = state;
    const checking = state.status === "checking";
    const unknown = state.status === "unknown";
    const reason = unknown ? state.error : "";
    const warning = [t("approval.grantSaved", { name: grant.name, tool: grant.tool }), reason].filter(Boolean).join(" ");
    const choices = <>
      <button type="button" className={ASK_QUIET_ANSWER} onClick={() => openBotSettings(dispatch, "access", { botId: grant.botId, page: "always" })}>{t("approval.viewPermissions")}</button>
      <button type="button" disabled={sending || checking} aria-busy={sending || checking} {...allow}
        onClick={unknown ? () => refresh(state, grant) : () => decide("allow")}>
        {checking ? t("approval.checking") : unknown ? t("approval.checkStatus") : clicked ? t("approval.submitting") : t("approval.retryDecision")}
      </button>
    </>;
    return render ? render(choices, null, warning) : <><p role="alert" className="w-full break-words text-[13px] text-danger">{warning}</p>{choices}</>;
  }
  const alwaysLabel = bot && tool && (render || appGrant || pending.allowKey?.startsWith("provider-tool:"))
    ? t("approval.action.alwaysAllowForBot", { name: bot.name, tool })
    : t("approval.action.alwaysAllow");
  const always = durableRequest || (appGrant && !ownerOrAdmin) ? null
    : bot && tool
      ? { label: alwaysLabel, hint: t("approval.action.stopAsking", { name: bot.name, key: tool }), run: () => decide("allow", true) }
      : canRememberCommand && pending.commandAllowlist
        ? { label: t("approval.action.alwaysAllowCommand"), hint: t("approval.action.alwaysAllowCommandHint", { cwd: pending.commandAllowlist.cwd }), run: () => decide("allow", false, true) }
        : !pending.allowKey && pending.allowSession
          // Nothing is saved for this one: it lasts while the AI's session does, and the button says so.
          ? { label: sessionLabel, hint: t("approval.action.alwaysAllowSessionHint"), run: () => decide("allow", true) }
          : null;
  const more = showMore && !durableRequest ? [
    <button key="cancel" type="button" onClick={onCancelTurn} disabled={sending} className={ASK_QUIET_ANSWER}>
      {stopping ? t("approval.submitting") : t("approval.action.cancelTurn")}
    </button>,
  ] : [];
  const primary = showPrimary ? [
    always && (
      <button
        key="always"
        type="button"
        onClick={always.run}
        disabled={sending}
        aria-busy={busy("always") || undefined}
        aria-label={busy("always") ? t("approval.submitting") : always.label}
        title={always.hint}
        className={cn(ASK_QUIET_ANSWER, "max-w-full [overflow-wrap:anywhere]")}
      >
        {busy("always") ? t("approval.submitting") : always.label}
      </button>
    ),
    <button
      key="deny"
      {...marked("deny")}
      type="button"
      onClick={() => decide("deny")}
      disabled={sending}
      aria-busy={busy("deny") || undefined}
      autoFocus={titled}
      className={ASK_SECONDARY_BUTTON}
    >
      {busy("deny") ? t("approval.submitting") : pending.message.card?.lendingLift ? pending.message.card.options[1] : isRoutineRequest || isProfileRequest || titled ? t("approval.action.cancel") : t("approval.action.deny")}
    </button>,
    <button
      key="allow"
      {...marked("allow")}
      type="button"
      onClick={() => decide("allow")}
      disabled={sending || (batch ? batch.items.some((item) => item.status === "pending" && !reviewedSkillSha256(item)) : isSkillRequest && !reviewedSha256)}
      aria-busy={clicked === "allow" || undefined}
      className={deletion ? cn(ASK_BUTTON_SHAPE, "bg-danger text-danger-ink hover:brightness-110 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-focus") : allow.className}
      style={deletion ? undefined : allow.style}
    >
      {busy("allow") ? t("approval.submitting") : deletion ? t("approval.permanentDelete") : titled && pending.message.card ? titledCardAction(pending.message.card) : batch ? t("approval.action.confirm") : isSkillRequest
        ? pending.message.card?.skillRequest?.action === "update"
          ? t("approval.action.update")
          : t("approval.action.enable")
        : isRoutineRequest || isProfileRequest
          ? t("approval.action.confirm")
          : t("approval.action.allowOnce")}
    </button>,
  ].filter(Boolean) : [];
  if (render) return render(primary, more.length ? more : null, error);
  if (part === "primary") return <>{inlineError}{primary}</>;
  if (part === "more") return more.length ? <div className="flex flex-wrap items-center gap-2">{more}</div> : null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {inlineError}
      {more}
      {primary}
    </div>
  );
}
