// One knowledge base as the app holds it: its single store, through which every write is queued (page saves, the
// nightly tidy, accepted proposals and undo alike), and the state the app keeps for it, kept apart from any other base.
import { createKbHeat } from "./kb-heat.ts";
import { kbGit } from "./kb-git.ts";
import { createKbIndex } from "./kb-index.ts";
import { createKbReview, kbStateFile } from "./kb-review.ts";
import { createKbStore } from "./kb-store.ts";

export function openKb(dataDir: string, root: string) {
  const store = createKbStore(root);
  const index = createKbIndex(store);
  return {
    root,
    store,
    index,
    heat: createKbHeat({ file: kbStateFile(dataDir, root, "kb-heat") }),
    review: createKbReview({ file: kbStateFile(dataDir, root, "kb-review"), store, git: kbGit(root), index }),
  };
}

export type KbOpened = ReturnType<typeof openKb>;
