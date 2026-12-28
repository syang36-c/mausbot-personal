import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import { navigateThreadMenu } from "@/components/BotProjects";
import { KeyboardMenu } from "@/components/herdr/KeyboardMenu";
import { effortName } from "@/components/herdr/ModelDialog";
import { MENU_GUTTER, MENU_LABEL, MENU_NOTE, MENU_ROW, MENU_SEPARATOR, MENU_SHEET } from "@/components/menu-recipe";
import { anchoredMenuPosition } from "@/components/SidebarPopoverMenu";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useTerminalModels } from "@/lib/use-terminal-models";
import { api } from "@/state/api";
import { externalAgentMachineName, type ExternalAgentRecord, type TerminalModel, type TerminalModelChoice, type TerminalModelResult } from "../../../shared/external-agents";

/** What a terminal's AI runs on, as the server tells it: `unknown` when nothing on record does. */
export interface ModelInUse { name?: string; effort?: string; unknown?: boolean }

/** Changes what an open terminal's AI runs on. The pick shows at once, until the server tells what it runs on, and is taken back
 * when the change fails. `read` is undefined until the server has told once. */
export function useModelSwitch(agent: ExternalAgentRecord, read: ModelInUse | undefined) {
  const [picked, setPicked] = useState<ModelInUse>();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [held, setHeld] = useState<() => void>();
  useEffect(() => setPicked(undefined), [read?.name, read?.effort, read?.unknown, agent.turn, agent.nextModel?.model, agent.nextModel?.effort]);
  const told = picked ?? read;
  const standard = useTerminalModels(externalAgentMachineName(agent), told && !told.name && !told.unknown ? agent.program : undefined)?.default;
  const now: ModelInUse = { ...told, ...(standard ? { name: standard.label, effort: told?.effort ?? standard.effort } : {}) };
  const label = now.name ?? t(!told ? "externalAgents.model.reading" : told.unknown ? "externalAgents.model.unknown" : "externalAgents.model.default");
  /** What it changes to once its turn is over. */
  const next = switching || !agent.nextModel ? undefined : { name: agent.nextModel.name ?? now.name, effort: agent.nextModel.effort };
  const change = async (choice: TerminalModelChoice, name?: string, force?: true) => {
    setPicked({ ...(name ? { name } : now), effort: choice.effort });
    setFailed(undefined);
    setHeld(undefined);
    setSwitching(true);
    try {
      const { holdsWords } = await api<TerminalModelResult>(`/api/external-agents/${encodeURIComponent(agent.id)}/model`, { method: "POST", body: JSON.stringify({ ...choice, force }) });
      if (holdsWords) {
        setPicked(undefined);
        setFailed(t("externalAgents.model.holdsWords"));
        setHeld(() => () => void change(choice, name, true));
      }
    } catch (cause) {
      setPicked(undefined);
      setFailed(cause instanceof Error ? cause.message : String(cause));
    }
    setSwitching(false);
  };
  return { now, next, label, switching, failed, held, change, forget: () => { setFailed(undefined); setHeld(undefined); } };
}

export function ModelButton({ name, switching, open, onToggle, ref, className }: {
  name: string; switching: boolean; open: boolean; onToggle: () => void; ref: RefObject<HTMLButtonElement | null>; className?: string;
}) {
  return (
    <button ref={ref} type="button" aria-haspopup="menu" aria-expanded={open} aria-busy={switching || undefined} aria-label={`${t("model.simple.model")} · ${name}`} onClick={onToggle} className={cn("ui-button ui-button-sm gap-1", className)}>
      <span dir="auto" className="truncate">{name}</span>
      {switching ? <LoaderCircle size={12} aria-hidden="true" className="shrink-0 animate-spin text-ink-tertiary motion-reduce:animate-none" /> : <ChevronDown size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary" />}
    </button>
  );
}

/** Under the model's button, or at the end of its header while that is too narrow to show the button. */
function useUnder(button: RefObject<HTMLElement | null>, header: RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const sheet = ref.current!, own = button.current?.getBoundingClientRect();
      const anchor = own?.width ? own : header.current!.getBoundingClientRect();
      sheet.style.maxHeight = `${window.innerHeight - anchor.bottom - 14}px`;
      const at = anchoredMenuPosition(anchor, { width: sheet.offsetWidth, height: sheet.offsetHeight }, { width: window.innerWidth, height: window.innerHeight },
        getComputedStyle(sheet).direction === "rtl", own?.width ? "start" : "end");
      sheet.style.left = `${at.left}px`;
      sheet.style.top = `${anchor.bottom + 6}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [button, header]);
  return ref;
}

type Anchors = { button: RefObject<HTMLButtonElement | null>; header: RefObject<HTMLElement | null>; onClose: () => void };

/** Words about a change where its button is: why it failed, or that it goes on while no button shows it. */
export function ModelNote({ button, header, failed, onClose, children }: Anchors & { failed: boolean; children: ReactNode }) {
  const ref = useUnder(button, header);
  usePopoverDismiss(failed, ref, onClose);
  return createPortal(
    <div ref={ref} role={failed ? "alert" : "status"} className={cn(MENU_SHEET, "fixed z-50 w-max max-w-[min(280px,calc(100vw-16px))] break-words px-3 py-2 text-[13px] leading-[18px]", failed ? "text-danger" : "text-ink-secondary")}>{children}</div>,
    document.body,
  );
}

export function ModelMenu({ agent, now: current, next, switching, button, header, onPick, onClose }: Anchors & {
  agent: ExternalAgentRecord; now: ModelInUse; next?: ModelInUse; switching: boolean; onPick: (choice: TerminalModelChoice, name?: string) => void;
}) {
  const models = useTerminalModels(externalAgentMachineName(agent), agent.program)?.models, now = next ?? current;
  const inUse = models?.find(({ label }) => label === now.name);
  const [olderOpen, setOlderOpen] = useState(false);
  const ref = useUnder(button, header);
  usePopoverDismiss(true, { current: { contains: (target) => [ref.current, button.current].some((each) => each?.contains(target as Node)) } }, onClose);
  useEffect(() => {
    const rows = ref.current!;
    (rows.querySelector<HTMLElement>('[aria-checked="true"]') ?? rows.querySelector<HTMLElement>('[role^="menuitem"]') ?? rows.querySelector<HTMLElement>('[role="menu"]'))!.focus({ preventScroll: true });
  }, [models, ref]);

  const wait = switching ? t("externalAgents.model.switching", { name: now.name ?? "" })
    : agent.attention === "blocked" ? t("externalAgents.model.blocked") : undefined;
  const older = models?.filter((each) => each.older) ?? [], showOlder = olderOpen || Boolean(inUse?.older);
  const efforts = inUse ? inUse.efforts : [...new Set(models?.flatMap((each) => each.efforts))];
  const row = (key: string, label: string, checked: boolean, choice: TerminalModelChoice, name?: string) => (
    <button key={key} type="button" role="menuitemradio" aria-checked={checked} aria-disabled={Boolean(wait) || undefined}
      onClick={() => { if (wait) return; onClose(); if (!checked || next) onPick(choice, name); }} className={cn(MENU_ROW, wait && "cursor-default opacity-50 hover:bg-transparent")}>
      <span className={MENU_GUTTER}>{checked && <Check size={14} aria-hidden="true" />}</span>
      <span dir="auto" className="min-w-0 truncate">{label}</span>
    </button>
  );
  const modelRow = ({ id, label, efforts }: TerminalModel) => row(id, label, label === now.name, { model: id, ...(now.effort && efforts.includes(now.effort) ? { effort: now.effort } : {}) }, label);

  return createPortal(
    <div ref={ref} className={cn(MENU_SHEET, "fixed z-50 w-60 overflow-y-auto overscroll-contain")}>
      <KeyboardMenu aria-label={t("model.simple.model")} tabIndex={-1} className="flex flex-col outline-none" onKeyDown={(event) => {
        if (event.key !== "Tab") { navigateThreadMenu(event); return; }
        event.preventDefault();
        onClose();
      }}>
        {wait && <p role="status" className={cn(MENU_NOTE, "text-ink-secondary")}>{wait}</p>}
        {next && !wait && <p role="status" className={cn(MENU_NOTE, "text-ink-secondary")}>{t("externalAgents.model.next", { name: [next.name, next.effort && effortName(next.effort)].filter(Boolean).join(" · ") })}</p>}
        {!models && <p className={MENU_NOTE}>{t("externalAgents.model.reading")}</p>}
        {models && !models.length && <p className={MENU_NOTE}>{t("externalAgents.model.unreadHere")}</p>}
        {models?.filter((each) => !each.older).map(modelRow)}
        {older.length > 0 && <button type="button" role="menuitem" aria-expanded={showOlder} onClick={() => setOlderOpen(!showOlder)} className={cn(MENU_ROW, "text-ink-secondary")}>
          <span className={MENU_GUTTER}><ChevronRight size={14} aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", showOlder ? "rotate-90" : "rtl:-scale-x-100")} /></span>
          {t("externalAgents.model.older")}
        </button>}
        {showOlder && older.map(modelRow)}
        {efforts.length > 0 && <>
          <div role="separator" className={MENU_SEPARATOR} />
          <div className={MENU_LABEL}>{t("model.effort.label")}</div>
          {efforts.map((effort) => row(effort, effortName(effort), effort === now.effort, { effort }))}
        </>}
        <div role="separator" className={MENU_SEPARATOR} />
        <p className={MENU_NOTE}>{t(agent.program === "antigravity" ? "externalAgents.model.noteAgy" : "externalAgents.model.note")}</p>
      </KeyboardMenu>
    </div>,
    document.body,
  );
}
