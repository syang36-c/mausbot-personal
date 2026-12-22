// The words a sentence asks with ("记一下", "帮我记", "提醒我") are not part of the todo it asks for.
const ASKING = /^(?:请|麻烦你?)?(?:帮[我忙]记(?:一下|下来|[下个上](?![午周月班海人]|个[月周星礼]))?(?![住得录忆性账帐仇])|记(?:一下|一记|下来|下(?![午周月班海人]|个[月周星礼]))|提醒我(?!们)(?:一下)?)[\s，,：:]*/;

/** The sentence without its asking words; the sentence itself when nothing else is left. */
export function best_effort_todo_words(text: string): string {
  return text.replace(ASKING, "") || text;
}
