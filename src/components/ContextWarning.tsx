import { useId, useRef, useState } from "react";
import { Gauge } from "lucide-react";

import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { MENU_SHEET } from "./menu-recipe";
import { pendingTabId } from "./thread-tabs";
import { cn } from "@/lib/cn";
import { canCompactConversation, CONTEXT_WARNING_PERCENT, roomContextWarnings, threadContextWarning } from "@/lib/context-warning";
import { t } from "@/lib/i18n";
import { formatTokens } from "@/lib/usage";
import { api, type Bot, type Group, type Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";

const pill = "flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-[13px] text-ink";
const calmPill = "flex items-center gap-1.5 rounded-full border border-hairline/40 bg-raised/50 px-2.5 py-1 text-[13px] text-ink-secondary";
const action = "rounded-full px-1.5 font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline";

export function useContextAction() {
  const dispatch = useStoreDispatch();
  const [pending, setPending] = useState(false);
  const run = (path: string, body: unknown) => {
    if (pending) return;
    setPending(true);
    void api(path, { method: "POST", body: JSON.stringify(body) })
      .catch((cause) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }))
      .finally(() => setPending(false));
  };
  return { pending, run };
}

export function ThreadContextWarningView({ name, tokens, window, percent, busy, pending, onCompact, disabled, desktopAdvanced }: {
  name: string; tokens: number; window?: number; percent?: number; busy: boolean; pending: boolean; onCompact?: () => void; disabled?: boolean; desktopAdvanced?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  usePopoverDismiss(open, root, () => {
    setOpen(false);
    trigger.current?.focus();
  });
  const danger = percent !== undefined && percent >= CONTEXT_WARNING_PERCENT;
  const reading = window !== undefined && percent !== undefined
    ? t("chat.usage.contextOfWindow", { tokens: formatTokens(tokens), percent: String(percent), window: formatTokens(window) })
    : t("chat.usage.context", { tokens: formatTokens(tokens) });
  const hint = percent === undefined ? undefined : t("contextWarning.threadHint", { name, percent });
  const compact = onCompact && (
    <button type="button" className={action} disabled={busy || pending || disabled} onClick={onCompact}
      title={busy ? t("contextWarning.busy") : undefined}>
      {pending ? t("contextWarning.compacting") : t("contextWarning.compactNow")}
    </button>
  );
  const full = (
    <span role="status" data-testid="context-warning" className={danger ? pill : calmPill} title={hint}>
      <Gauge size={13} className={cn("shrink-0", danger ? "text-warning" : "text-ink-tertiary")} aria-hidden="true" />
      <span className="tabular-nums">{reading}</span>
      {compact}
    </span>
  );
  if (!desktopAdvanced) return full;
  return (
    <div ref={root} data-header-context className="relative">
      {full}
      <button type="button" ref={trigger} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={reading} title={hint}
        className="hidden h-8 rounded-full border border-warning/40 bg-warning/10 px-1.5 text-xs tabular-nums text-ink" onClick={() => setOpen(!open)}>
        {percent}%
      </button>
      {open && <div id={id} className={MENU_SHEET + " absolute start-1/2 top-full z-50 mt-1.5 w-48 -translate-x-1/2 items-start text-[13px] text-ink rtl:translate-x-1/2"}>
        <span role="status" className="px-1.5 py-1 tabular-nums">{reading}</span>
        {compact}
      </div>}
    </div>
  );
}

export function ThreadContextWarning({ bot, messages, desktopAdvanced }: { bot: Bot; messages: readonly Message[]; desktopAdvanced?: boolean }) {
  const usage = bot.tasks?.find((task) => task.threadId === bot.threadId)?.usage;
  const reading = threadContextWarning(usage, messages);
  const { pending, run } = useContextAction();
  if (!reading) return null;
  return (
    <ThreadContextWarningView key={bot.threadId} desktopAdvanced={desktopAdvanced} name={bot.name} tokens={reading.tokens} window={reading.window} percent={reading.percent}
      busy={Boolean(bot.busy)} pending={pending}
      disabled={desktopAdvanced && !canCompactConversation({ busy: bot.busy, switchingTo: pendingTabId(bot) }, messages)}
      onCompact={desktopAdvanced && bot.yourAccess === "view" ? undefined : () => run(`/api/bots/${bot.id}/compact`, { threadId: bot.threadId })} />
  );
}

export function RoomContextBadge({ tokens }: { tokens: string }) {
  return (
    <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border border-app bg-warning"
      role="img" aria-label={t("contextWarning.short", { tokens })} />
  );
}

export function RoomContextWarningsView({ warnings, pendingBotId, onCompact }: {
  warnings: ReturnType<typeof roomContextWarnings>;
  pendingBotId: string | null;
  onCompact: (botId: string) => void;
}) {
  if (!warnings.length) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="room-context-warnings">
      {warnings.map(({ bot, tokens, requested }) => (
        <p key={bot.id} role="status" className={cn(pill, "w-fit")}>
          <Gauge size={13} className="shrink-0 text-warning" aria-hidden="true" />
          <span>{t("contextWarning.room", { name: bot.name, tokens: formatTokens(tokens) })}</span>
          {requested
            ? <span className="text-ink-secondary">{t("contextWarning.roomRequested")}</span>
            : <button type="button" className={action} disabled={pendingBotId === bot.id} onClick={() => onCompact(bot.id)}
              title={t("contextWarning.roomHint")}>
              {pendingBotId === bot.id ? t("contextWarning.compacting") : t("contextWarning.compactNow")}
            </button>}
        </p>
      ))}
    </div>
  );
}

export function RoomContextWarnings({ group, members }: { group: Group; members: readonly Bot[] }) {
  const warnings = roomContextWarnings(group, members);
  const { pending, run } = useContextAction();
  const [target, setTarget] = useState<string | null>(null);
  if (!warnings.length) return null;
  return (
    <div className="w-full px-5 pb-1">
      <RoomContextWarningsView warnings={warnings} pendingBotId={pending ? target : null} onCompact={(botId) => {
        setTarget(botId);
        run(`/api/groups/${group.id}/members/${botId}/compact`, {});
      }} />
    </div>
  );
}
