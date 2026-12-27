import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useMenuMotion } from "@/components/MenuMotion";
import { SlashCommandMenu, type MenuCommand } from "@/components/SlashCommandMenu";
import { backgroundRead } from "@/lib/background-reads";
import { t } from "@/lib/i18n";
import { imeComposing } from "@/lib/send-key";
import { api } from "@/state/api";
import { BUILTIN_COMMANDS } from "../../../shared/agent-commands";
import { externalAgentMachineName, type ExternalAgentCommand, type ExternalAgentCommandsResponse, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrDirectoryResponse, HerdrFileEntry } from "../../../shared/herdr-workspace-types";

interface Trigger { kind: "command" | "skill" | "file"; query: string; start: number; end: number }

/** What is being named at the caret: a command at the start of the message, a Codex `$skill` or an `@file` anywhere. */
function triggerAt(text: string, caret: number, program: string): Trigger | null {
  const before = text.slice(0, caret);
  const found = (match: RegExpExecArray | null, kind: Trigger["kind"]) =>
    match && { kind, query: match[1]!, start: caret - match[1]!.length - 1, end: caret };
  return found(/^\s*\/(\S*)$/.exec(before), "command")
    ?? (program === "codex" ? found(/(?:^|\s)\$(\S*)$/.exec(before), "skill") : null)
    ?? found(/(?:^|\s)@(\S*)$/.exec(before), "file");
}

function best<T>(all: readonly T[], query: string, texts: (each: T) => string[]): T[] {
  const needle = query.toLowerCase();
  const rank = (each: T) => {
    const [name = "", ...rest] = texts(each).map((text) => text.toLowerCase());
    return name.startsWith(needle) ? 0 : name.includes(needle) ? 1 : rest.some((text) => text.includes(needle)) ? 2 : 3;
  };
  return all.map((each) => ({ each, at: rank(each) })).filter(({ at }) => at < 3).sort((a, b) => a.at - b.at).map(({ each }) => each);
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
/** The last answer for a terminal's program, shown while it is asked for again. */
const known = new Map<string, ExternalAgentCommandsResponse>();
const ASK_AGAIN_MS = 1_000;

interface Row extends MenuCommand { text: string; tap: ExternalAgentCommand["tap"] | "open" }

const commandRow = (command: ExternalAgentCommand): Row =>
  ({ kind: command.group === "skill" ? "skill" : "command", id: command.text, label: command.text, description: command.about, text: command.text, tap: command.tap });
const fileRow = (entry: HerdrFileEntry, folder: string): Row => {
  const path = `${folder}${entry.name}${entry.isDir ? "/" : ""}`;
  return { kind: entry.isDir ? "folder" : "file", id: path, label: path, description: "", text: !entry.isDir && /\s/.test(path) ? `@"${path}"` : `@${path}`, tap: entry.isDir ? "open" : "fill" };
};

/** The lists over a terminal's message box: its program's commands and skills, and its folder's files. With them, the up
 * and down arrows bring back what the person said before (`said`, oldest first). */
export function useTerminalComposerMenu({ agent, text, said, inputRef, setText, send }: {
  agent: ExternalAgentRecord;
  text: string;
  said: readonly string[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  setText: (text: string) => void;
  send: (command: string) => void;
}): { menu: ReactNode; onSelect: () => void; onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean; asksFirst: (typed: string) => boolean; aria: Record<string, string | undefined> } {
  const [caret, setCaret] = useState(text.length);
  const [highlight, setHighlight] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [, told] = useReducer((times: number) => times + 1, 0);
  const program = `${agent.id}\n${agent.program}`;
  const commands = known.get(program)?.commands ?? BUILTIN_COMMANDS[agent.program] ?? [];
  const [files, setFiles] = useState<{ folder: string; entries: readonly HerdrFileEntry[] } | null>(null);
  const caretAfterPick = useRef<number | null>(null);
  const recalled = useRef(said.length);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const trigger = agent.canSend ? triggerAt(text, Math.min(caret, text.length), agent.program) : null;
  const dismissed = trigger !== null && trigger.start === dismissedAt;
  const wantsCommands = (trigger?.kind === "command" || trigger?.kind === "skill") && !dismissed && agent.canKeys;
  const folder = trigger?.kind === "file" && !dismissed && agent.cwd ? folderOf(trigger.query) : null;
  const wantsHidden = trigger?.kind === "file" && trigger.query.slice(folder?.length).startsWith(".");
  const machine = externalAgentMachineName(agent);

  useEffect(() => {
    if (!wantsCommands) return;
    const left = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const answer = await backgroundRead<ExternalAgentCommandsResponse>(`/api/external-agents/${encodeURIComponent(agent.id)}/commands?now=1`, { signal: left.signal });
      if (left.signal.aborted) return;
      known.set(program, answer);
      told();
      if (answer.asking) timer = setTimeout(() => void ask().catch(() => {}), ASK_AGAIN_MS);
    };
    void ask().catch(() => {});
    return () => { left.abort(); clearTimeout(timer); };
  }, [agent.id, program, wantsCommands]);

  useEffect(() => {
    if (folder === null) return;
    const left = new AbortController();
    const query = new URLSearchParams({ cwd: agent.cwd!, machine, ...(folder ? { path: folder.slice(0, -1) } : {}), ...(wantsHidden ? { includeHidden: "1" } : {}) });
    api<HerdrDirectoryResponse>(`/api/external-agents/fs/tree?${query}`, { background: true, signal: left.signal })
      .then(({ entries }) => { if (!left.signal.aborted) setFiles({ folder, entries }); }, () => { if (!left.signal.aborted) setFiles(null); });
    return () => left.abort();
  }, [agent.cwd, machine, folder, wantsHidden]);

  const rows: Row[] = wantsCommands ? best(commands.filter((command) => trigger!.kind === "command" || command.group === "skill"), trigger!.query, (command) => [command.text.slice(1), command.about]).map(commandRow)
    : folder !== null && files?.folder === folder ? best(files.entries, trigger!.query.slice(folder.length), (entry) => [entry.name]).map((entry) => fileRow(entry, folder))
      : [];
  const open = rows.length > 0;
  const at = Math.min(highlight, rows.length - 1);
  const motion = useMenuMotion(open);

  useEffect(() => setHighlight(0), [trigger?.start, trigger?.query]);
  useEffect(() => { if (!trigger) setDismissedAt(null); }, [trigger]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-command-index="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  useLayoutEffect(() => {
    if (caretAfterPick.current === null) return;
    inputRef.current?.setSelectionRange(caretAfterPick.current, caretAfterPick.current);
    caretAfterPick.current = null;
  }, [text, inputRef]);

  const put = (next: string, caretAt = next.length) => {
    caretAfterPick.current = caretAt;
    setCaret(caretAt);
    setText(next);
    inputRef.current?.focus();
  };
  const pick = (row: Row, complete = false) => {
    if (!trigger) return;
    const after = text.slice(trigger.end);
    if (!complete && !after.trim()) {
      if (row.tap === "confirm") return setAsking(row.text);
      if (row.tap === "send") return send(row.text);
    }
    const named = `${row.text}${row.tap === "open" || /^\s/.test(after) ? "" : " "}`;
    put(`${text.slice(0, trigger.start)}${named}${after}`, trigger.start + named.length);
  };

  /** Asks about a command typed out that throws something away, as about one picked. */
  const asksFirst = (typed: string): boolean => {
    const tap = commands.find((command) => command.text === typed)?.tap;
    if (tap === "confirm") setAsking(typed);
    return tap === "confirm";
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (imeComposing(event.nativeEvent) || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
    const { key } = event;
    const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    if (open && trigger) {
      const row = rows[at];
      if (key === "Escape") setDismissedAt(trigger.start);
      else if (step && rows.length) setHighlight((at + step + rows.length) % rows.length);
      else if (key === "Tab" && row) pick(row, true);
      else if (key === "Enter" && row) {
        // A skill typed out in full is ready to go.
        if (row.tap === "fill" && text.trim() === row.text) return false;
        pick(row);
      } else if (key !== "Enter" || trigger.query) return false;
      event.preventDefault();
      return true;
    }
    if (!step) return false;
    const from = text ? recalled.current : said.length;
    if (text && text !== said[from]) return false;
    const next = Math.max(0, Math.min(said.length, from + step));
    if (next === from) return false;
    event.preventDefault();
    recalled.current = next;
    put(said[next] ?? "");
    return true;
  };

  return {
    onKeyDown, asksFirst,
    onSelect: () => setCaret(inputRef.current?.selectionStart ?? text.length),
    aria: { "aria-autocomplete": open ? "list" : undefined, "aria-controls": open ? listId : undefined, "aria-activedescendant": rows.length ? `${listId}-${at}` : undefined },
    menu: (
      <>
        <SlashCommandMenu listId={listId} listRef={listRef} motion={motion} commands={rows} highlight={at} adding={wantsCommands && known.get(program)?.asking}
          title={trigger?.kind === "file" ? t("externalAgents.herdr.files") : undefined} onPick={(row) => pick(row)} onHighlight={setHighlight} />
        <ConfirmDialog open={asking !== null} title={asking ?? ""} body={commands.find((command) => command.text === asking)?.about ?? ""}
          confirmLabel={t("externalAgents.send")} returnFocusRef={inputRef}
          onCancel={() => setAsking(null)} onConfirm={() => { setAsking(null); send(asking!); }} />
      </>
    ),
  };
}
