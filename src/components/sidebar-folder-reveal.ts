import { useEffect, useRef } from "react";
import { setSidebarFolderCollapsed } from "@/lib/sidebar-preferences";
import type { AppState } from "@/state/store";

let handledReveal = 0;

export function useOpenCurrentFolder(botId: string, currentThreadId: string | null, folderId: string | undefined, reveal: AppState["revealThread"], openOnMount: boolean): void {
  const shown = useRef(openOnMount ? null : `${currentThreadId}\n${folderId}`);
  useEffect(() => {
    const place = `${currentThreadId}\n${folderId}`;
    const moved = place !== shown.current;
    shown.current = place;
    const jumped = reveal !== null && reveal.threadId === currentThreadId && reveal.nonce > handledReveal;
    if (jumped) handledReveal = reveal.nonce;
    if (currentThreadId && folderId && (moved || jumped)) setSidebarFolderCollapsed(botId, folderId, false);
  }, [botId, currentThreadId, folderId, reveal]);
}

export function forgetHandledRevealForTests(): void {
  handledReveal = 0;
}
