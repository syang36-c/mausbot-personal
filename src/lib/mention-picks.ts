import { isMentionBoundary, isMentionNameContinuation } from "../../shared/mention-boundary";
import { MENTION_PICKS_MAX, resolveMentions } from "../../shared/room-mentions";

export type MentionPick = { id: string; name: string; start: number };
type Draft = { text: string; picks: MentionPick[] };
const drafts = new Map<string, Draft>();

function shifted({ text, picks }: Draft, next: string, caret = next.length): MentionPick[] {
  if (!picks.length || next === text) return picks;
  const delta = next.length - text.length;
  const limit = Math.min(caret, caret - delta);
  let head = 0;
  while (head < limit && text[head] === next[head]) head++;
  let tail = 0;
  while (tail < Math.min(text.length, next.length) - head && text[text.length - tail - 1] === next[next.length - tail - 1]) tail++;
  const kept: MentionPick[] = [];
  for (const pick of picks) {
    let start = pick.start;
    if (start >= text.length - tail) start += delta;
    else if (start + pick.name.length + 1 > head) continue;
    if (isMentionBoundary(next, start) && !isMentionNameContinuation(next.slice(start + pick.name.length + 1))) {
      kept.push({ ...pick, start });
    }
  }
  return kept;
}

export function editMentionPicks(draftId: string, text: string, caret?: number, choice?: MentionPick): void {
  const before = drafts.get(draftId);
  if (!before && !choice) return;
  let picks = before ? shifted(before, text, caret) : [];
  if (choice) {
    picks = picks.filter((pick) => pick.start !== choice.start);
    picks.push(choice);
    picks.sort((a, b) => a.start - b.start);
  }
  if (picks.length) drafts.set(draftId, { text, picks });
  else drafts.delete(draftId);
}

export function mentionPicksFor(draftId: string, text: string) {
  const draft = drafts.get(draftId);
  const picks = draft ? shifted(draft, text) : [];
  return {
    ids(message: string): string[] {
      if (!picks.length) return [];
      const { bots } = resolveMentions(message, picks, picks.map((pick) => pick.id));
      return [...new Set(bots.map((bot) => bot.id))].slice(0, MENTION_PICKS_MAX);
    },
    restore(id: string, restored: string): void {
      if (picks.length) drafts.set(id, { text: restored, picks: shifted({ text, picks }, restored) });
    },
    clear(): void {
      drafts.delete(draftId);
    },
  };
}
