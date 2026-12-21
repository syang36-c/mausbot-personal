import { Check, ChevronRight, Circle, X } from "lucide-react";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "@/state/api";
import type { Message } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useCopyFeedback } from "@/lib/copy-text";
import { StepDetailsContext } from "@/lib/transcript-follow";
import { placeLabelKey, type Place } from "@/lib/place";
import { nameIsCommand } from "@/lib/verify-steps";
import { useAdvancedMode } from "@/lib/interface-mode";
import { toolStepLabel } from "@/lib/tool-step-label";
import { isNoticeCode, routineLineText } from "@/lib/activity-text";
import type { MessageAttachmentContext } from "./AttachmentPreview";
import { PlaceIcon } from "./PlaceIcon";
import { CopyFeedbackIcon } from "./CopyFeedbackIcon";
import { WorkingDots } from "./WorkingIndicator";
import { SubagentList, SubagentMark } from "./SubagentActivity";
import type { SubagentRecord } from "../../shared/subagents";

function ToolHeading({ field, text, preview }: { field: "input" | "output"; text?: string; preview?: boolean }) {
  const { state, copy } = useCopyFeedback(text ?? "");
  const action = t(preview ? "toolDetail.copyPreview" : field === "input" ? "toolDetail.copyInput" : "toolDetail.copyOutput");
  const feedback = state === "idle" ? "" : t(state === "copied" ? "chat.copyMessageDone" : "common.copyFailed");
  return (
    <div className="mb-1 flex items-center justify-between text-[11px] font-medium">
      {t(field === "input" ? "toolDetail.input" : "toolDetail.output")}
      {text?.trim() && <button type="button" onClick={copy} aria-label={feedback || action} title={feedback || action}
        className="inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <CopyFeedbackIcon state={state} />
        <span aria-live="polite">{feedback || (preview && action)}</span>
      </button>}
    </div>
  );
}

/** Which stored message a step is: a clipped step (its output cut short in conversation pages) loads the rest from it. */
export function ToolActivity({ tool, place = null, live = false, source, subagents = [] }: { tool: NonNullable<Message["tool"]>; place?: Place | null; live?: boolean; source?: MessageAttachmentContext; subagents?: readonly SubagentRecord[] }) {
  const details = use(StepDetailsContext);
  const id = source?.messageId;
  const [expanded, setExpanded] = useState(() => Boolean(id && details?.openTools.has(id)));
  const [attempt, retry] = useState(0);
  const full = useFullOutput(expanded && tool.clipped ? source : undefined, tool.output, attempt);
  const output = full.output ?? tool.output;
  const preview = Boolean(tool.clipped && full.state !== "done");
  const outputRef = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (!expanded || !details || !id || !outputRef.current || preview) return;
    outputRef.current.scrollTop = details.openTools.get(id) ?? 0;
  }, [details, id, expanded, preview]);
  const failed = tool.ok === false;
  const advanced = useAdvancedMode();
  const notice = isNoticeCode(tool.nameCode);
  const summary = routineLineText(tool.summaryCode, tool.summary ?? "", tool.summaryParams);
  const problem = failed ? tool.problem : undefined;
  const label = problem ?? (advanced && !notice ? tool.label ?? tool.name : toolStepLabel(tool));
  const input = tool.input ?? (tool.summary ? summary : notice ? label : tool.name);
  const status = tool.ok === undefined ? (live ? t("toolDetail.running") : t("toolDetail.unverified")) : failed ? t("toolDetail.failed") : t("toolDetail.completed");
  return (
    <details open={details ? expanded : undefined} onToggle={(event) => setExpanded(event.currentTarget.open)} className="group/tool w-fit max-w-full rounded-xl border border-hairline/40 bg-panel text-[13px] open:w-[min(38rem,100%)]" data-testid="tool-activity">
      <summary
        role="button"
        data-transcript-toggle=""
        onClick={details ? (event) => {
          event.preventDefault();
          if (id) {
            if (expanded) {
              details.openTools.delete(id);
              details.openGroups.delete(id);
            } else {
              details.openTools.set(id, 0);
              details.openGroups.add(id);
            }
          }
          setExpanded(!expanded);
        } : undefined}
        aria-expanded={expanded}
        aria-label={t("toolDetail.label", { name: label, status })}
        className={cn("flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-1.5 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden", failed ? "text-danger" : "text-ink-secondary")}
      >
        <span className="shrink-0" aria-hidden="true">{tool.ok === undefined ? (live ? <WorkingDots size={3.5} /> : <Circle size={13} />) : failed ? <X size={13} /> : <Check size={13} className="text-success" />}</span>
        {place && <PlaceIcon place={place} size={13} className="shrink-0 opacity-70" role="img" aria-label={t(placeLabelKey(place))} data-testid="tool-place" />}
        <span className={cn("min-w-0 max-w-[30rem]", !problem && "truncate", "leading-5", advanced && !notice && !problem ? "font-mono" : "font-medium")}>{label}</span>
        {advanced && tool.summary && tool.summary !== tool.name && !nameIsCommand(tool.name) && <span className="min-w-0 flex-1 truncate font-mono" title={summary}>{summary}</span>}
        <SubagentMark agents={subagents} />
        <ChevronRight size={13} className="ml-auto shrink-0 group-open/tool:rotate-90" aria-hidden="true" />
      </summary>
      {(!details || expanded) && <div className="space-y-3 border-t border-hairline/40 p-3 text-ink-secondary">
        <div className={cn("text-[11px] font-medium", failed && "text-danger")}>{status}</div>
        <SubagentList agents={subagents} />
        {label !== tool.name && !notice && <div>
          <div className="mb-1 text-[11px] font-medium">{t("toolDetail.tool")}</div>
          <p dir="ltr" className="break-words font-mono text-xs text-ink" data-testid="tool-name">{tool.name}</p>
        </div>}
        <div>
          {details ? <ToolHeading field="input" text={input} /> : <div className="mb-1 text-[11px] font-medium">{t("toolDetail.input")}</div>}
          <pre dir="ltr" className="max-h-52 overflow-auto rounded-lg bg-inset p-2.5 font-mono text-xs whitespace-pre-wrap break-words text-ink">{input}</pre>
        </div>
        <div>
          {details ? <ToolHeading key={preview ? "preview" : "output"} field="output" text={output} preview={preview} /> : <div className="mb-1 text-[11px] font-medium">{t("toolDetail.output")}</div>}
          {output ? <pre dir="ltr" ref={outputRef} tabIndex={details ? 0 : undefined} aria-label={details ? t("toolDetail.output") : undefined} onScroll={(event) => {
            if (expanded && id && details) details.openTools.set(id, event.currentTarget.scrollTop);
          }} className="max-h-64 overflow-auto rounded-lg bg-inset p-2.5 font-mono text-xs whitespace-pre-wrap break-words text-ink">{output}</pre> : <p className="text-xs">{tool.ok === undefined ? (live ? t("toolDetail.waiting") : t("toolDetail.unverified")) : t("toolDetail.noOutput")}</p>}
        </div>
        {full.state === "loading" && <p className="text-[11px]" role="status">{t("toolDetail.loadingFull")}</p>}
        {full.state === "failed" && <p className="text-[11px]" role="status">{details ? <>
          {t("toolDetail.previewOnly")} · <button type="button" className="h-7 text-accent hover:underline" onClick={() => {
            outputRef.current?.focus({ preventScroll: true });
            retry(attempt + 1);
          }}>{t("chat.retry")}</button>
        </> : t("toolDetail.partial")}</p>}
        <p className="text-[11px] text-ink-secondary">{t(details ? "toolDetail.review" : "toolDetail.previewHint")}</p>
      </div>}
    </details>
  );
}

type FullOutput = { state: "idle" | "loading" | "done" | "failed"; output?: string };

/** The whole output of a clipped step, fetched when it is opened: kept once it arrives, asked again after a failure. */
function useFullOutput(source: MessageAttachmentContext | undefined, preview: string | undefined, attempt: number): FullOutput {
  const url = source && `/api/threads/${encodeURIComponent(source.threadId)}/messages/${encodeURIComponent(source.messageId)}/tool`;
  const key = url && `${url}#${preview?.length ?? 0}`;
  const [full, setFull] = useState<FullOutput & { key?: string }>({ state: "idle" });
  const have = full.key === key && full.state === "done";
  useEffect(() => {
    if (!url || have) return;
    let current = true;
    const abort = new AbortController();
    setFull({ state: "loading", key });
    api<{ output: string }>(url, { signal: abort.signal })
      .then((body) => { if (current) setFull({ state: "done", key, output: body.output }); })
      .catch(() => { if (current) setFull({ state: "failed", key }); });
    return () => { current = false; abort.abort(); };
  }, [url, key, have, attempt]);
  return full.key === key ? full : { state: "idle" };
}
