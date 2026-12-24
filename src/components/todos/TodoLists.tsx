import { Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Select } from "@/components/Select";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { t } from "@/lib/i18n";
import { Line } from "./TodoRepeat";
import { Field } from "./TodoSteps";

export type TodoList = { id: string; name: string };
export type ListDialog = "new" | "manage" | null;

const box = "min-w-0 flex-1 rounded-lg border border-hairline/50 bg-inset px-3 py-1.5 text-[13px] text-ink focus:border-focus focus:outline-none";

function Dialog({ title, disabled, failed, onClose, children }: { title: string; disabled: boolean; failed: string | null; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDialog(ref, onClose);
  return createPortal(
    // A click, not a press: the box being typed in is left, and saved, first.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" tabIndex={-1} aria-modal="true" aria-label={title} className="w-full max-w-[360px] rounded-2xl border border-hairline/50 bg-panel p-5 text-ink shadow-2xl">
        <h2 className="mb-3 text-[15px] font-semibold">{title}</h2>
        <fieldset disabled={disabled} className="contents">{children}</fieldset>
        {disabled && <p role="status" className="mt-2 text-[12px]">{t("todos.offline")}</p>}
        {failed && <p role="alert" className="mt-2 text-[12px] text-danger">{failed}</p>}
      </div>
    </div>, document.body);
}

function NewList({ onCreate, onClose }: { onCreate: (name: string) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <form className="flex items-center gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim()) void onCreate(name).then((made) => { if (made) onClose(); });
    }}>
      <input autoFocus value={name} maxLength={40} onChange={(event) => setName(event.target.value)} aria-label={t("todos.list.name")} placeholder={t("todos.list.name")} className={box} />
      <button type="submit" disabled={!name.trim()} className="rounded-lg px-2 py-1.5 text-[13px] font-medium text-accent-text disabled:opacity-40">{t("common.save")}</button>
    </form>
  );
}

function ListName({ list, onRename, onDelete }: { list: TodoList; onRename: (name: string) => Promise<boolean>; onDelete: () => void }) {
  return (
    <li className="flex items-center gap-2 py-1">
      <Field label={t("todos.list.name")} value={list.name} onSave={(name) => (name.trim() ? onRename(name) : true)} className={box} />
      <button type="button" aria-label={t("todos.list.delete", { name: list.name })} onClick={onDelete} className="flex size-8 items-center justify-center rounded-md text-ink-secondary hover:bg-ink/[0.06]"><Trash2 size={14} aria-hidden /></button>
    </li>
  );
}

/** Nothing here shows until the first list is made. */
export function TodoLists({ lists, filter, dialog, disabled, failed, onFilter, onDialog, onCreate, onRename, onDelete }: {
  lists: TodoList[];
  filter: string | null;
  dialog: ListDialog;
  disabled: boolean;
  /** Why the last change was not saved. */
  failed: string | null;
  onFilter: (id: string | null) => void;
  onDialog: (dialog: ListDialog) => void;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (list: TodoList, name: string) => Promise<boolean>;
  onDelete: (list: TodoList) => void;
}) {
  const close = () => onDialog(null);
  return (
    <>
      {lists.length > 0 && (
        <Select variant="quiet" size="sm" className="w-32" aria-label={t("todos.list")} value={filter ?? ""}
          onChange={(event) => { if (event.target.value === "manage") onDialog("manage"); else onFilter(event.target.value || null); }}>
          <option value="">{t("todos.list.all")}</option>
          {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          <option value="manage" disabled={disabled}>{t("todos.list.manage")}</option>
        </Select>
      )}
      {dialog === "new" && <Dialog title={t("todos.list.new")} disabled={disabled} failed={failed} onClose={close}><NewList onCreate={onCreate} onClose={close} /></Dialog>}
      {dialog === "manage" && !!lists.length && (
        <Dialog title={t("todos.list.manage")} disabled={disabled} failed={failed} onClose={close}>
          <ul>{lists.map((list) => <ListName key={list.id} list={list} onRename={(name) => onRename(list, name)} onDelete={() => { close(); onDelete(list); }} />)}</ul>
        </Dialog>
      )}
    </>
  );
}

export function TodoListLine({ lists, value, onChange }: { lists: TodoList[]; value: string | null; onChange: (id: string | null) => void }) {
  if (!lists.length) return null;
  return (
    <Line label={t("todos.list")}>
      <select aria-label={t("todos.list")} value={value ?? ""} onChange={(event) => onChange(event.target.value || null)} className="rounded-md bg-transparent text-end text-[13px] text-ink">
        <option value="">{t("todos.list.none")}</option>
        {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
      </select>
    </Line>
  );
}
