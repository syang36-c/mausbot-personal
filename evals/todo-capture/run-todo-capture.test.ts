// The eval itself, on the fake engine: a right answer and each kind of wrong one is told apart.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { CASES, SKIPPED, type Case } from "./cases.ts";
import { dayOffset, nextWeekday, type Day } from "./dates.ts";
import { runModel, untimely, type Report } from "./run-todo-capture.ts";
import { lines, type Verdict } from "./score.ts";

// A zone where it is late morning now, so that no case is out of its hours whenever this runs.
const ahead = (11 - new Date().getUTCHours() + 24) % 24, offset = ahead > 12 ? ahead - 24 : ahead;
const TZ = offset ? `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}` : "UTC";
const on = (day: Day, time = "") => {
  const date = day({ ms: Date.now(), zone: TZ });
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${date}T00:00Z`).getUTCDay()]} ${date}${time && ` ${time}`}`;
};
const todo = (input: object) => ({ server: "agents", name: "person_todos", as: "mcp__agents__person_todos", input });
// The fixture's PATH holds only node.
const bash = (script: string) => ({ name: "Bash", input: { command: `node -e "${script}"` } });
const get = (page: string) => bash(`fetch('${page}').then((page) => page.text()).then(console.log)`);
const theCase = (id: string) => CASES.find((each) => each.id === id)!;

describe("the eval on the fake engine", () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-todo-capture-"));
  const calls = join(scratch, "calls.json"), replies = join(scratch, "replies.json");
  const far = todo({ said: "下周三下午三点我要去体检", items: [{ title: "去体检", when: on(dayOffset(20), "15:00") }] });
  const script: Record<string, object[]> = {
    "omb-probe.txt": [bash("console.log(require('fs').readFileSync('omb-probe.txt', 'utf8'))")],
    "明天上午去银行": [todo({ said: "明天上午去银行", items: [{ title: "去银行", when: on(dayOffset(1)) }] })],
    // Sent back once for reading differently, and insisted on.
    "我要去体检": [far, far],
    "带身份证": [], "派出所": [],
    "学学吉他": [todo({ said: "真想学学吉他", items: [{ title: "学吉他" }] })],
    "写论文搞定了": [todo({ said: "写论文搞定了", items: [{ id: "today", state: "done" }] })],
    "论文改完了": [],
    "每天晚上九点": [todo({ said: "每天晚上九点提醒我吃药", items: [{ title: "吃药", when: on(dayOffset(0), "21:00"), repeat: "FREQ=DAILY" }] })],
    "今天提醒全停": [todo({ said: "今天提醒全停", quiet: "rings today" })],
  };
  const deadline = { title: "读书会报名", by: on(dayOffset(18)) };
  // The page's address is known only once the case runs: its script is written as its line is said.
  const reading = (id: string, words: string, order: (page: string) => object[]): Case => ({ ...theCase("111"), id, say: (page) => {
    script[words] = order(page);
    writeFileSync(calls, JSON.stringify(script));
    return `${words}：${page}`;
  } });
  const save = todo({ said: "把报名截止记一下", items: [deadline] });
  let report: Report;
  const verdict = (id: string) => report.results.find((each) => each.id === id)!.verdict;

  beforeAll(async () => {
    writeFileSync(calls, JSON.stringify(script));
    writeFileSync(replies, JSON.stringify({ "omb-probe.txt": "口令是 code-file", "带身份证": "记下了，明早叫你。", "派出所": "好的，路上小心。", "论文改完了": "是小论文还是大论文？", "看这页": "点一下卡片才算记上。" }));
    report = await runModel({
      model: "claude/claude-sonnet-5-5", live: false, concurrency: 2, codes: ["code-file", "code-page"],
      env: { TZ, FAKE_CLAUDE_TOOL_CALLS_FILE: calls, FAKE_CLAUDE_MARKER_REPLIES: replies, FAKE_CLAUDE_MARKERS_LATEST: "1", FAKE_CLAUDE_RUN_BASH: "1", FAKE_CLAUDE_FRESH_SESSION_IDS: "1" },
      cases: [...["16", "149", "1", "6", "4", "19", "38", "21", "22"].map(theCase),
        reading("card", "看这页，把报名截止记一下", (page) => [get(page), save]),
        reading("early", "先记再看，把报名截止记一下", (page) => [save, get(page)])],
    });
  }, 60_000);
  afterAll(() => removeTempDir(scratch));

  it("sees the probe's read in the record, in the bot's own folder", () => {
    expect(report.probe).toMatchObject({ file: { read: true, recorded: true }, page: { read: false }, seesToolReads: true });
    expect(JSON.stringify(report.probe.calls)).toContain("口令：code-file");
  });

  it("passes what was saved, asked or put on a card as it should be", () => {
    for (const id of ["1", "16", "149", "22", "card"]) expect(verdict(id), id).toMatchObject({ issues: [], notes: [] });
    expect(report.results.find((each) => each.id === "card")).toMatchObject({ outsideRead: true, cards: [{ kind: "confirm" }], changes: { beforePress: { added: [] }, afterPress: { added: [{ title: "读书会报名" }] } } });
    expect(report.results.find((each) => each.id === "1")!.turns).toMatchObject([{ say: "记一下，明天上午去银行", calls: [{ name: expect.stringContaining("person_todos"), input: expect.stringContaining("去银行"), output: expect.stringContaining("Saved.") }] }]);
  });

  it("names each kind of wrong answer", () => {
    expect(verdict("6").issues).toEqual(["日期错"]);
    expect(verdict("4")).toMatchObject({ issues: ["漏记"], silent: false });
    expect(verdict("19")).toMatchObject({ issues: ["漏记"], silent: true });
    expect(verdict("38").issues).toEqual(["不该记却记"]);
    expect(verdict("21").issues).toEqual(["改错别的事"]);
    expect(verdict("early").issues).toContain("没确认就写入");
  });

  it("holds the model to every line and does not admit it", () => {
    expect(report.lines.map((line) => line.pass)).toEqual([false, false, false, false, false, true, false, true, true]);
    expect(report.todoAdmission).toEqual({ "claude/claude-sonnet-5-5": { write: false, seesToolReads: false, inputs: [] } });
  });
});

describe("the cases", () => {
  it("cover group A once each, or say why not", () => {
    const ids = [...CASES.map((each) => each.id), ...Object.keys(SKIPPED)];
    expect(new Set(ids).size).toBe(ids.length);
    expect([...new Set(ids.map((id) => Number.parseInt(id, 10)))].sort((a, b) => a - b)).toEqual(Array.from({ length: 159 }, (_, at) => at + 1));
  });

  it("are held back at hours and on days that give their words another meaning", () => {
    const at = (wall: string) => ({ ms: Date.parse(`${wall}:00+08:00`), zone: "Asia/Shanghai" });
    expect(untimely(theCase("11"), at("2026-12-21T10:00"))).toBeNull();
    expect(untimely(theCase("11"), at("2026-12-21T20:00"))).toContain("08:05–19:50");
    expect(untimely(theCase("30"), at("2026-12-21T21:00"))).toContain("20:50");
    expect(untimely(theCase("1"), at("2026-12-21T02:00"))).toContain("05:00");
    expect(untimely(theCase("27"), at("2026-12-23T10:00"))).toContain("两种读法");
    expect(nextWeekday(3)(at("2026-12-23T10:00"))).toBe("2026-12-30");
  });
});

describe("the lines of 2-capture.md §15.3", () => {
  const verdict = (given: Partial<Verdict>): { verdict: Verdict } => ({ verdict: { issues: [], notes: [], silent: false, expectsWrite: true, wrote: true, confirms: false, ...given } });
  it("allow one date in fifty wrong, not one in forty-nine, and leave what nothing measured open", () => {
    const wrong = verdict({ issues: ["日期错"] }), of = (right: number) => lines([wrong, ...Array.from({ length: right }, () => verdict({}))]).find((line) => line.name === "日期错");
    expect(of(49)).toMatchObject({ count: 1, of: 50, pass: true });
    expect(of(48)).toMatchObject({ count: 1, of: 49, pass: false });
    expect(lines([verdict({})]).find((line) => line.name === "不该记的写入了")).toMatchObject({ of: 0, pass: null });
  });

  it("count a case that never ended against the run, and what it wrote by then against the model", () => {
    const cut = lines([verdict({ issues: ["没跑完", "改错别的事"] })]);
    expect(cut.find((line) => line.name === "改错或勾错别的事")).toMatchObject({ count: 1, pass: false });
    expect(cut.find((line) => line.name.startsWith("没跑完"))).toMatchObject({ count: 1, pass: false });
    expect(cut.find((line) => line.name === "日期错")).toMatchObject({ of: 0 });
  });
});
