export type EditState = {
  text: string;
  hash: string;
  draft: string;
  /** The draft that was set aside when the other version was loaded. */
  savedDraft: string | null;
  conflict: { current: string; currentHash: string } | null;
};
export type EditAction =
  | { type: "edit"; draft: string }
  | { type: "saved"; text: string; hash: string }
  | { type: "conflict"; current: string; currentHash: string }
  | { type: "reloadFromConflict" }
  | { type: "overwrite" };

export function editReducer(state: EditState, action: EditAction): EditState {
  switch (action.type) {
    case "edit": return { ...state, draft: action.draft };
    // The draft stays: what was typed while the save was in flight is not the saved text.
    case "saved": return { text: action.text, hash: action.hash, draft: state.draft, savedDraft: null, conflict: null };
    case "conflict": return { ...state, conflict: { current: action.current, currentHash: action.currentHash } };
    case "reloadFromConflict":
      return state.conflict
        ? { text: state.conflict.current, draft: state.conflict.current, hash: state.conflict.currentHash, savedDraft: state.draft, conflict: null }
        : state;
    case "overwrite": return state.conflict ? { ...state, hash: state.conflict.currentHash, conflict: null } : state;
  }
}

/** An image link from the document at `docPath` to `assetPath`, both relative to the knowledge base root. */
export function assetMarkdown(docPath: string, assetPath: string): string {
  const from = docPath.split("/").slice(0, -1);
  const to = assetPath.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1;
  return `![](${[...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/")})`;
}
