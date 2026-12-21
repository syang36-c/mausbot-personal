import { ArrowUp, ArrowUpRight, Bot, Check, Clock3 } from "lucide-react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MENU_META, MENU_ROW } from "@/components/menu-recipe";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { askKb, type KbPage } from "@/lib/kb";
import { resolveKbHref, splitFrontmatter, type KbTarget } from "@/lib/kb-markdown";
import { api } from "@/state/api";
import { KbMarkdown } from "./KbMarkdown";
import { DARK_FIELD_BORDER } from "./KbTable";

const SAVE_BACK = "把上面的回答整理成一页存进 wiki，并更新目录和日志";
type Job = { state: string; version: string };
type Asked = { botId: string; threadId: string };
type Phase = { kind: "idle" } | { kind: "waiting" } | { kind: "answer"; text: string } | { kind: "unfinished" } | { kind: "noSteward" } | { kind: "refused"; reason: string };

function citedPages(text: string) {
  const tree = fromMarkdown(splitFrontmatter(text).body);
  const definitions = new Map<string, string>();
  const citations = new Set<string>();
  function visit(node: (typeof tree.children)[number]) {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === "linkReference" && /^\d+$/.test(node.identifier)) citations.add(node.identifier);
    if ("children" in node) node.children.forEach(visit);
  }
  tree.children.forEach(visit);
  return [...citations].flatMap((number) => {
    const href = definitions.get(number);
    if (!href || href.startsWith("#")) return [];
    const target = resolveKbHref("index.md", href);
    return target.kind === "page" || target.kind === "pdf" ? [{ number, target }] : [];
  });
}

export function KbAsk({ pages, onOpen, onOpenConversation, noSteward = false, active = false }: { pages: readonly KbPage[]; onOpen: (target: KbTarget) => void; onOpenConversation: (botId: string, threadId: string) => void; noSteward?: boolean; active?: boolean }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<Asked | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [saveBack, setSaveBack] = useState<{ kind: "idle" | "sending" | "sent" } | { kind: "failed"; message: string }>({ kind: "idle" });
  const run = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const sources = useMemo(() => phase.kind === "answer" ? citedPages(phase.text) : [], [phase]);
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
      setPhase((error as { body?: { code?: string } }).body?.code === "no-steward" ? { kind: "noSteward" } : { kind: "refused", reason: error instanceof Error ? error.message : String(error) });
    }
  };

  const needsSteward = noSteward || phase.kind === "noSteward";
  const showHint = needsSteward || phase.kind === "idle";
  const waiting = phase.kind === "waiting";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col text-[13px] leading-[18px] text-ink-secondary">
      <div className={cn("mx-3 mt-3 flex shrink-0 items-end gap-2 rounded-lg border border-hairline/60 py-2 ps-3 pe-2 focus-within:border-focus", DARK_FIELD_BORDER)}>
        <textarea ref={box} dir="auto" value={question} rows={2} aria-label={t("kb.ask.placeholder")} placeholder={t("kb.ask.question")}
          aria-describedby={showHint ? hintId : undefined} onChange={(event) => setQuestion(event.target.value)}
          className="max-h-[6lh] min-h-10 min-w-0 flex-1 resize-none bg-transparent leading-5 text-ink placeholder:text-ink-tertiary [field-sizing:content]" />
        <button type="button" data-kb-ask aria-label={t("kb.ask.send")} title={t("kb.ask.send")} aria-busy={waiting}
          disabled={noSteward || !question.trim() || waiting} onClick={() => void submit()} className="ui-icon-button ui-button-primary shrink-0 rounded-full touch:size-10">
          <ArrowUp size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 [overflow-wrap:anywhere]">
        {showHint && (
          <p id={hintId} role="status" className="flex items-start gap-2 text-pretty">
            {needsSteward && <Bot size={16} aria-hidden="true" className="shrink-0" />}
            {t(needsSteward ? "kb.ask.noSteward" : "kb.ask.empty")}
          </p>
        )}
        {waiting && <p role="status" className="flex items-center gap-2"><Clock3 size={14} aria-hidden="true" />{t("kb.ask.waiting")}</p>}
        {phase.kind === "refused" && (
          <p role="alert" className="text-danger">{t("kb.ask.failed")}<bdi className="mt-1 block text-[12px] leading-4 text-ink-secondary">{phase.reason}</bdi></p>
        )}
        {phase.kind === "unfinished" && <p role="status">{t("kb.ask.unfinished")}</p>}
        {phase.kind === "answer" && (
          <div dir="auto" aria-live="polite" className="leading-5 [&_a[href]]:text-ink [&_a[href]]:underline [&_a[href]]:decoration-ink-tertiary [&_a[href]]:hover:decoration-ink">
            <KbMarkdown path="index.md" text={phase.text} pages={pages} onOpen={onOpen} />
          </div>
        )}
        {sources.length > 0 && (
          <section className="-mx-2">
            <h3 className="mb-1 px-2 font-medium">{t("kb.ask.sources")}</h3>
            {sources.map(({ number, target }) => {
              const title = pages.find((page) => page.path === target.path)?.title || target.path.split("/").at(-1);
              const location = target.kind === "pdf" ? t("fileComments.page", { page: target.page }) : target.anchor;
              return (
                <button key={number} type="button" data-kb-citation={number} onClick={() => onOpen(target)} className={cn(MENU_ROW, "h-8")}>
                  <span className="min-w-4 text-[12px] tabular-nums text-ink-tertiary">{number}</span>
                  <bdi title={title} className="flex-1 truncate font-medium">{title}</bdi>
                  {location && <bdi title={location} className={MENU_META}>{location}</bdi>}
                </button>
              );
            })}
          </section>
        )}
        {asked && (
          <div className="flex flex-wrap items-center gap-2">
            {phase.kind === "answer" && (
              <button type="button" data-kb-save disabled={saveBack.kind === "sending"} aria-busy={saveBack.kind === "sending"}
                onClick={() => void save(asked)} className="ui-button ui-button-md touch:min-h-10">{t("kb.ask.save")}</button>
            )}
            <button type="button" data-kb-open-conversation aria-label={t("kb.ingest.openConversation")}
              onClick={() => onOpenConversation(asked.botId, asked.threadId)} className="ui-button ui-button-md ui-button-ghost">
              {t(phase.kind === "unfinished" ? "kb.ask.open" : "kb.ingest.openConversation")}
              <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
            </button>
          </div>
        )}
        {saveBack.kind === "sent" && <p role="status" className="flex items-center gap-1.5 text-[12px] leading-4"><Check size={14} aria-hidden="true" />{t("kb.ask.sent")}</p>}
        {saveBack.kind === "failed" && (
          <p role="alert" className="text-danger">{t("kb.ask.saveFailed")}<bdi className="mt-1 block text-[12px] leading-4 text-ink-secondary">{saveBack.message}</bdi></p>
        )}
      </div>
    </div>
  );
}
