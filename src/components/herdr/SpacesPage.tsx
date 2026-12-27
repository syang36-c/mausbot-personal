import { useEffect } from "react";
import { AlertCircle, Menu, Plus } from "lucide-react";
import { StatusMark } from "@/components/StatusMark";
import { clearWorkspaceSelection, openWorkspaceSpace, useExternalAgentsStore, useSelectedWorkspaceSpaceId, useSidebarWorkspaceMode } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { NEW_SPACE_MENU, NO_SPACE } from "@/lib/workspace-place";
import { useStoreSelector } from "@/state/store-select";

/** A space just made can be missing from a list that was asked for before it. */
const SETTLE_MS = 1_000;

/** The main area while the space or terminal chosen for it is not there: goes on to a space there is, else says what one is for. */
export function SpacesPage({ onOpenDrawer }: { onOpenDrawer?: () => void }) {
  const { spaces, spacesRead, machines, loading, loadFailed, available } = useExternalAgentsStore();
  const error = useStoreSelector((s) => s.error);
  const inSpaces = useSidebarWorkspaceMode() === "workspace";
  const chosen = useSelectedWorkspaceSpaceId();
  const next = spaces[0]?.id;
  /** The spaces of a machine that is not connected are missing from the list, not gone. */
  const away = machines.find(({ name, state }) => chosen?.startsWith(`${name}/`) && state !== "connected")?.name;
  const settled = inSpaces ? spacesRead && !away : !loading && !loadFailed;
  useEffect(() => {
    if (!settled || (inSpaces && !next)) return;
    const timer = setTimeout(() => { if (inSpaces) openWorkspaceSpace(next!); else clearWorkspaceSelection(); }, chosen === NO_SPACE ? 0 : SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settled, inSpaces, next, chosen]);
  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-4 bg-app p-6 text-center">
      {onOpenDrawer && (
        <button type="button" aria-label={t("app.openBotList")} onClick={onOpenDrawer} className="absolute start-3 top-2 flex size-8 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink md:hidden">
          <Menu size={18} aria-hidden="true" />
        </button>
      )}
      {!settled || next || !inSpaces ? (
        <p role="status" className="flex items-center gap-2 text-[13px] leading-[18px] text-ink-tertiary">
          {loadFailed ? t("externalAgents.spaces.unread") : away ? t("externalAgents.spaces.away", { name: away }) : <><StatusMark mark="working" label="" />{t("externalAgents.spaces.opening")}</>}
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <h2 className="text-[16px] font-semibold leading-6 text-ink">{t("externalAgents.spaces.none")}</h2>
            <p className="max-w-[44ch] text-[13px] leading-[18px] text-ink-secondary">{t(available ? "externalAgents.spaces.about" : "externalAgents.spaces.unconnected")}</p>
          </div>
          {available && (
            <button type="button" aria-haspopup="menu" className="ui-button ui-button-primary gap-1.5"
              onClick={(e) => { const { left, bottom } = e.currentTarget.getBoundingClientRect(); window.dispatchEvent(new CustomEvent(NEW_SPACE_MENU, { detail: { x: left, y: bottom + 4 } })); }}>
              <Plus size={14} aria-hidden="true" />{t("externalAgents.herdr.newSpace")}
            </button>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="flex max-w-[60ch] items-start gap-2 text-[13px] leading-[18px] text-danger"><AlertCircle size={16} className="mt-px shrink-0" aria-hidden="true" /><span className="min-w-0 break-words text-start">{error}</span></p>
      )}
    </main>
  );
}
