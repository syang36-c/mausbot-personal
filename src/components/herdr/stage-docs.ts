import { useEffect, useState } from "react";
import type { WorkspaceDocItem } from "./HerdrDocumentViewer";

// The stage remounts for each space (App keys it by space), so its open files live here for the app's session.
let openDocsMemory: WorkspaceDocItem[] = [];
const activeDocByStage = new Map<string, string | null>();

/** The files open on the stage and the one shown, kept across a switch to another space and back. */
export function useStageDocs(stageKey: string) {
  const [openDocs, setOpenDocs] = useState<WorkspaceDocItem[]>(() => openDocsMemory);
  const [activeDocId, setActiveDocId] = useState<string | null>(() => activeDocByStage.get(stageKey) ?? null);
  useEffect(() => { openDocsMemory = openDocs; }, [openDocs]);
  useEffect(() => { activeDocByStage.set(stageKey, activeDocId); }, [stageKey, activeDocId]);
  return { openDocs, setOpenDocs, activeDocId, setActiveDocId };
}
