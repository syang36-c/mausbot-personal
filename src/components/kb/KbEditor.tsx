import { useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Compartment, Transaction } from "@codemirror/state";
import { EditorView, minimalSetup } from "codemirror";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { saveKbDoc, uploadKbAsset, type KbDoc, type KbPage } from "@/lib/kb";
import { assetMarkdown, editReducer } from "@/lib/kb-edit";
import { docTitle } from "@/lib/kb-markdown";
import { ApiError } from "@/state/api";
import { ConflictNotice } from "../bot-settings/MemorySection";
import { Segmented } from "../SettingsPrimitives";
import { KbMarkdown } from "./KbMarkdown";
import { livePreview } from "./kb-live-preview";
import { kbMarkdown } from "./kb-syntax";

const MODE_KEY = "kb.editorMode";
type Mode = "split" | "live";
const storedMode = (): Mode => (localStorage.getItem(MODE_KEY) === "live" ? "live" : "split");

const images = (files: FileList | undefined) => [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
let uploads = 0;

/** An unsaved draft of a page that was left, with the text and hash it was written over. */
export type KbDraft = { text: string; hash: string; draft: string };
// CodeMirror keeps "\n" only: a page from a Windows editor compares by the same line ends, and its hash still guards the save.
const lf = (text: string) => text.replaceAll("\r\n", "\n");

/** Source on the left, the page as it reads on the right. Nothing is saved until Save is pressed; leaving with a draft hands it to `onLeave`. */
export function KbEditor({ path, doc, pages, resume, onSaved, onDone, onLeave, onDropFiles }: { path: string; doc: KbDoc; pages: readonly KbPage[]; resume?: KbDraft; onSaved: (doc: KbDoc) => void; onDone: () => void; onLeave: (draft: KbDraft | null) => void; onDropFiles: (files: File[]) => void }) {
  const [state, dispatch] = useReducer(editReducer, null, () => ({ ...(resume ?? { text: lf(doc.text), hash: doc.hash, draft: lf(doc.text) }), savedDraft: null, conflict: null }));
  // What is unsaved when the editor goes, read at that moment; Done editing lets it go on purpose.
  const pending = useRef(new Map<string, Promise<boolean>>());
  const left = useRef({ state, done: false, onLeave });
  left.current = { ...left.current, state, onLeave };
  useEffect(() => () => {
    const { state: last, done, onLeave: leave } = left.current;
    if (done) return;
    let draft = last.draft;
    for (const mark of pending.current.keys()) draft = draft.replaceAll(mark, "");
    leave(draft !== last.text ? { text: last.text, hash: last.hash, draft } : null);
  }, []);
  const done = () => { left.current.done = true; onDone(); };
  const previewDraft = useDeferredValue(state.draft);
  // Drawn from the deferred draft only: a keystroke's urgent render reuses the last preview instead of parsing it again.
  const preview = useMemo(() => <KbMarkdown path={path} text={previewDraft} pages={pages} onOpen={() => {}} title={docTitle(path, previewDraft)} preview />, [path, previewDraft, pages]);
  const [saving, setSaving] = useState(false);
  // After a failed commit the file on disk already holds the text; a retry is checked against that.
  const [uncommitted, setUncommitted] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(storedMode);
  const modeSlot = useRef(new Compartment());
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  const dropFiles = useRef(onDropFiles);
  dropFiles.current = onDropFiles;

  useEffect(() => {
    const finished = new Set<string>();
    const editor = new EditorView({
      doc: state.draft,
      parent: host.current!,
      extensions: [
        minimalSetup, kbMarkdown, modeSlot.current.of(mode === "live" ? livePreview : []), EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": path, "aria-multiline": "true" }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          let draft = update.state.doc.toString();
          if (draft.includes("kb-uploading-")) for (const mark of finished) draft = draft.replaceAll(mark, "");
          dispatch({ type: "edit", draft });
        }),
        EditorView.domEventHandlers({
          paste: (event) => attach(event, images(event.clipboardData?.files)),
          // A file that is not an image is not text for the page: it is taken here and handed to the ingest.
          drop: (event) => {
            const others = [...(event.dataTransfer?.files ?? [])].filter((file) => !file.type.startsWith("image/"));
            const attached = attach(event, images(event.dataTransfer?.files));
            if (others.length === 0) return attached;
            event.preventDefault();
            dropFiles.current(others);
            return true;
          },
        }),
      ],
    });
    // Each picture holds its place in the text from the moment it is dropped; its upload fills that place, or takes it
    // away on failure, wherever the cursor has gone since. A place the person deleted meanwhile stays deleted.
    const attach = (event: Event, files: File[]) => {
      if (!files.length) return false;
      event.preventDefault();
      const marks = files.map(() => `![…](kb-uploading-${++uploads})`);
      editor.dispatch(editor.state.replaceSelection(marks.join("\n")));
      files.forEach((file, i) => {
        const mark = marks[i]!;
        const fill = (text: string) => {
          if (view.current !== editor) return;
          const draft = editor.state.doc.toString();
          if (!draft.includes(mark)) return;
          const changes = [];
          for (let at = draft.indexOf(mark); at >= 0; at = draft.indexOf(mark, at + mark.length)) {
            changes.push({ from: at, to: at + mark.length });
          }
          const remove = editor.state.update({ changes, annotations: Transaction.addToHistory.of(false) });
          if (!text) return editor.dispatch(remove);
          const insert = changes.map(({ from }) => ({ from: remove.changes.mapPos(from), insert: text }));
          editor.dispatch([remove, remove.state.update({ changes: insert, userEvent: "input.paste" })]);
        };
        pending.current.set(mark, uploadKbAsset(file).then(({ path: asset }) => {
          fill(assetMarkdown(pathRef.current, asset));
          return true;
        }, (error) => {
          if (view.current !== editor || !editor.state.doc.toString().includes(mark)) return true;
          fill("");
          setFailed(String(error?.message ?? error));
          return false;
        }).finally(() => {
          pending.current.delete(mark);
          finished.add(mark);
        }));
      });
      return true;
    };
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
    // The editor is made once for the page it opened; a later draft arrives through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
    view.current?.dispatch({ effects: modeSlot.current.reconfigure(mode === "live" ? livePreview : []) });
  }, [mode]);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== state.draft) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: state.draft } });
  }, [state.draft]);

  const save = async (expectedHash: string) => {
    setSaving(true);
    setFailed(null);
    try {
      const editor = view.current;
      if (!editor) return;
      for (;;) {
        const draft = editor.state.doc.toString();
        const uploads = [...pending.current].filter(([mark]) => draft.includes(mark));
        if (!uploads.length) break;
        if (!(await Promise.all(uploads.map(([, upload]) => upload))).every(Boolean) || view.current !== editor) return;
      }
      const saved = await saveKbDoc(path, editor.state.doc.toString(), uncommitted ?? expectedHash);
      setUncommitted(null);
      dispatch({ type: "saved", text: lf(saved.text), hash: saved.hash });
      onSaved(saved);
    } catch (error) {
      const body = error instanceof ApiError ? error.body : undefined;
      if (error instanceof ApiError && error.status === 409 && typeof body?.current === "string" && typeof body.currentHash === "string") { setUncommitted(null); dispatch({ type: "conflict", current: lf(body.current), currentHash: body.currentHash }); }
      else if (body?.code === "commit-failed" && typeof body.currentHash === "string") setUncommitted(body.currentHash);
      else setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div data-kb-editor-toolbar className="flex flex-wrap items-center gap-2">
        <button type="button" data-kb-editor-save disabled={saving || (state.draft === state.text && uncommitted === null)} onClick={() => void save(state.hash)} className="ui-button ui-button-sm ui-button-primary">{saving ? t("memory.saving") : t("memory.save")}</button>
        {uncommitted !== null && <span className="text-[13px] text-ink-secondary">{t("kb.edit.uncommitted")}</span>}
        {failed && <span className="text-[13px] text-danger">{failed}</span>}
        <Segmented<Mode> label={t("kb.editor.mode")} value={mode} onChange={setMode} options={[{ value: "split", label: t("kb.editor.split") }, { value: "live", label: t("kb.editor.live") }]} />
        <button type="button" data-kb-edit disabled={saving || [...pending.current.keys()].some((mark) => state.draft.includes(mark))} onClick={done} className="ms-auto text-[12px] text-ink-secondary hover:text-ink">{t("kb.edit.stop")}</button>
      </div>
      {state.conflict && (
        <ConflictNotice botName="AI" busy={saving} onReload={() => dispatch({ type: "reloadFromConflict" })}
          onOverwrite={() => { const { currentHash } = state.conflict!; dispatch({ type: "overwrite" }); void save(currentHash); }} />
      )}
      <div className="@container">
      <div className="flex min-h-[280px] flex-col gap-4 @[880px]:flex-row">
        <div ref={host} className={cn("min-w-0 flex-1 overflow-auto rounded-lg border border-hairline/50 bg-inset text-[13px]", mode === "split" && "max-h-[40vh] font-mono @[880px]:max-h-none")} />
        {mode === "split" && <div data-kb-editor-preview className="min-w-0 flex-1 overflow-auto">
          {preview}
        </div>}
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
