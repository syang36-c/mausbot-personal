import { AppWindow, BookOpen, Blocks, FolderOpen, FolderTree, Globe, Hamburger, Rocket, Sparkles, UsersRound, Zap } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { useAppTriggers } from "@/lib/app-triggers";
import { automationsFrom, hasUnseenProblemRun } from "@/lib/automations";
import { cn } from "@/lib/cn";
import { useCloudFilesReady } from "@/lib/cloud-files";
import { openAgentAtelier } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { closeInbox } from "@/state/inbox";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useFeature } from "@/lib/use-feature";
import { SIDEBAR_INLINE, useMediaQuery } from "@/lib/use-media-query";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { useSidebarToolsLayout, type SidebarDensity } from "@/lib/sidebar-preferences";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { useKbAllowed } from "./kb/KbEntry";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { TodoEntry } from "./todos/TodoEntry";
import { CardsEntry } from "./cards/CardsEntry";
import { UpdateIndicator } from "./UpdateIndicator";


function NavRow({
  id,
  label,
  icon,
  active = false,
  attention = false,
  iconsOnly,
  desktop,
  rail = false,
  tourId,
  onClick,
}: {
  id: string;
  label: string;
  icon: (active: boolean) => ReactNode;
  active?: boolean;
  attention?: boolean;
  iconsOnly: boolean;
  desktop: boolean;
  rail?: boolean;
  tourId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-tour={tourId}
      data-sidebar-nav={id}
      onClick={onClick}
      aria-label={iconsOnly ? label : undefined}
      title={iconsOnly || desktop ? label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center rounded-xl transition-colors",
        rail ? "size-9 shrink-0 justify-center" : iconsOnly ? "mx-auto size-[46px] shrink-0 justify-center" : "w-full min-h-9 gap-2.5 px-3 py-1.5 text-left",
        desktop ? active ? "bg-ink/[0.06] font-medium text-ink" : "text-ink-secondary hover:bg-ink/[0.04] hover:text-ink"
          : active ? "bg-raised text-ink" : "text-ink hover:bg-ink/[0.06]",
      )}
    >
      {icon(active)}
      {desktop && active && <span aria-hidden className="absolute start-0 h-4 w-0.5 rounded-full bg-accent" />}
      {!iconsOnly && <span className={desktop ? "flex-1 truncate text-[13px] leading-5" : "flex-1 truncate text-[14px] leading-5"}>{label}</span>}
      {attention && (
        <span
          data-testid="routines-attention"
          className={cn("size-2 shrink-0 rounded-full bg-success", iconsOnly && (rail ? "absolute right-1 top-1" : "absolute right-2 top-2"))}
        />
      )}
    </button>
  );
}

export function SidebarAppsButton() {
  const pluginsOpen = useStoreSelector((state) => state.pluginsOpen);
  const dispatch = useStoreDispatch();
  const label = t("sidebar.nav.apps");
  return (
    <button
      type="button"
      data-tour="nav-apps"
      data-sidebar-nav="apps"
      onClick={() => dispatch({ type: "togglePlugins", open: true })}
      aria-label={label}
      title={label}
      aria-pressed={pluginsOpen}
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors",
        pluginsOpen ? "bg-raised text-accent" : "text-ink-secondary hover:bg-raised/50 hover:text-ink",
      )}
    >
      <Blocks size={16} />
    </button>
  );
}

/** An unseen failed run of an automation the Automations page lists (opening the automation, or leaving that page, marks it seen), or an app trigger in trouble. */
export function useAutomationsNeedYou(): boolean {
  const { routines, webhooks, routineRuns, bots } = useStoreSelector((state) => ({ routines: state.routines, webhooks: state.webhooks, routineRuns: state.routineRuns, bots: state.bots }), sameFields);
  const appTriggers = useAppTriggers();
  const routinesOnly = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true;
  const unseenProblem = useMemo(() => hasUnseenProblemRun(automationsFrom({
    routines, webhooks: routinesOnly ? [] : webhooks, appTriggers: appTriggers.triggers, runs: routineRuns, bots,
  })), [routines, webhooks, appTriggers.triggers, routineRuns, bots, routinesOnly]);
  return unseenProblem || appTriggers.triggers.some((trigger) => trigger.enabled && trigger.problem);
}

export function showAgentAtelier(activeView: string, dispatch: ReturnType<typeof useStoreDispatch>): void {
  if (activeView !== "chat") dispatch({ type: "showChat" });
  closeInbox();
  openAgentAtelier();
}

export function SidebarBottomButtons() {
  return (
    <div data-sidebar-bottom-buttons="" className="flex shrink-0 items-center gap-0.5">
      <SidebarAppsButton />
      <UpdateIndicator />
    </div>
  );
}

export function SidebarFooterNav({
  density,
  rail = false,
  collapsed = false,
  onToggleCollapsed,
}: {
  density: SidebarDensity;
  rail?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const { activeView, pluginsOpen, hasTeam, webPanelId } = useStoreSelector((state) => ({ activeView: state.activeView, pluginsOpen: state.pluginsOpen, hasTeam: Boolean(state.config?.team), webPanelId: state.webPanelId }), sameFields);
  const dispatch = useStoreDispatch();
  const advanced = useAdvancedMode();
  const desktop = useMediaQuery(SIDEBAR_INLINE) && advanced;
  const scroll = desktop && "max-h-[min(30dvh,240px)] overflow-y-auto overscroll-contain [scrollbar-width:thin] [&>button]:shrink-0";
  const webPanels = useWebPanels();
  const skillBurger = useFeature("skillBurger");
  const iconsOnly = density === "icons";
  const toolsLayout = useSidebarToolsLayout();
  const toolbar = advanced && !iconsOnly && toolsLayout === "toolbar";
  const presentation = { iconsOnly: iconsOnly || toolbar, desktop };
  // 16 in rows, toolbars and 36px buttons; the avatars-only column's 46px buttons keep 20.
  const iconSize = iconsOnly && !rail ? 20 : 16;
  const tone = (active: boolean) => (active ? "text-accent" : "text-ink-secondary");
  const automationsNeedYou = useAutomationsNeedYou();
  const automationsRow = <NavRow
    id="automations"
    label={t("sidebar.nav.automations")}
    tourId="nav-automations"
    {...presentation}
    active={activeView === "routines"}
    attention={automationsNeedYou}
    icon={(active) => <Zap size={iconSize} className={tone(active)} />}
    onClick={() => dispatch({ type: "showRoutines", view: "list" })}
  />;
  const filesRow = useCloudFilesReady() && <NavRow
    id="files"
    label={t("sidebar.nav.files")}
    {...presentation}
    rail={rail}
    active={activeView === "files"}
    icon={(active) => <FolderOpen size={iconSize} className={tone(active)} />}
    onClick={() => dispatch({ type: "showFiles" })}
  />;
  const kbAllowed = useKbAllowed();
  // Advanced has it among the top icons.
  const kbRow = (!advanced || iconsOnly) && kbAllowed && <NavRow
    id="kb"
    label={t("sidebar.nav.kb")}
    {...presentation}
    rail={rail}
    active={activeView === "kb"}
    icon={(active) => <BookOpen size={iconSize} className={tone(active)} />}
    onClick={() => dispatch({ type: "showKb" })}
  />;
  if (!advanced && !iconsOnly) return null;
  const appsRow = iconsOnly && <NavRow
    id="apps"
    label={t("sidebar.nav.apps")}
    tourId="nav-apps"
    {...presentation}
    rail={rail}
    active={pluginsOpen}
    icon={(active) => <Blocks size={iconSize} className={tone(active)} />}
    onClick={() => dispatch({ type: "togglePlugins", open: true })}
  />;
  if (rail) return <nav data-tour="tools" aria-label={t("sidebar.tools")} className="flex flex-col items-center gap-0.5"><TodoEntry className="flex size-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-ink/[0.04] hover:text-ink" iconSize={16} /><CardsEntry className="flex size-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-ink/[0.04] hover:text-ink" iconSize={16} />{appsRow}</nav>;

  const rows = (
    <>
      {automationsRow}
      <NavRow
        id="skills"
        label={t("sidebar.nav.skills")}
        {...presentation}
        active={activeView === "skills"}
        icon={(active) => <Sparkles size={iconSize} className={tone(active)} />}
        onClick={() => dispatch({ type: "showSkills" })}
      />
      {appsRow}
      {(advanced || iconsOnly) && (
        <NavRow
          id="team-map"
          label={t("sidebar.nav.teamMap")}
          tourId="team-tools"
          {...presentation}
          active={activeView === "team-map"}
          icon={(active) => <UsersRound size={iconSize} className={tone(active)} />}
          onClick={() => dispatch({ type: "showTeamMap" })}
        />
      )}
      {filesRow}
      {kbRow}
      <NavRow
        id="published-apps"
        label={t("sidebar.nav.publishedApps")}
        {...presentation}
        active={activeView === "published-apps"}
        icon={(active) => <Rocket size={iconSize} className={tone(active)} />}
        onClick={() => dispatch({ type: "showPublishedApps" })}
      />
      {skillBurger && (
        <NavRow
          id="skill-burgers"
          label={t("skillBurger.list.title")}
          {...presentation}
          active={activeView === "skill-burgers"}
          icon={(active) => <Hamburger size={iconSize} className={tone(active)} />}
          onClick={() => dispatch({ type: "showSkillBurgers" })}
        />
      )}
      {hasTeam && (
        <NavRow
          id="team-files"
          label={t("sidebar.nav.teamFiles")}
          {...presentation}
          active={activeView === "team-files"}
          icon={(active) => <FolderTree size={iconSize} className={tone(active)} />}
          onClick={() => dispatch({ type: "showTeamFiles" })}
        />
      )}
      {advanced && webPanels.map((panel) => (
        <NavRow
          key={panel.id}
          id={`web-panel-${panel.id}`}
          label={panel.name}
          {...presentation}
          active={activeView === "web-panel" && webPanelId === panel.id}
          icon={(active) => (panel.page ? <AppWindow size={iconSize} className={tone(active)} /> : <Globe size={iconSize} className={tone(active)} />)}
          onClick={() => dispatch({ type: "showWebPanel", id: panel.id })}
        />
      ))}
    </>
  );

  if (iconsOnly) {
    if (collapsed) return null;
    return <nav data-tour="tools" aria-label={t("sidebar.tools")} className={cn("flex flex-col items-center gap-1", scroll)}>{rows}</nav>;
  }
  return (
    <div data-tour="tools">
      <SidebarSectionHeader
        name={t("sidebar.tools")}
        collapsed={collapsed}
        alert={collapsed && automationsNeedYou}
        onToggle={onToggleCollapsed}
        reorderable={false}
        dragging={false}
      />
      {!collapsed && <nav aria-label={t("sidebar.tools")} className={cn(toolbar ? "flex flex-row flex-wrap gap-1" : "flex flex-col gap-0.5", scroll)}>{rows}</nav>}
    </div>
  );
}
