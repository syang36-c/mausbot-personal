import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { compactSidebarRowTitle } from "@/lib/external-agents-store";
import { intlLocale, t } from "@/lib/i18n";
import type { OverviewAction, OverviewActionResult, OverviewItem, OverviewRow, OverviewTrouble } from "../../../shared/coordinator-overview";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

export const PRESSABLE = "transition-colors duration-[120ms] motion-reduce:transition-none hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:-outline-offset-2!";
export const QUIET_BUTTON = "ui-button ui-button-sm ui-button-ghost touch:min-h-11!";
export const SMALL_BUTTON = "ui-button ui-button-sm shrink-0 touch:min-h-11!";

/** What every part of a coordinator's overview needs to name its rows and to act on them. */
export interface Desk {
  /** The coordinator's `id`. */
  lead: string;
  space: string;
  /** Stands for a worker nobody named, with its terminal's title. */
  spaceName: string;
  agents: readonly ExternalAgentRecord[];
  items: readonly OverviewItem[];
  onOpen: (agent: ExternalAgentRecord) => void;
  /** Outlives the row it is used from, which is gone once that is done. */
  stopped: ReturnType<typeof useStopped>;
}

export const workerOf = (row: OverviewRow, { agents }: Desk) => agents.find(({ id }) => id === row.worker);
export const itemOf = (row: OverviewRow, { items }: Desk) => items.find(({ id }) => id === row.item);
export const nameOf = (row: OverviewRow, desk: Desk) => { const worker = workerOf(row, desk); return row.name || (worker ? compactSidebarRowTitle(worker, desk.spaceName) : ""); };

function troubleWord(trouble: OverviewTrouble): string {
  if (trouble === "restart") return t("externalAgents.coordinator.trouble.restart");
  if (trouble === "crash") return t("externalAgents.coordinator.trouble.crash");
  if (trouble === "ended") return t("externalAgents.coordinator.trouble.ended");
  if (trouble === "held") return t("externalAgents.coordinator.trouble.held");
  if (trouble === "error") return t("externalAgents.coordinator.worker.error");
  return trouble === "shell" ? t("externalAgents.coordinator.worker.shell") : t("externalAgents.coordinator.worker.nobody");
}
export const whyStopped = ({ trouble, note }: OverviewRow) => (trouble === "held" && note ? note : troubleWord(trouble!));

/** Resuming, putting away and handing out again, with what came of the last of them. */
export function useStopped({ onAct, onSay }: { onAct: (request: OverviewAction) => Promise<OverviewActionResult>; /** False when it did not go. */ onSay: (text: string, about?: { leftover: true }) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<string>();
  const run = async (act: () => Promise<string | undefined>) => {
    setBusy(true);
    setFailure(undefined);
    try { setFailure(await act()); } catch (error) { setFailure(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };
  const act = (request: OverviewAction) => run(async () => {
    const { failed = [], untold } = await onAct(request);
    return [
      failed.length > 0 && t("externalAgents.coordinator.resumeFailed", { count: failed.length, reason: [...new Set(failed.map(({ reason }) => reason))].join(" ") }),
      untold && t("externalAgents.coordinator.untold"),
    ].filter(Boolean).join(" ") || undefined;
  });
  const say = (text: string, about?: { leftover: true }) => run(async () => (await onSay(text, about) ? undefined : t("externalAgents.coordinator.untold")));
  return { busy, failure, act, say };
}

const goneOf = (rows: readonly OverviewRow[]) => rows.flatMap(({ gone = [] }) => gone);
const resumableOf = (rows: readonly OverviewRow[]) => rows.flatMap(({ resumable = [] }) => resumable);

/** What can be done next about things that stopped for one reason. */
export function StoppedButtons({ rows, desk, onLook }: { rows: readonly OverviewRow[]; desk: Desk; onLook?: () => void }) {
  const { busy, act, say } = desk.stopped, resumable = rows.filter((row) => row.resumable), worker = rows.length === 1 ? workerOf(rows[0]!, desk) : undefined;
  const lost = rows.filter((row) => !row.resumable && !row.worker && row.trouble !== "held"), gone = goneOf(rows);
  const names = new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(lost.map((row) => nameOf(row, desk)));
  return (
    <>
      {resumable.length > 0 && <button type="button" disabled={busy} title={t("externalAgents.coordinator.resume.hint")} onClick={() => void act({ action: "resume", gone: resumableOf(resumable) })} className={SMALL_BUTTON}>
        {busy ? t("externalAgents.coordinator.working") : rows.length > 1 ? t("externalAgents.coordinator.resume.all", { count: resumable.length }) : t("externalAgents.coordinator.resume")}
      </button>}
      {resumable.length === 0 && lost.length > 0 && <button type="button" disabled={busy} onClick={() => void say(t("externalAgents.coordinator.handOut.message", { names }))} className={SMALL_BUTTON}>{t("externalAgents.coordinator.handOut")}</button>}
      {worker && <button type="button" onClick={() => desk.onOpen(worker)} className={SMALL_BUTTON}>{t("externalAgents.coordinator.lookTerminal")}</button>}
      {onLook && <button type="button" data-opens="" onClick={onLook} className={SMALL_BUTTON}>{t("externalAgents.coordinator.oneByOne")}</button>}
      {gone.length > 0 && <button type="button" disabled={busy} title={t("externalAgents.coordinator.putAway.hint")} onClick={() => void act({ action: "putAway", gone })} className={QUIET_BUTTON}>{t("externalAgents.coordinator.putAway")}</button>}
    </>
  );
}

/** Things that stopped for one reason, said once, with what can be done about them. */
export function StoppedCard({ rows, desk, onLook }: { rows: readonly OverviewRow[]; desk: Desk; onLook: () => void }) {
  const first = rows[0]!, only = rows.length === 1, trouble = first.trouble!, worker = only ? workerOf(first, desk) : undefined, opener = only ? `job:${first.key}` : `stopped:${trouble}`;
  const gone = goneOf(rows).length, unrecorded = gone - resumableOf(rows).length;
  const kept = gone > 0 && (unrecorded === 0 ? t("externalAgents.coordinator.talks.all") : unrecorded === gone ? t("externalAgents.coordinator.talks.none") : t("externalAgents.coordinator.talks.some", { count: unrecorded }));
  const why = only ? whyStopped(first) : t("externalAgents.coordinator.trouble.many", { count: rows.length, reason: troubleWord(trouble) });
  return (
    <li data-stopped={trouble} data-opener={opener} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl bg-ink/[0.05] px-2.5 py-2">
      <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0 flex-[1_1_180px] text-[13px] leading-[18px] text-ink">
        {only && <button type="button" data-opens="" dir="auto" title={nameOf(first, desk)} onClick={onLook} className={cn("-mx-1 block max-w-full truncate rounded-md px-1 text-start font-medium touch:min-h-11", PRESSABLE)}>{nameOf(first, desk)}</button>}
        <p dir="auto" className={cn("break-words", only && "line-clamp-3 text-[12px] leading-4 text-ink-secondary")}>{[why, kept].filter(Boolean).join(" · ")}</p>
        {worker?.statusMessage && trouble === "error" && <p dir="auto" className="line-clamp-2 break-words text-[12px] leading-4 text-ink-tertiary">{worker.statusMessage}</p>}
      </div>
      <div className="ms-auto flex flex-wrap items-center gap-1.5"><StoppedButtons rows={rows} desk={desk} {...(only ? {} : { onLook })} /></div>
    </li>
  );
}
