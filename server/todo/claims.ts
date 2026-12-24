// After a turn: did the person ask for a to-do, or the bot say it noted one, with nothing written (todo-system-design/
// 2-capture.md §12 B)? And before one: a bare yes to a waiting card is the press itself.
import { durableTransaction } from "../message-db.ts";
import type { Message, Store } from "../store.ts";
import type { createTodos } from "./apply.ts";
import { pendingCard, sameTitle } from "./gate.ts";

const ASKS = /(?:帮[我忙]记(?:一下|下来|下|个|上)?|记(?:一下|一记|下来|下(?!了)|个|(?:到|进|入)(?:我的)?待办里?)|加(?:(?:到|进|入)(?:我的)?|一?[个条])待办|添?加待办(?=[\s：:，,])|加(?:到|进|入)(?:我的)?清单|(?<!(?:别|不用|不要|不必|没|没有|谢谢你?|感谢你?)再?)提醒(?:一下)?我(?!们)(?:一下)?|别让我忘(?:了|记)?)(?![住得录忆性账帐仇])/gu;
const CLAIMS = /已经?记下|记下了|记好了|(?:添?加|记)(?:到|进|入)了?(?:你的)?待办|会提醒你/u;
const NEGATED = /没(?!问题|事|关系)|未(?!来)|无法|不能|不了|不会|不到|不成/u;
const YES = new Set(["确认", "全部确认", "好", "可以", "对"]);
const OTHER_WORK = /(?:^|__|[.:\s])(?:memory_update|memory_log|trigger|create_trigger)$/;

/** A guess at whether the words ask for something to be noted: asking words with something beside them. */
export const guess_todo_request = (text: string): boolean => {
  const rest = text.replace(ASKS, "");
  return rest !== text && sameTitle(rest) !== "";
};

const asks = (text: string | undefined) => /[？?]|吗|要不要|是否|能不能|可不可以|好不好|行不行/u.test(text ?? "");

/** A guess at whether a reply says it noted something; a question or a denial does not. */
export const guess_todo_claim = (text: string): boolean =>
  text.split(/(?<=[。！？!?\n])/u).some((sentence) => {
    const claim = CLAIMS.exec(sentence);
    return claim !== null && !asks(sentence) && !NEGATED.test(sentence.slice(0, claim.index + claim[0].length));
  });

export function createTodoClaims(deps: { store: Pick<Store, "messagesFor" | "activePath" | "patchMessage">; todos: Pick<ReturnType<typeof createTodos>, "apply">; newId: () => string }) {
  /** The owner's line each running turn answers, by its generation. */
  const watched = new Map<string, { threadId: string; messageId: string }>();
  return {
    /** Takes what `todoSight` found for a turn that is starting, and hands it on. */
    watch<T extends { messageId?: string; mode: "write" | "view" }>(generation: string, threadId: string, turn: T | undefined): T | null {
      if (turn?.messageId && turn.mode === "write") watched.set(generation, { threadId, messageId: turn.messageId });
      return turn ?? null;
    },

    /** Marks the person's line when what it asked for, or what the reply claims, was not written. */
    ended(generation: string): void {
      const turn = watched.get(generation);
      if (!turn) return;
      watched.delete(generation);
      const path = deps.store.activePath(turn.threadId);
      const at = path.findIndex((line) => line.id === turn.messageId);
      if (at < 0) return;
      const after = path.slice(at + 1);
      const replies = after.filter((line) => line.role === "bot" && line.kind === "text");
      const claimed = replies.some((line) => guess_todo_claim(line.text ?? ""));
      if (!claimed && !guess_todo_request(path[at]!.text ?? "")) return;
      const handled = after.some((line) => line.kind === "todo" || line.kind === "options"
        || (line.tool && (OTHER_WORK.test(line.tool.name) || String(line.tool.output ?? "").includes("Already there"))));
      if (handled || (!claimed && asks(replies.at(-1)?.text))) return;
      const wrote = durableTransaction((db) => db.prepare("SELECT 1 FROM todo_events WHERE actor = 'bot' AND json_extract(actor_ref, '$.turnId') = ? LIMIT 1").get(generation));
      if (!wrote) deps.store.patchMessage(turn.threadId, turn.messageId, { todoMissed: true });
    },

    /** Presses the waiting cards for a line that is only a yes: the card it quotes, else those of the turn just ended
     * with no question of the bot's since. Only "全部确认" presses more than one. The caller has shown the line to be the
     * owner's. */
    pressedByWords(threadId: string, line: Message): boolean {
      const word = sameTitle(line.text ?? "");
      if (line.via === "api" || line.attachments?.length || !YES.has(word) || /[？?]/u.test(line.text!)) return false;
      const path = deps.store.activePath(threadId);
      const before = path.slice(0, path.findIndex((each) => each.id === line.id));
      const meant = line.replyToId
        ? before.filter((each) => each.id === line.replyToId)
        : before.slice(before.findLastIndex((each) => each.role === "user" || each.kind === "options" || (each.kind === "text" && asks(each.text))) + 1);
      const open = meant.filter((card) => card.todo?.kind === "confirm" && durableTransaction((db) => pendingCard(db, card.id, Date.now())));
      if (open.length > 1 && word !== "全部确认") return false;
      const at = Date.now();
      return open.filter((card) => {
        const [pressed] = deps.todos.apply({ sentAt: at, ops: [{ opId: deps.newId(), at, kind: "confirm", fields: { messageId: card.id, rows: card.todo!.items.map(({ opId }) => ({ opId })) } }] }, { actor: "you" });
        return pressed?.status === "applied";
      }).length > 0;
    },
  };
}
