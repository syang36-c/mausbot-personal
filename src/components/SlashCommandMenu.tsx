import type { RefObject } from "react";
import { BookOpen, File, Folder, GitFork, ListTodo, MessageCircleQuestion, Sparkles, Target } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { MenuMotion } from "./MenuMotion";

export interface MenuCommand { kind: "command" | "skill" | "file" | "folder"; id: string; label: string; description: string }

/** The list over a composer: room commands like /goal, then the bot's skills; or what a terminal's program takes. */
export function SlashCommandMenu<C extends MenuCommand>({ listId, listRef, motion, commands, highlight, onPick, onHighlight, title, adding }: {
  listId: string;
  listRef: RefObject<HTMLDivElement | null>;
  motion: MenuMotion;
  commands: readonly C[];
  highlight: number;
  onPick: (command: C) => void;
  onHighlight: (index: number) => void;
  title?: string;
  /** The program is still being asked for what it has besides these. */
  adding?: boolean;
}) {
  if (!motion.shown) return null;
  return (
    <div
      id={listId} ref={listRef}
      role="listbox"
      aria-label={title ?? t("composer.commands.aria")}
      className={cn("absolute bottom-full left-2 z-20 mb-2 max-h-80 w-80 max-w-[calc(100%-1rem)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border border-hairline/40 bg-raised shadow-lg", motion.className)} {...motion.exitProps}
    >
      <div className="flex items-center justify-between gap-2 border-b border-hairline/20 px-3 py-2 text-[12px] font-medium text-ink-secondary">
        {title ?? t("composer.commands.title")}
        {adding && <span role="status" className="font-normal text-ink-tertiary">{t("externalAgents.commands.adding")}</span>}
      </div>
      {commands.map((command, index) => (
        <button
          key={`${command.kind}:${command.id}`}
          id={`${listId}-${index}`} data-command-index={index}
          type="button"
          role="option"
          aria-selected={index === highlight}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(command)}
          onMouseEnter={() => onHighlight(index)}
          className={cn(
            "flex w-full items-center gap-3 px-3 py-2.5 text-left",
            index === highlight ? "bg-raised-hover" : "",
          )}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
            {command.kind === "skill" ? (
              <Sparkles size={15} aria-hidden="true" />
            ) : command.kind === "file" ? (
              <File size={15} aria-hidden="true" />
            ) : command.kind === "folder" ? (
              <Folder size={15} aria-hidden="true" />
            ) : command.id === "goal" ? (
              <Target size={15} aria-hidden="true" />
            ) : command.id === "fork" ? (
              <GitFork size={15} aria-hidden="true" />
            ) : command.id === "todo" ? (
              <ListTodo size={15} aria-hidden="true" />
            ) : command.id === "btw" ? (
              <MessageCircleQuestion size={15} aria-hidden="true" />
            ) : (
              <BookOpen size={15} aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span data-command-label="" className="truncate text-[14px] font-medium text-accent">{command.label}</span>
              {command.kind === "skill" && (
                <span className="shrink-0 rounded-full bg-accent/10 px-1.5 text-[11px] font-medium leading-4 text-accent">{t("composer.command.skillTag")}</span>
              )}
            </span>
            {command.description && <span className="block truncate text-xs text-ink-secondary">
              {command.description}
            </span>}
          </span>
        </button>
      ))}
    </div>
  );
}
