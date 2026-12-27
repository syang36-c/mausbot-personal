import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { useCopyFeedback } from "@/lib/copy-text";
import { failureText } from "@/lib/failure-text";
import { normalizeWorkspaceMachineBucket } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { api, ApiError } from "@/state/api";
import { COORDINATOR_RULES } from "../../../shared/external-agents";
import type { HerdrFileContentResponse } from "../../../shared/herdr-workspace-types";

const read = async (machine: string, path: string): Promise<string | null> => {
  try {
    return (await api<HerdrFileContentResponse>(`/api/external-agents/fs/file?${new URLSearchParams({ machine, path })}`, { background: true })).content;
  } catch {
    return null;
  }
};

/** The one prompt every coordinator on a machine works by: to read, to change, and to have this coordinator read it again. */
export function CoordinatorRules({ machine, onTell, onClose }: {
  machine: string; onTell: (text: string) => Promise<{ failed?: "send" | "blocked"; reason?: string } | undefined>; onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [rules, setRules] = useState<string | null>();
  const [previous, setPrevious] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; changed?: boolean } | null>(null);
  const [told, setTold] = useState<"saved" | "told">();
  /** What the person was about to do with unsaved words in the field. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const { state: copyState, copy } = useCopyFeedback(draft ?? "");
  const editable = typeof rules === "string" && normalizeWorkspaceMachineBucket(machine) === "wsl";
  const load = useCallback(async () => {
    const [now, before] = await Promise.all([read(machine, COORDINATOR_RULES), read(machine, `${COORDINATOR_RULES}.previous`)]);
    setRules(now);
    setPrevious(before);
  }, [machine]);
  useEffect(() => { void load(); }, [load]);

  const stopEditing = () => { setDraft(null); setError(null); };
  const leave = (then: () => void) => {
    if (saving) return;
    if (draft !== null && draft !== rules) setLeaving(() => then); else then();
  };
  useModalDialog(dialogRef, () => leave(onClose));

  const save = async (): Promise<boolean> => {
    if (draft === null || saving) return false;
    setSaving(true);
    setError(null);
    try {
      await api("/api/external-agents/coordinator-rules", { method: "PUT", body: JSON.stringify({ machine, content: draft, base: rules }) });
      setPrevious(rules ?? null);
      setRules(draft);
      setDraft(null);
      setTold("saved");
      return true;
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 409
        ? { message: t("herdr.document.conflict"), changed: true }
        : { message: t("externalAgents.coordinator.rules.saveFailed", { reason: failureText(cause) }) });
      return false;
    } finally {
      setSaving(false);
    }
  };
  const reread = async () => {
    // A coordinator at work takes seconds to acknowledge a message it has already been given.
    setTold("told");
    setError(null);
    const failed = await onTell(t("externalAgents.coordinator.rules.rereadMessage", { path: COORDINATOR_RULES }));
    if (!failed) return;
    setTold(told);
    setError({ message: failed.reason ?? t(failed.failed === "blocked" ? "externalAgents.coordinator.answerBlocked" : "externalAgents.coordinator.rules.rereadFailed") });
  };

  return createPortal(
    <div className="ui-scrim fixed inset-0 z-[75] flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) leave(onClose); }}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("externalAgents.coordinator.rules.title")}
        className="ui-modal flex h-[min(760px,100%)] w-full max-w-3xl flex-col text-ink outline-none">
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold leading-5">{t("externalAgents.coordinator.rules.title")}</h2>
            <p className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{t(rules && !editable ? "externalAgents.coordinator.rules.remote" : "externalAgents.coordinator.rules.shared")}</p>
          </div>
          <button type="button" onClick={() => leave(onClose)} title={t("common.close")} aria-label={t("common.close")} className="ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1 touch:size-11!">
            <X size={15} aria-hidden="true" />
          </button>
        </header>
        {error && (
          <div role="alert" className="shrink-0 break-words border-b border-hairline bg-danger/10 px-5 py-2 text-[12px] leading-4 text-danger">
            {error.message}
            {error.changed && (
              <div className="mt-1.5 flex flex-wrap gap-2">
                <button type="button" className="ui-button ui-button-sm touch:h-11!" onClick={copy}>
                  {t(copyState === "copied" ? "code.copied" : copyState === "failed" ? "common.copyFailed" : "herdr.document.copyEdits")}
                </button>
                <button type="button" className="ui-button ui-button-sm touch:h-11!" onClick={() => { stopEditing(); void load(); }}>{t("herdr.document.reload")}</button>
              </div>
            )}
          </div>
        )}
        {draft !== null ? (
          <textarea autoFocus dir="auto" spellCheck={false} aria-label={t("externalAgents.coordinator.rules.title")} readOnly={saving} value={draft} onChange={(e) => setDraft(e.target.value)}
            className="min-h-0 flex-1 resize-none bg-transparent px-5 py-4 font-mono text-[13px] leading-5 focus-visible:-outline-offset-2! touch:text-[16px] touch:leading-6" />
        ) : (
          <div tabIndex={0} aria-busy={rules === undefined} className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[14px] leading-relaxed focus-visible:-outline-offset-2!">
            {rules === null ? <p role="alert" className="text-[13px] leading-[18px] text-danger">{t("externalAgents.coordinator.rules.failed", { path: COORDINATOR_RULES })}</p> : rules && <ChatMarkdown text={rules} />}
          </div>
        )}
        {typeof rules === "string" && (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline px-5 py-3">
            {draft !== null ? (
              <>
                <button type="button" disabled={saving} onClick={() => leave(stopEditing)} className="ui-button ui-button-md touch:h-11!">{t("common.cancel")}</button>
                <button type="button" disabled={saving || draft === rules || !draft.trim()} onClick={() => void save()} className="ui-button ui-button-primary ui-button-md touch:h-11!">{t(saving ? "common.saving" : "common.save")}</button>
              </>
            ) : (
              <>
                <p role="status" className="min-w-[12rem] flex-1 text-[12px] leading-4 text-ink-secondary">
                  {told === "saved" ? t("externalAgents.coordinator.rules.saved") : told === "told" ? t("externalAgents.coordinator.rules.told") : ""}
                </p>
                {editable && previous !== null && previous !== rules && (
                  <button type="button" onClick={() => setDraft(previous)} className="ui-button ui-button-ghost ui-button-md touch:h-11!">{t("externalAgents.coordinator.rules.restore")}</button>
                )}
                <button type="button" disabled={told === "told"} onClick={() => void reread()} className="ui-button ui-button-md touch:h-11!">{t("externalAgents.coordinator.rules.reread")}</button>
                {editable && <button type="button" onClick={() => setDraft(rules)} className="ui-button ui-button-md touch:h-11!">{t("externalAgents.coordinator.rules.edit")}</button>}
              </>
            )}
          </footer>
        )}
      </div>
      {leaving && (
        <ConfirmDialog
          open layer="z-[120]" tone="neutral" pending={saving}
          title={t("externalAgents.doc.unsaved")} body={t("herdr.document.savePrompt", { name: t("externalAgents.coordinator.rules.title") })}
          cancelLabel={t("herdr.document.keepEditing")} onCancel={() => setLeaving(null)}
          alternative={{ label: t("herdr.document.discard"), onClick: () => { setLeaving(null); stopEditing(); leaving(); } }}
          confirmLabel={t("herdr.document.saveClose")}
          onConfirm={async () => { const saved = await save(); setLeaving(null); if (saved) leaving(); }}
        />
      )}
    </div>,
    document.body,
  );
}
