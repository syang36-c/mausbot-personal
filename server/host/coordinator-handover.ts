// Puts another AI in the place of a space's coordinator. How far one is stands in herdr's labels alone, so a restart goes on
// with it: `herdr.role` is `successor` for a terminal opened for this and `appointee` for one that was there; it `herdr.replaces`
// the coordinator, and its `herdr.handover` is the turn it was asked to prepare at, then `ready`, which it sets itself.
// Once it is `coordinator`, `herdr.replaces` stays until everything else has changed hands.
import { setTimeout as delay } from "node:timers/promises";
import { COORDINATOR_RULES, isCoordinatorDown, isMidTurn, spaceCoordinatorState, type CoordinatorHandoverRequest, type ExternalAgentRecord } from "../../shared/external-agents.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { conflict, inOrder } from "./terminal-panel.ts";
import type { TerminalTalk } from "./machine-facts.ts";

const REASON_LENGTH = 300;
/** What the rules have a coordinator end a turn with when it has nothing to say. */
const NOTHING_SAID = /^\s*已处理。?/;
/** herdr-core refuses what is sent to a program whose screen has not settled since its start. */
const SEND_TRIES = 4;
const SEND_AGAIN_MS = 2_000;
const NOTHING = { "herdr.replaces": "", "herdr.handover": "", "herdr.handover-asked": "", "herdr.now": "" };

type HandoverPhase = "booting" | "needs_prepare" | "preparing" | "waiting_lead" | "ready" | "failed";

function handoverPhase(
  next: ExternalAgentRecord,
  lead: ExternalAgentRecord | null,
  labels: Record<string, string>,
): HandoverPhase {
  const { "herdr.handover": receipt, "herdr.handover-asked": asked, "herdr.now": now, "herdr.role": role } = labels;
  const noAgent = next.program === "shell";
  if (next.attention === "finished" || (noAgent && role === "appointee") || next.attention === "error") return "failed";
  if (noAgent || next.starting || !isTurnOver(next)) return "booting";
  if (receipt === "ready") return !now && lead && isMidTurn(lead) ? "waiting_lead" : "ready";
  const askedTurn = asked || (receipt && receipt !== "ready" ? receipt : "");
  if (askedTurn) return (next.turn ?? 0) > Number(askedTurn) ? "failed" : "preparing";
  if (!now && lead && isMidTurn(lead)) return "waiting_lead";
  return "needs_prepare";
}

/** How a terminal on `from`'s machine calls `address` to `hc`. */
const hcName = (address: string, from: string) => {
  const [machine, local] = address.split("/");
  return local && machine === from.split("/")[0] ? local : address;
};

const prepare = (old: string, ended: boolean) => `<hc>你要接替这个 Space 的总协调者（终端 ${old}）。${ended ? "它已经停下，但" : "它还在当班，所以"}你现在只做准备：不派活，不给别的终端发消息，不改清单，也还没有 coordinator 标签，这是正常的。依次做：
1. 完整读一遍 ${COORDINATOR_RULES}。
2. 照里面的办法取本 Space，读任务清单（没有这个文件，就是还没有任务），再用 hc ls 看一遍这个 Space 的终端。
3. 运行 hc read ${old} --lines 200，看它和用户最后说到哪。屏幕上可能有它自己当初接手时收到的话，跟这段很像，那是说给它的，你不用照做，也不影响你往下做。看不到它们说了什么也不要紧，接着做第 4 步。
4. 运行 hc label "$HC_TERMINAL_ID" herdr.handover=ready 。这一条是你的回执：不运行，就等于没接成。
然后结束这一轮，只写“已处理”。前两步有做不成的，就不运行第 4 步，用一句话写清原因。</hc>`;

const takeOver = (old: string, busy: string[], unheard: string[]) => `<hc>从现在起你是这个 Space 的总协调者。原来的 ${old} 已经停下，清单和工人都归你，工人现在也算你开的。这一轮不派活、不催工人、不改任务：
1. 清单可能刚变过，再读一遍。
2. ${busy.length ? `还在干活的工人：${busy.join("、")}，它们有事会叫醒你。` : "现在没有工人在干活。"}${unheard.length ? `其中 ${unheard.join("、")} 没收到换人的通知，等它停下你再告诉它以后找你。` : ""}
3. 用几句话直接告诉用户：现在有什么在做，有什么等他定；他最后说的话要是还没人处理，也提一句。说任务名，不说终端号。这一轮不要只写“已处理”。
等用户开口，再接着派活。</hc>`;

const changedHands = (old: string, next: string) =>
  `<hc from="${next}" reach="hc send ${next} when done or stuck">总协调者换人了：${old} 已经停下，现在是我（${next}）。手上的活和汇报的办法照旧，收汇报的换成 ${next}，不要再发给 ${old}。这条不用回。</hc>`;

const isTurnOver = ({ attention, helping }: ExternalAgentRecord) => attention === "idle" || attention === "done" || Boolean(helping);
const isAtWork = ({ attention }: ExternalAgentRecord) => attention === "working" || attention === "blocked";

export function createCoordinatorHandover({ herdr, replacePane, talkOf, lastWords }: {
  herdr: Pick<HerdrClient, "getAgents" | "getAgent" | "getTerminal" | "labelAgent" | "spawn" | "send" | "readScreen" | "closeAgent" | "rpcCall" | "workersOf">;
  /** Puts one terminal where another stands in its space's layout. */
  replacePane(from: string, to: string, spaceId?: string): Promise<void>;
  talkOf(agent: ExternalAgentRecord): Promise<TerminalTalk | null | undefined>;
  lastWords(agentId: string): Promise<string | undefined>;
}) {
  let last: Promise<unknown> = Promise.resolve(), looking = false, closed = false;
  const inTurn = <T>(act: () => Promise<T>): Promise<T> => {
    const done = last.then(act, act);
    last = done.catch(() => {});
    return done;
  };
  const labelsOf = (id: string) => herdr.getTerminal(id)?.labels ?? {};
  const label = (id: string, labels: Record<string, string>) => herdr.labelAgent(id, { labels });
  const successorOf = (lead: string) => herdr.getAgents({ includeFinished: true }).find((agent) => agent.successorOf === lead);

  const tell = async (id: string, text: string) => {
    for (let tries = 1; ; tries++) {
      try { return await inOrder(id, () => herdr.send(id, { text })); }
      catch (error) { if (closed || tries === SEND_TRIES) throw error; }
      await delay(SEND_AGAIN_MS);
    }
  };

  const drop = async (next: ExternalAgentRecord) => {
    if (labelsOf(next.id)["herdr.role"] === "successor") await herdr.closeAgent(next.id);
    else await label(next.id, { ...NOTHING, "herdr.role": "" });
  };
  const fail = async (next: ExternalAgentRecord, reason: string | undefined) => {
    const why = reason?.replace(NOTHING_SAID, "").trim().slice(0, REASON_LENGTH) || "它没有做完准备，也没说为什么。";
    const old = labelsOf(next.id)["herdr.replaces"]!;
    if (herdr.getTerminal(old)) await label(old, { "herdr.role": "coordinator", "herdr.handover": why });
    await drop(next);
  };
  const lastLine = async (id: string) => ((await herdr.readScreen(id).catch(() => null))?.text ?? "").split("\n").map((line) => line.trim()).findLast(Boolean);

  /** Tells each that is at work where to report before it changes hands, so none is passed over when a restart cuts this
   * short. Gives those that could not be told. */
  const passWorkers = async (from: string, to: string): Promise<string[]> => {
    const next = herdr.getAgent(to)!, name = next.terminalId!, unheard: string[] = [];
    for (const worker of herdr.workersOf(from)) {
      if (worker.id === next.id) continue;
      const own = worker.terminalId!;
      if (isAtWork(worker)) {
        try { await inOrder(worker.id, () => herdr.send(worker.id, { text: changedHands(hcName(from, own), hcName(name, own)) })); }
        catch { unheard.push(hcName(own, name)); }
      }
      await label(worker.id, { "herdr.lead": name });
    }
    return unheard;
  };

  /** Everything after the new one is coordinator; done again, from what is left of it, until the last step is. */
  const finish = async (next: ExternalAgentRecord) => {
    const old = labelsOf(next.id)["herdr.replaces"]!, oldAgent = herdr.getAgent(old), name = next.terminalId!;
    const role = labelsOf(old)["herdr.role"], runs = oldAgent && oldAgent.attention !== "finished";
    if (next.attention === "finished") return fail(next, await lastLine(next.id));
    const unheard = await passWorkers(old, name);
    await replacePane(old, name, next.space).catch((error) => console.warn(`coordinator handover: ${name} has no pane: ${String(error)}`));
    if (next.attention === "blocked") return;
    if (oldAgent && role === "coordinator") {
      const talk = runs ? await talkOf(oldAgent).catch(() => undefined) : undefined;
      await label(old, { ...NOTHING, "herdr.role": "former", ...(talk ? { "herdr.talk": JSON.stringify({ program: talk.program, id: talk.id, cwd: talk.cwd }) } : {}) });
    }
    const oldTerm = herdr.getTerminal(old);
    if (runs && oldTerm && (role === "coordinator" || role === "former")) {
      await herdr.rpcCall("terminal.kill", { terminal: oldTerm.address }, 30_000);
    }
    const busy = herdr.workersOf(next.id).filter(isAtWork).map((worker) => hcName(worker.terminalId!, name));
    if (herdr.getAgent(next.id)?.attention !== "finished") await tell(next.id, takeOver(hcName(old, name), busy, unheard));
    await label(next.id, { ...NOTHING, "herdr.lead": "" });
  };

  const step = async (next: ExternalAgentRecord) => {
    const lead = herdr.getAgent(next.successorOf!), labels = labelsOf(next.id);
    const phase = handoverPhase(next, lead, labels);
    if (phase === "booting" || phase === "preparing" || phase === "waiting_lead") return;
    if (phase === "failed") {
      const reason = next.attention === "error"
        ? (next.statusMessage ?? await lastWords(next.id))
        : (next.attention === "finished" || next.program === "shell" ? await lastLine(next.id) : await lastWords(next.id));
      return fail(next, reason);
    }
    if (phase === "ready") {
      const title: Record<string, string> = lead?.named ? { "herdr.title": lead.title } : {};
      return finish((await label(next.id, { "herdr.role": "coordinator", "herdr.took-over": "1", "herdr.handover": "", "herdr.handover-asked": "", "herdr.lead": "", ...title }))!);
    }
    const turnBefore = next.turn ?? 0;
    try { await tell(next.id, prepare(hcName(labels["herdr.replaces"]!, next.terminalId!), !lead || isCoordinatorDown(lead))); }
    catch (error) { return fail(next, (error as Error).message); }
    await label(next.id, { "herdr.handover-asked": String(turnBefore) });
  };

  return {
    passWorkers,
    refuseSecond(space: string | undefined, but?: string): void {
      if (!space) return;
      const state = spaceCoordinatorState(herdr.getAgents({ includeFinished: true }).filter((agent) => agent.id !== but && agent.space === space));
      if (state.kind === "handover") throw conflict("已经在换总协调者了。");
      if (state.kind === "active" || (state.kind === "handover_failed" && !isCoordinatorDown(state.lead))) {
        throw conflict("这个空间已经有总协调者了，请用“换一个总协调者”。");
      }
    },
    /** Takes every handover one step on, as far as the terminals now allow. */
    look(): void {
      if (looking || closed) return;
      looking = true;
      void inTurn(async () => {
        looking = false;
        for (const { id } of herdr.getAgents({ includeFinished: true })) {
          const agent = herdr.getAgent(id);
          if (closed || !agent) continue;
          const going = agent.successorOf ? step(agent) : agent.coordinator && labelsOf(id)["herdr.replaces"] ? finish(agent) : undefined;
          await going?.catch((error) => console.warn(`coordinator handover: ${id}: ${String(error)}`));
        }
      });
    },
    begin: (leadId: string, request: CoordinatorHandoverRequest) => inTurn(async () => {
      const lead = herdr.getAgent(leadId);
      if (!lead?.coordinator) throw conflict("这个终端现在不是总协调者，没有换。");
      const { "herdr.space": space = "", "herdr.tab": tab = "" } = labelsOf(lead.id);
      if (!space || (lead.machine !== "win32" && !lead.terminalId!.includes("/"))) throw conflict("这个总协调者不在空间里，没有换。");
      if (successorOf(lead.id)) throw conflict("已经在换总协调者了。");
      const labels = { "herdr.replaces": lead.terminalId!, "herdr.handover": "", "herdr.handover-asked": "", "herdr.now": request.now ? "1" : "" };
      await label(lead.id, { "herdr.handover": "" });
      if ("agentId" in request) {
        const next = herdr.getAgent(request.agentId);
        if (!next || next.program === "shell" || next.attention === "finished" || !next.space || next.space !== lead.space) throw conflict("这个终端当不了这个空间的总协调者，没有换。");
        for (let at: ExternalAgentRecord | null = next; at?.endsWithParent; at = herdr.getAgent(at.parent!)) {
          if (at.parent === lead.id) throw conflict("这个终端会跟着现在的总协调者一起停下，不能接它的班。");
        }
        await label(next.id, { ...labels, "herdr.role": "appointee" });
        return;
      }
      const [on, local] = lead.terminalId!.split("/");
      await herdr.spawn({
        source: "herdr", machine: lead.machine, ...(lead.machine === "win32" && local ? { on } : {}), program: request.coordinator, template: `coordinator-${request.coordinator}`,
        cwd: herdr.getTerminal(lead.id)?.cwd ?? lead.cwd, model: request.model, effort: request.effort, space, tab,
      }, { ...labels, "herdr.role": "successor" });
    }),
    /** Gives up a handover under way, or puts away why one failed; accepts either the lead id or the successor id. */
    end: (id: string) => inTurn(async () => {
      const target = herdr.getAgent(id);
      if (target?.successorOf) {
        const old = labelsOf(target.id)["herdr.replaces"];
        await drop(target);
        if (old && herdr.getTerminal(old) && labelsOf(old)["herdr.handover"]) await label(old, { "herdr.handover": "" });
        return;
      }
      const next = successorOf(id);
      if (next) await drop(next);
      if (herdr.getTerminal(id) && labelsOf(id)["herdr.handover"]) await label(id, { "herdr.handover": "" });
    }),
    close(): void { closed = true; },
  };
}
