import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import { Select } from "@/components/Select";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { t } from "@/lib/i18n";
import { useTerminalModels } from "@/lib/use-terminal-models";
import type { LocaleKey } from "@/locales";
import type { TerminalModelChoice } from "../../../shared/external-agents";

const EFFORTS: Readonly<Record<string, LocaleKey>> = {
  low: "model.effort.low", medium: "model.effort.medium", high: "model.effort.high", xhigh: "model.effort.xhigh", max: "model.effort.max", ultra: "model.effort.ultra",
};

/** The model and the thinking level a terminal's AI runs on, from what that AI reports. `unset` words leaving one alone. */
export function ModelFields({ machine, program, value, unset, onChange }: { machine: string; program: string; value: TerminalModelChoice; unset: string; onChange: (value: TerminalModelChoice) => void }) {
  const read = useTerminalModels(machine, program), models = read ?? [];
  if (read && !read.length) return <p className="text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.model.unread")}</p>;
  const effortsOf = (model?: string) => model ? models.find((each) => each.id === model)?.efforts ?? [] : [...new Set(models.flatMap((each) => each.efforts))];
  const efforts = effortsOf(value.model);
  const change = ({ model, effort }: TerminalModelChoice) => onChange({ ...(model ? { model } : {}), ...(effort && effortsOf(model).includes(effort) ? { effort } : {}) });
  const field = "flex min-w-0 flex-col gap-1 text-[12px] font-medium text-ink-secondary";
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <label className={field}>
        <span>{t("model.simple.model")}</span>
        <Select size="sm" className="w-full" aria-label={t("model.simple.model")} value={value.model ?? ""} onChange={(e) => change({ ...value, model: e.target.value })}>
          <option value="">{read ? unset : t("externalAgents.model.reading")}</option>
          {models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </Select>
      </label>
      <label className={field}>
        <span>{t("model.effort.label")}</span>
        <Select size="sm" className="w-full" aria-label={t("model.effort.label")} disabled={!efforts.length} value={value.effort ?? ""} onChange={(e) => change({ ...value, effort: e.target.value })}>
          <option value="">{unset}</option>
          {efforts.map((effort) => <option key={effort} value={effort}>{EFFORTS[effort] ? t(EFFORTS[effort]) : effort}</option>)}
        </Select>
      </label>
    </div>
  );
}

/** Picks what an AI runs on: before its terminal starts, or, with `changing`, for one that is open. */
export function ModelDialog({ machine, program, title, note, changing = false, onPick, onClose }: {
  machine: string; program: string; title: string; note?: string; changing?: boolean; onPick: (choice: TerminalModelChoice) => Promise<void> | void; onClose: () => void;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [choice, setChoice] = useState<TerminalModelChoice>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  useModalDialog(ref, () => { if (!busy) onClose(); });
  const nothing = changing && !choice.model && !choice.effort;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || nothing) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(choice);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };
  return createPortal(
    <div className="ui-scrim fixed inset-0 z-[70] flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={(e) => void submit(e)} className="ui-modal w-full max-w-[400px] p-5 outline-none">
        <h2 id={titleId} className="mb-3.5 flex items-center gap-2 text-[15px] font-semibold leading-5 text-ink"><AgentBrandIcon program={program} source="herdr" size={18} />{title}</h2>
        <ModelFields machine={machine} program={program} value={choice} unset={t(changing ? "externalAgents.model.keep" : "model.effort.default")} onChange={setChoice} />
        {note && <p className="mt-3 text-[12px] leading-4 text-ink-tertiary">{note}</p>}
        {error && <p role="alert" className="mt-3 break-words text-[13px] leading-[18px] text-danger">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="ui-button ui-button-sm touch:h-11!">{t("common.cancel")}</button>
          <button type="submit" autoFocus disabled={busy || nothing} className="ui-button ui-button-primary ui-button-sm touch:h-11!">{t(changing ? "externalAgents.model.change" : "externalAgents.model.start")}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
