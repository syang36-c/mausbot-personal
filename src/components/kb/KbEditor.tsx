import { useEffect, useReducer, useRef, useState } from "react";
import { EditorView, minimalSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { t } from "@/lib/i18n";
import { saveKbDoc, uploadKbAsset, type KbDoc, type KbPage } from "@/lib/kb";
import { assetMarkdown, editReducer } from "@/lib/kb-edit";
import { ApiError } from "@/state/api";
import { ConflictNotice } from "../bot-settings/MemorySection";
import { KbMarkdown } from "./KbMarkdown";
import { CONTROL } from "./KbTable";

const image = (files: FileList | undefined) => [...(files ?? [])].find((file) => file.type.startsWith("image/"));

/** Source on the left, the page as it reads on the right. Nothing is saved until Save is pressed. */
export function KbEditor({ path, doc, pages, onSaved }: { path: string; doc: KbDoc; pages: readonly KbPage[]; onSaved: (doc: KbDoc) => void }) {
  const [state, dispatch] = useReducer(editReducer, { text: doc.text, hash: doc.hash, draft: doc.text, savedDraft: null, conflict: null });
  const [saving, setSaving] = useState(false);
  // After a failed commit the file on disk already holds the text; a retry is checked against that.
  const [uncommitted, setUncommitted] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    const editor = new EditorView({
      doc: doc.text,
      parent: host.current!,
      extensions: [
        minimalSetup, markdown(), EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": path, "aria-multiline": "true" }),
        EditorView.updateListener.of((update) => { if (update.docChanged) dispatch({ type: "edit", draft: update.state.doc.toString() }); }),
        EditorView.domEventHandlers({
          paste: (event) => attach(event, image(event.clipboardData?.files)),
          drop: (event) => attach(event, image(event.dataTransfer?.files)),
        }),
      ],
    });
    const attach = (event: Event, file: File | undefined) => {
      if (!file) return false;
      event.preventDefault();
      void uploadKbAsset(file).then(({ path: asset }) => editor.dispatch(editor.state.replaceSelection(assetMarkdown(pathRef.current, asset)))).catch((error) => setFailed(String(error?.message ?? error)));
      return true;
    };
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
    // The editor is made once for the page it opened; a later draft arrives through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== state.draft) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: state.draft } });
  }, [state.draft]);

  const save = async (expectedHash: string) => {
    setSaving(true);
    setFailed(null);
    try {
      const saved = await saveKbDoc(path, state.draft, uncommitted ?? expectedHash);
      setUncommitted(null);
      dispatch({ type: "saved", text: saved.text, hash: saved.hash });
      onSaved(saved);
    } catch (error) {
      const body = error instanceof ApiError ? error.body : undefined;
      if (error instanceof ApiError && error.status === 409 && typeof body?.current === "string" && typeof body.currentHash === "string") { setUncommitted(null); dispatch({ type: "conflict", current: body.current, currentHash: body.currentHash }); }
      else if (body?.code === "commit-failed" && typeof body.currentHash === "string") setUncommitted(body.currentHash);
      else setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button type="button" data-kb-editor-save disabled={saving || (state.draft === state.text && uncommitted === null)} onClick={() => void save(state.hash)} className={`${CONTROL} hover:bg-raised`}>{t("memory.save")}</button>
        {uncommitted !== null && <span className="text-[13px] text-ink-secondary">{t("kb.edit.uncommitted")}</span>}
        {failed && <span className="text-[13px] text-danger">{failed}</span>}
      </div>
      {state.conflict && (
        <ConflictNotice botName="AI" busy={saving} onReload={() => dispatch({ type: "reloadFromConflict" })}
          onOverwrite={() => { const { currentHash } = state.conflict!; dispatch({ type: "overwrite" }); void save(currentHash); }} />
      )}
      <div className="flex min-h-[280px] gap-4">
        <div ref={host} className="min-w-0 flex-1 overflow-auto rounded-lg border border-hairline/50 bg-inset font-mono text-[13px]" />
        <div data-kb-editor-preview className="min-w-0 flex-1 overflow-auto">
          <KbMarkdown path={path} text={state.draft} pages={pages} onOpen={() => {}} />
        </div>
      </div>
      {state.savedDraft !== null && (
        <div>
          <div className="mb-1 text-[12px] text-ink-secondary">{t("memory.unsavedDraft")}</div>
          <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap rounded-lg border border-hairline/40 bg-inset p-3 font-mono text-[12px] text-ink">{state.savedDraft}</pre>
        </div>
      )}
    </div>
  );
}
