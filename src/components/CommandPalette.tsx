import { groupDisplayName } from "@/lib/group-name";
import { t } from "@/lib/i18n";
import { memo, useEffect, useRef, useState, type ComponentProps } from "react";
import { GitBranch, MessageSquare, Plus, Search, Sparkles, SquareCheck, SunMoon, Users, type LucideIcon } from "lucide-react";
import { BotAvatar } from "./Avatar";
import { AgentBrandIcon, SpaceBadge } from "./herdr/AgentBrandIcon";
import { api, openBot } from "@/state/store";
import { useBotsApartFromTurns, useGroupsApartFromTurns, type BotApartFromTurns, type GroupApartFromTurns } from "@/state/apart-from-turns";
import { useStoreRef } from "@/state/store-ref";
import { useActiveLocale } from "@/lib/use-active-locale";
import { rankByName } from "@/lib/palette-rank";
import { useShowThreads } from "@/lib/thread-preferences";
import { useToolCalls } from "./ChatActivity";
import { cn } from "@/lib/cn";
import type { SearchHit } from "@/lib/search-hit";
import { landOnSearchHit } from "@/lib/focus-message";
import { clearWorkspaceSelection, compactSidebarRowTitle, findInSpaces, revealWorkspaceAgent, selectWorkspaceSpace, useExternalAgentsStore, type SpaceHit } from "@/lib/external-agents-store";
import { closeInbox } from "@/state/inbox";
import { imeComposing } from "@/lib/send-key";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { readColorScheme } from "@/lib/color-scheme";
import { applySkinChoice, THEME_SKINS } from "@/lib/skins";
import { useTodos } from "@/lib/todos";
import { randomUuid } from "@/lib/random-uuid";
import type { LocaleKey } from "@/locales";
import { saidOf, todoFields } from "./todos/TodoQuickAdd";
import { localDay, todoWhen, type Todo } from "./todos/TodoRescheduleMenu";

type PaletteEntry =
  | { kind: "bot"; bot: BotApartFromTurns }
  | { kind: "room"; group: GroupApartFromTurns }
  | ({ kind: "space" } & SpaceHit)
  | { kind: "skills" }
  | { kind: "theme" }
  | { kind: "todos" }
  | { kind: "newTodo" }
  | { kind: "addTodo" }
  | { kind: "todo"; todo: Todo }
  | { kind: "message"; hit: SearchHit };

const OPEN_EVENT = "omb:open-command-palette";

export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Keeps Tab inside the palette and gives focus back to what opened it when it closes. */
function ModalSurface({ onClose, ...props }: ComponentProps<"div"> & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDialog(ref, onClose);
  return <div ref={ref} tabIndex={-1} {...props} />;
}

type Feed = ReturnType<typeof useTodos>;

/** Mounted with the open palette, so the todos are read only then. */
function TodoFeed({ onFeed }: { onFeed: (feed: Feed) => void }) {
  const feed = useTodos();
  useEffect(() => onFeed(feed), [feed.todos, feed.refused]);
  return null;
}

export const CommandPalette = memo(function CommandPalette({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const store = useStoreRef(), dispatch = store.dispatch, allBots = useBotsApartFromTurns(), groups = useGroupsApartFromTurns();
  useActiveLocale();
  const showThreads = useShowThreads(), toolCalls = useToolCalls();
  const { agents, spaces } = useExternalAgentsStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Null until the message search for these words has answered. */
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [cursor, setCursor] = useState(0);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  /** Why the typed words were not saved as a todo. */
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Counts openings and closings, so a late answer knows whether its palette is still up.
  const opening = useRef(0);
  // Enter pressed while messages are still being searched: decided when they answer.
  const waiting = useRef(false);
  const decide = useRef(() => {});
  // An answer can be lost after the todo was saved: the same words sent again are the same todo.
  const draft = useRef({ words: "", id: "" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  // After the dialog has recorded where focus was, so closing returns there.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    opening.current++;
    setSaving(false);
    if (!open) return;
    setQuery("");
    setHits(null);
    setCursor(0);
  }, [open]);

  useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  const q = query.trim().toLowerCase();

  useEffect(() => {
    setHits(null);
    if (!open || !q) return;
    let alive = true;
    const timer = setTimeout(() => {
      api(`/api/search?q=${encodeURIComponent(q)}&limit=12${toolCalls ? "" : "&activity=0"}`)
        .then((result: { hits?: SearchHit[] }) => alive && setHits(result.hits ?? []))
        .catch(() => alive && setHits([]));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, q, toolCalls]);

  useEffect(() => {
    setCursor(0);
    setUnsaved(null);
    waiting.current = false;
  }, [q, open]);

  useEffect(() => {
    if (!hits || !waiting.current) return;
    waiting.current = false;
    decide.current();
  }, [hits]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [cursor, hits]);

  if (!open) return null;

  const bots = rankByName(allBots.filter((b) => !b.hidden), q);
  const rooms = rankByName(groups.map((group) => ({ ...group, name: groupDisplayName(group) })), q);
  const inSpaces = findInSpaces(q, agents, spaces);
  const words = query.trim();
  const zone = feed?.todos?.personZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = localDay(Date.now(), zone);
  const fields = words && !feed?.refused ? todoFields(words, zone, today) : null;
  const twin = (todo: Todo) => todo.title === fields?.title;
  const found = fields
    ? ([...(feed?.todos?.byId.values() ?? [])] as Todo[])
        .filter((todo) => todo.state === "open" && todo.deletedAt === null && (twin(todo) || todo.title.toLowerCase().includes(q)))
        .sort((a, b) => Number(twin(b)) - Number(twin(a)))
        .slice(0, 5)
    : [];
  const command = (kind: "skills" | "theme" | "todos" | "newTodo", icon: LucideIcon, label: string, also = "") => ({ kind, icon, label, also });
  const commands = [
    command("skills", Sparkles, t("sidebar.nav.skills"), "skills"),
    command("theme", SunMoon, t("palette.toggleTheme")),
    ...(feed?.refused ? [] : [command("todos", SquareCheck, t("todos.title")), command("newTodo", Plus, t("palette.newTodo"))]),
  ].filter(({ label, also }) => label.toLowerCase().includes(q) || (also && also.includes(q)));
  const messageHits = (q && hits) || [];
  const entries: PaletteEntry[] = [
    ...bots.map((bot): PaletteEntry => ({ kind: "bot", bot })),
    ...rooms.map((group): PaletteEntry => ({ kind: "room", group })),
    ...inSpaces.map((hit): PaletteEntry => ({ kind: "space", ...hit })),
    ...found.map((todo): PaletteEntry => ({ kind: "todo", todo })),
    ...commands.map(({ kind }): PaletteEntry => ({ kind })),
    ...messageHits.map((hit): PaletteEntry => ({ kind: "message", hit })),
    // Always last: it never takes the place of something found.
    ...(fields ? [{ kind: "addTodo" } as const] : []),
  ];
  const selected = entries.length ? Math.min(cursor, entries.length - 1) : 0;

  const addTodo = async () => {
    if (!feed || !fields || saving) return;
    setSaving(true);
    if (draft.current.words !== words) draft.current = { words, id: randomUuid() };
    const { id } = draft.current;
    const mine = opening.current;
    setUnsaved(null);
    let why: string | null = null;
    try {
      const result = await feed.submit({ kind: "create", target: { id }, fields });
      if (result.status === "rejected") why = `${t("todos.notSaved")}: ${t(`todos.refused.${result.code}` as LocaleKey)}`;
    } catch {
      why = t("todos.notSaved");
    }
    if (!why && draft.current.id === id) draft.current = { words: "", id: "" };
    if (opening.current !== mine) {
      if (why) dispatch({ type: "error", message: `${why}: ${words}` });
      return;
    }
    setSaving(false);
    if (why) setUnsaved(why);
    else setOpen(false);
  };

  const activate = async (entry: PaletteEntry) => {
    // Stays open until saved, so the words are not lost.
    if (entry.kind === "addTodo") return addTodo();
    if (entry.kind === "todo") {
      dispatch({ type: "showTodos", todoId: entry.todo.id });
    } else if (entry.kind === "todos") {
      dispatch({ type: "showTodos" });
    } else if (entry.kind === "newTodo") {
      dispatch({ type: "showTodos", add: true });
    } else if (entry.kind === "message") {
      const hit = entry.hit;
      try {
        await landOnSearchHit(hit, store.state(), dispatch);
      } catch (error) {
        dispatch({ type: "error", message: error instanceof Error ? error.message : String(error) });
      }
    } else if (entry.kind === "space") {
      dispatch({ type: "showChat" });
      closeInbox();
      if (entry.agent) revealWorkspaceAgent(entry.space.id, entry.agent.id);
      else selectWorkspaceSpace(entry.space.id, null);
    } else if (entry.kind === "skills") {
      dispatch({ type: "showSkills" });
    } else if (entry.kind === "theme") {
      applySkinChoice(readColorScheme() === "dark" ? THEME_SKINS.light : THEME_SKINS.dark);
    } else if (entry.kind === "bot") {
      const bot = store.state().bots.find((candidate) => candidate.id === entry.bot.id);
      if (bot) { clearWorkspaceSelection(); openBot(dispatch, bot, showThreads); }
    } else {
      clearWorkspaceSelection(); dispatch({ type: "select", id: entry.group.id });
    }
    setOpen(false);
  };
  decide.current = () => { const entry = entries[selected]; if (entry) void activate(entry); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (imeComposing(e.nativeEvent)) { e.stopPropagation(); return; }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor(entries.length ? (selected + 1) % entries.length : 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor(entries.length ? (selected - 1 + entries.length) % entries.length : 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Recording reached without choosing it must not beat a message that is still on its way.
      if (q && !hits && !cursor && entries[selected]?.kind === "addTodo") waiting.current = true;
      else decide.current();
    }
  };

  const roomOffset = bots.length;
  const spaceOffset = roomOffset + rooms.length;
  const todoOffset = spaceOffset + inSpaces.length;
  const commandOffset = todoOffset + found.length;
  const messageOffset = commandOffset + commands.length;

  const row = (key: string, index: number, onPick: () => void, children: React.ReactNode, twoLine = false) => (
    <button
      key={key}
      ref={index === selected ? selectedRef : undefined}
      onClick={onPick}
      // mousemove, not mouseenter: rows shifting under a resting pointer must not steal the keyboard selection.
      onMouseMove={() => setCursor(index)}
      onFocus={() => setCursor(index)}
      className={cn(
        "flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left",
        twoLine && "flex-col items-stretch gap-0.5",
        index === selected ? "bg-menu-active" : "hover:bg-menu-hover",
      )}
    >
      {children}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-6 pt-[14vh] [:root[data-skin=daylight]_&]:bg-black/[0.18] [:root[data-skin=classic-daylight]_&]:bg-black/[0.18]"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      onKeyDown={onKeyDown}
    >
      <TodoFeed onFeed={setFeed} />
      <ModalSurface
        onClose={() => setOpen(false)}
        role="dialog" data-look="dialog"
        aria-modal="true"
        aria-label={t("palette.label")}
        className="popover-surface flex max-h-[min(480px,70vh)] w-full max-w-[560px] flex-col overflow-hidden rounded-[var(--radius-menu)] border border-hairline/50 bg-menu shadow-2xl shadow-black/60"
      >
        <div className="flex items-center gap-3 border-b border-hairline/40 px-4 py-3">
          <Search size={16} className="shrink-0 text-ink-secondary" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            readOnly={saving}
            aria-label={t("commandPalette.searchLabel")}
            placeholder={t("commandPalette.searchPlaceholder")}
            className="w-full bg-transparent text-[14px] text-ink placeholder:text-ink-secondary focus:outline-none"
          />
          <kbd className="shrink-0 rounded-md border border-hairline/40 px-1.5 py-0.5 text-[11px] text-ink-secondary">
            esc
          </kbd>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {entries.length === 0 && (
            <div className="px-3 py-6 text-center text-[13px] text-ink-secondary">
              {q ? t("sidebar.noMatch", { query }) : t("palette.empty")}
            </div>
          )}
          {bots.length > 0 && (
            <div className="px-3 pb-1 pt-1.5 text-[12px] font-medium text-ink-tertiary">
              {t("palette.bots")}
            </div>
          )}
          {bots.map((bot, i) =>
            row(
              `bot:${bot.id}`,
              i,
              () => void activate({ kind: "bot", bot }),
              <>
                <BotAvatar bot={bot} state="happy" size={22} animated={false} />
                <span className="truncate text-[14px] text-ink">{bot.name}</span>
                {bot.title && (
                  <span className="min-w-0 truncate text-[13px] text-ink-secondary">{bot.title}</span>
                )}
              </>,
            ),
          )}
          {rooms.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-tertiary">
              {t("palette.groups")}
            </div>
          )}
          {rooms.map((group, i) =>
            row(
              `room:${group.id}`,
              roomOffset + i,
              () => void activate({ kind: "room", group }),
              <>
                <Users size={16} className="mx-[3px] shrink-0 text-ink-secondary" />
                <span className="truncate text-[14px] text-ink">{groupDisplayName(group)}</span>
              </>,
            ),
          )}
          {inSpaces.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-tertiary">
              {t("externalAgents.herdr.spaces")}
            </div>
          )}
          {inSpaces.map(({ space, agent }, i) =>
            row(
              `space:${space.id}:${agent?.id ?? ""}`,
              spaceOffset + i,
              () => void activate({ kind: "space", space, agent }),
              <>
                <span data-palette-space="" className="flex w-[22px] shrink-0 justify-center">
                  {agent ? <AgentBrandIcon program={agent.program} source={agent.source} size={16} /> : <SpaceBadge name={space.name} color={space.color} size="sm" />}
                </span>
                <span dir="auto" className="truncate text-[14px] text-ink">{agent ? compactSidebarRowTitle(agent, space.name) : space.name}</span>
                <span dir="auto" className="min-w-0 truncate text-[13px] text-ink-secondary">{agent ? space.name : space.cwd}</span>
              </>,
            ),
          )}
          {found.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-tertiary">
              {t("todos.title")}
            </div>
          )}
          {found.map((todo, i) => {
            const date = todo.planDate ?? todo.dueDate;
            return row(
              `todo:${todo.id}`,
              todoOffset + i,
              () => void activate({ kind: "todo", todo }),
              <>
                <SquareCheck size={16} className="mx-[3px] shrink-0 text-ink-secondary" />
                <span className="truncate text-[14px] text-ink">{todo.title}</span>
                {twin(todo) && <span className="min-w-0 truncate text-[13px] text-ink-secondary">{t("todos.sameName")}</span>}
                {date && <span className="ms-auto shrink-0 text-[13px] text-ink-secondary">{todoWhen(date, todo.planDate ? todo.planTime : todo.dueTime, today)}</span>}
              </>,
            );
          })}
          {commands.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-tertiary">
              {t("palette.commands")}
            </div>
          )}
          {commands.map(({ kind, icon: Icon, label }, i) =>
            row(
              `command:${kind}`,
              commandOffset + i,
              () => void activate({ kind }),
              <>
                <Icon size={16} className="mx-[3px] shrink-0 text-ink-secondary" />
                <span className="truncate text-[14px] text-ink">{label}</span>
              </>,
            ),
          )}
          {messageHits.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-tertiary">
              {t("palette.messages")}
            </div>
          )}
          {messageHits.map((hit, i) => {
              const before = hit.snippet.slice(0, hit.matchStart);
              const match = hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength);
              const after = hit.snippet.slice(hit.matchStart + hit.matchLength);
              return row(
                `msg:${hit.threadId}:${hit.messageId}`,
                messageOffset + i,
                () => void activate({ kind: "message", hit }),
                <>
                  <span className="flex items-center gap-2 truncate text-[13px] font-medium text-ink">
                    <MessageSquare size={13} className="shrink-0 text-ink-secondary" />
                    {hit.name}
                    {hit.task ? <span className="font-normal text-ink-secondary"> · {hit.task}</span> : null}
                  </span>
                  <span className="line-clamp-2 text-[13px] text-ink-secondary">
                    {before}<mark className="rounded-sm bg-accent/25 px-0.5 text-ink">{match}</mark>{after}
                  </span>
                  {!hit.onActivePath && (
                    <span className="flex items-center gap-1 text-[11px] text-ink-secondary">
                      <GitBranch size={10} /> {t("search.otherVersion")}
                    </span>
                  )}
                </>,
                true,
              );
            })}
          {fields &&
            row(
              "todo:add",
              messageOffset + messageHits.length,
              () => void activate({ kind: "addTodo" }),
              <>
                <Plus size={16} className="mx-[3px] shrink-0 text-ink-secondary" />
                <span className="truncate text-[14px] text-ink">{t("palette.addTodo", { title: String(fields!.title) })}</span>
                <span className="ms-auto shrink-0 text-[13px] text-ink-secondary">{saidOf(fields!, today)}</span>
              </>,
            )}
          {unsaved && <p role="alert" className="px-3 py-1 text-[13px] text-ink">{unsaved}</p>}
        </div>
      </ModalSurface>
    </div>
  );
});
