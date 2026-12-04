import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { askKb, type KbPage } from "@/lib/kb";
import type { KbTarget } from "@/lib/kb-markdown";
import { api } from "@/state/api";
import { KbMarkdown } from "./KbMarkdown";

import { CONTROL } from "./KbTable";
const SAVE_BACK = "把上面的回答整理成一页存进 wiki，并更新目录和日志";
type Job = { state: string; version: string };
type Asked = { botId: string; threadId: string };
type Phase = { kind: "idle" } | { kind: "waiting" } | { kind: "answer"; text: string } | { kind: "unfinished" } | { kind: "noSteward" } | { kind: "refused"; reason: string };

/** Asks the steward in a new task and follows its job until the turn ends; the answer is drawn like a page, its sources as links. */
export function KbAsk({ pages, onOpen, onOpenConversation, noSteward = false, active = false }: { pages: readonly KbPage[]; onOpen: (target: KbTarget) => void; onOpenConversation: (botId: string, threadId: string) => void; noSteward?: boolean; active?: boolean }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<Asked | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [saveBack, setSaveBack] = useState<{ kind: "idle" | "sending" | "sent" } | { kind: "failed"; message: string }>({ kind: "idle" });
  const run = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (active) box.current?.focus(); }, [active]);
  useEffect(() => () => { run.current += 1; }, []);

  const follow = async (target: Asked, since: number, mine: number) => {
    let version = "";
    for (;;) {
      const job = await api<Job>(`/api/threads/${target.threadId}/job?since=${since}&wait=25000${version ? `&version=${encodeURIComponent(version)}` : ""}`);
      if (run.current !== mine) return;
      if (job.state === "running") { version = job.version; continue; }
      if (job.state !== "completed") return setPhase({ kind: "unfinished" });
      const { messages } = await api<{ messages: { role: string; kind: string; text?: string }[] }>(`/api/threads/${target.threadId}/messages?limit=20`);
      const last = messages.findLast((message) => message.role === "bot" && message.kind === "text");
      if (run.current === mine) setPhase(last?.text ? { kind: "answer", text: last.text } : { kind: "unfinished" });
      return;
    }
  };
  const save = async (target: Asked) => {
    const mine = run.current;
    setSaveBack({ kind: "sending" });
    try {
      await api(`/api/bots/${target.botId}/messages`, { method: "POST", body: JSON.stringify({ text: SAVE_BACK, threadId: target.threadId }) });
      if (run.current === mine) setSaveBack({ kind: "sent" });
    } catch (error) {
      if (run.current === mine) setSaveBack({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  };
  const submit = async () => {
    if (!question.trim()) return;
    const mine = ++run.current;
    setAsked(null);
    setSaveBack({ kind: "idle" });
    setPhase({ kind: "waiting" });
    try {
      const { botId, threadId, since } = await askKb(question);
      if (run.current !== mine) return;
      setAsked({ botId, threadId });
      await follow({ botId, threadId }, since, mine);
    } catch (error) {
      if (run.current !== mine) return;
      // Refused before any conversation took it: the reason is all there is to show.
      setPhase((error as { body?: { code?: string } }).body?.code === "no-steward" ? { kind: "noSteward" } : { kind: "refused", reason: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {phase.kind === "idle" && <p className="text-[13px] text-ink-secondary">{t(noSteward ? "kb.ask.noSteward" : "kb.ask.empty")}</p>}
        {phase.kind === "waiting" && <p className="text-[13px] text-ink-secondary">{t("kb.ask.waiting")}</p>}
        {phase.kind === "noSteward" && <p className="text-[13px] text-ink-secondary">{t("kb.ask.noSteward")}</p>}
        {phase.kind === "refused" && <p role="alert" className="text-[13px] text-danger">{phase.reason}</p>}
        {phase.kind === "unfinished" && (
          <p className="text-[13px] text-ink-secondary">
            {t("kb.ask.unfinished")}
            {asked && <button type="button" data-kb-open-conversation onClick={() => onOpenConversation(asked.botId, asked.threadId)} className="ms-2 text-accent hover:underline">{t("kb.ask.open")}</button>}
          </p>
        )}
        {phase.kind === "answer" && asked && (
          <>
            <KbMarkdown path="index.md" text={phase.text} pages={pages} onOpen={onOpen} />
            <button type="button" data-kb-save disabled={saveBack.kind === "sending"} onClick={() => void save(asked)} className={`${CONTROL} self-start hover:bg-raised`}>{t("kb.ask.save")}</button>
            {saveBack.kind === "sent" && <p className="text-[13px] text-ink-secondary">{t("kb.ask.sent")}</p>}
            {saveBack.kind === "failed" && <p className="text-[13px] text-danger">{saveBack.message}</p>}
          </>
        )}
      </div>
      <div className="flex items-end gap-2 border-t border-hairline/35 p-3">
        <textarea ref={box} value={question} rows={2} aria-label={t("kb.ask.placeholder")} placeholder={t("kb.ask.placeholder")} onChange={(event) => setQuestion(event.target.value)}
          className={`${CONTROL} min-h-[calc(2lh+10px)] max-h-[calc(6lh+10px)] min-w-0 flex-1 resize-none [field-sizing:content]`} />
        <button type="button" data-kb-ask disabled={noSteward || !question.trim() || phase.kind === "waiting"} onClick={() => void submit()} className={`${CONTROL} hover:bg-raised`}>{t("kb.ask.send")}</button>
      </div>
    </div>
  );
}
