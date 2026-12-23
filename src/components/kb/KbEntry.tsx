import { BookOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isOwnerOrAdmin, type SessionState } from "@/lib/session";
import { readSharedSessionState } from "@/lib/shared-session";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** The knowledge base is for the desktop app's owner or admin. */
export function useKbAllowed(): boolean {
  const [session, setSession] = useState<SessionState | null>(null);
  useEffect(() => {
    let active = true;
    void readSharedSessionState().then((state) => { if (active) setSession(state); });
    return () => { active = false; };
  }, []);
  return Boolean(window.ogb) && isOwnerOrAdmin(session);
}

/** The knowledge base as one of the sidebar's top icons, in the look `className` gives it. */
export function KbEntry({ className, iconSize, onOpened }: { className: string; iconSize: number; onOpened?: () => void }) {
  const dispatch = useStoreDispatch();
  const open = useStoreSelector((state) => state.activeView === "kb");
  if (!useKbAllowed()) return null;
  const label = t("sidebar.nav.kb");
  return (
    <button type="button" data-sidebar-kb aria-label={label} title={label} aria-current={open ? "page" : undefined}
      onClick={() => { dispatch({ type: open ? "showChat" : "showKb" }); if (!open) onOpened?.(); }}
      className={cn(className, open && "bg-ink/[0.08] text-ink")}>
      <BookOpen size={iconSize} aria-hidden="true" />
    </button>
  );
}
