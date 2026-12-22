import { BookOpen } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

import { t } from "@/lib/i18n";
import { isOwnerOrAdmin, type SessionState } from "@/lib/session";
import { readSharedSessionState } from "@/lib/shared-session";
import { useStoreDispatch } from "@/state/store-select";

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

/** The knowledge base in Advanced's chat header, folded to its icon where Routines beside it is (styles.css). */
export function KbHeaderButton({ style }: { style?: CSSProperties }) {
  const dispatch = useStoreDispatch();
  if (!useKbAllowed()) return null;
  const label = t("sidebar.nav.kb");
  return (
    <button type="button" data-kb-header aria-label={label} title={label} onClick={() => dispatch({ type: "showKb" })} className="ui-pill relative h-8 shrink-0" style={style}>
      <BookOpen size={14} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
