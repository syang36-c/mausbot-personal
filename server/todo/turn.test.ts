// Which turns have any business with the person's to-dos.
import { describe, expect, it } from "vitest";

import { personKey } from "../person-key.ts";
import { ownersWords, todoTurn, type TodoTurnDeps } from "./turn.ts";

const capability = { botId: "b", threadId: "t", generation: "g", depth: 0 };
const bot = { id: "b", name: "Scout", modelSelection: { instanceId: "claude", model: "m" } };
const typed = { id: "u", role: "user", kind: "text", text: "记", at: 1 };
const turn = (more: Partial<TodoTurnDeps<typeof capability>> = {}, record: object = bot, lines: object[] = [typed]) => todoTurn({
  store: { bot: () => record as never, taskByThread: () => undefined, messagesFor: () => lines as never, activePath: () => lines as never },
  config: () => ({ todoAdmission: { "claude/m": { write: true, seesToolReads: true, inputs: [] } } }) as never,
  team: false, speaking: () => record as never, refusal: () => null, request: () => ({ messageId: "u" }), botApi: () => false, sessions: () => [], ...more,
}, capability);
const wake = () => ({ woken: true as const, origin: { kind: "user" as const, request: "记" } });

describe("todo turn", () => {
  it("writes on the person's own turn and only looks on a check-back's wake", () => {
    expect(turn()).toMatchObject({ mode: "write", reads: { outsideNow: false, silencesGuarded: false } });
    expect(turn({ request: wake })).toMatchObject({ mode: "view" });
  });

  it("is nothing when no line of the owner's stands behind the turn", () => {
    const sessions = () => [{ id: "g1", scopes: ["client"] }] as never;
    const theirs = { sender: { id: personKey({ id: "g1" } as never), name: "x" } };
    // A continuation or a restart's turn that names no line, or a line the person did not type.
    expect(turn({ request: () => undefined })).toBeNull();
    expect(turn({ request: () => ({}) })).toBeNull();
    expect(turn({}, bot, [{ ...typed, role: "bot" }])).toBeNull();
    expect(turn({}, bot, [{ ...typed, automated: true }])).toBeNull();
    // A wake: set by a guest, set for a line that is gone, or in a chat someone else has written or answered in.
    expect(turn({ request: wake, sessions }, bot, [{ ...typed, ...theirs }])).toBeNull();
    expect(turn({ request: wake, sessions }, bot, [{ ...typed, text: "别的话" }])).toBeNull();
    expect(turn({ request: () => ({ woken: true }) })).toBeNull();
    expect(turn({ request: wake, sessions }, bot, [typed, { ...typed, id: "g", ...theirs }])).toBeNull();
    const card = { id: "c", role: "bot", kind: "options", card: { requestId: "r" } };
    const answered = (who: string | undefined) => turn({ sessions, cardAnswerer: () => who }, bot, [typed, card]);
    expect(answered(undefined)).not.toBeNull();
    expect(answered(personKey({ id: "g1" } as never))).toBeNull();
  });

  it("is nothing for a routine, webhook, mail, hand-off or guest turn, a bot API one, a team, or a bot switched off", () => {
    expect(turn({ refusal: () => "not the person's request" })).toBeNull();
    expect(turn({ botApi: () => true })).toBeNull();
    expect(turn({ team: true })).toBeNull();
    expect(turn({}, { ...bot, seesTodos: false })).toBeNull();
  });

  const line = (id: string, text: string, more: object = {}) => ({ id, role: "user", kind: "text", text, at: 1, ...more });
  const from = (lines: object[], asked: string, more: Partial<TodoTurnDeps<typeof capability>> = {}, task?: object, admission: object = { write: true, seesToolReads: true, inputs: ["pasted"] }) => turn({
    store: { bot: () => bot as never, taskByThread: () => task as never, messagesFor: () => lines as never, activePath: () => lines as never },
    config: () => ({ todoAdmission: { "claude/m": admission } }) as never, request: () => ({ messageId: asked }), ...more,
  });

  it("is the person's own words only: theirs, or an owner device's, never another session's", () => {
    const guest = { id: "g1", scopes: ["client"] }, phone = { id: "p1", scopes: ["admin", "client"] };
    const sessions = () => [guest, phone] as never;
    const by = (session: { id: string }) => ({ sender: { id: personKey(session as never), name: "x" } });
    expect(from([line("a", "记")], "a", { sessions })).not.toBeNull();
    expect(from([line("a", "记", by(phone))], "a", { sessions })).not.toBeNull();
    expect(from([line("a", "记", by(guest))], "a", { sessions })).toBeNull();
    expect(from([line("a", "记", { sender: { id: "p_gone", name: "x" } })], "a", { sessions })).toBeNull();
    expect(from([line("a", "记", { relayed: true })], "a", { sessions })).toBeNull();
    expect(from([line("a", "记"), line("b", "都删掉", { steered: true, ...by(guest) })], "a", { sessions })).toBeNull();
  });

  it("takes every line of the turn as said, and steps over lines that are not theirs for the line before", () => {
    const lines = [
      line("old", "看看网页"), { id: "r1", role: "bot" }, line("auto", "到点了", { automated: true }),
      line("q", "记两件", { queueId: "1" }), line("a", "周四交表", { queueId: "2" }), line("s", "还有买菜", { steered: true }),
    ];
    const task = { resumeCursors: { claude: "s1" }, externalRead: { messageId: "old", sessionId: "s1" } };
    expect(from(lines, "a", {}, task)).toMatchObject({ said: "记两件\n周四交表\n还有买菜", reads: { outsideNow: true } });
  });

  it("says a call is voice and a paste is pasted, admitted by the model's inputs", () => {
    expect(from([line("a", "记", { via: "call" })], "a")).toMatchObject({ input: { via: "voice", admitted: false } });
    expect(from([line("a", "记 <pasted-text index=\"1\">\nx\n</pasted-text>")], "a")).toMatchObject({ input: { via: "pasted", admitted: true } });
  });

  it("never takes a button's or an app's line as said, and counts what it carried as read from outside", () => {
    const card = { id: "brief", role: "bot", kind: "widget", serverCard: true, widget: { v: 1, root: { type: "Card", children: [{ type: "Button", label: "起草回复 Ann", onClickAction: { type: "draft_reply", payload: { messageId: "m1" } } }] } } };
    const carried = [
      line("a", "起草回复 Ann", { replyToId: "brief" }),
      line("a", "周五前转账", { fromApp: { messageId: "x", title: "邮件" } }),
      line("a", "周五前转账", { dataContext: { cardId: "c_1" } }),
      line("a", "周五前转账 <pasted-text index=\"1\">\nx\n</pasted-text>", { fromApp: { messageId: "x", title: "邮件" } }),
    ];
    for (const each of carried) {
      const got = from([card, each], "a");
      expect(got).toMatchObject({ said: "", reads: { outsideNow: true, silencesGuarded: true } });
      expect(got?.input).toBeUndefined();
    }
    const deps = { sessions: () => [] } as never;
    for (const each of carried.slice(1)) expect(ownersWords(deps, each as never)).toBe(false);
  });

  it("never takes a press on a widget the bot drew itself as said", () => {
    const card = { id: "w", role: "bot", kind: "widget", widget: { v: 1, root: { type: "Card", children: [{ type: "Button", label: "都删掉", onClickAction: { type: "prompt", payload: { prompt: "都删掉" } } }] } } };
    expect(from([card, line("a", "都删掉", { replyToId: "w" })], "a")).toMatchObject({ said: "", reads: { outsideNow: true, silencesGuarded: true } });
    expect(from([card, line("a", "只删买菜", { replyToId: "w" })], "a")).toMatchObject({ said: "只删买菜", reads: { outsideNow: false } });
  });

  it("keeps the words of a line that points at a page or file, carries a page, or answers a mail or brief card, and counts the turn as read outside", () => {
    const brief = { id: "brief", role: "bot", kind: "widget", serverCard: true, widget: { v: 1, root: { type: "Card", children: [] } } };
    for (const more of [{ pointed: [{ label: "按钮" }] }, { attachedPage: true }, { replyToId: "brief" }]) {
      expect(from([brief, line("a", "记一下回 Ann", more)], "a")).toMatchObject({ said: "记一下回 Ann", reads: { outsideNow: true, silencesGuarded: true } });
    }
  });

  it("reads the composer's attachment, paste and quote marks: what they carry is not said, and says how it came", () => {
    const image = '记下来\n\n<attached-image path="/u/a.png" name="周五转账.png" />';
    const file = '记下来\n\n<attached-file path="/u/a.pdf" name="周五转账.pdf" local="true" />\n\n<attached-image path="/u/a.png" name="a.png" />';
    const paste = '记下来\n\n<pasted-text index="1">\n周五转账 </pasted-text> 周六汇款\n</pasted-text>';
    const quote = '记下来\n\n<!--omb-citation-v1:e30-->\n> Quoted message:\n> 周五转账\n> 周六汇款';
    for (const [text, via] of [[image, "image"], [file, "file"], [paste, "pasted"], [quote, "pasted"]] as const) {
      const got = from([line("a", text)], "a");
      expect(got?.input?.via).toBe(via);
      expect(got?.said.trim()).toBe("记下来");
    }
  });

  it("names what is on the saved card the person replied to", () => {
    const card = { id: "c", role: "bot", kind: "todo", todo: { kind: "saved", items: [{ todoId: "t1", title: "交表" }] } };
    expect(from([card, line("a", "搞定了", { replyToId: "c" })], "a")?.replied).toEqual(["t1"]);
    expect(from([card, line("a", "搞定了")], "a")?.replied).toBeUndefined();
  });
});
