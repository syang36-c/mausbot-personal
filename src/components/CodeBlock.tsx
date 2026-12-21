// Security: Shiki's output is generator-escaped; nothing else reaches the DOM as HTML.
import { use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HighlighterCore } from "shiki/core";
import { ChevronDown, ChevronUp, Download, MoreHorizontal, WrapText } from "lucide-react";
import { CopyFeedbackIcon } from "./CopyFeedbackIcon";

import { cn } from "@/lib/cn";
import type { FilePreview } from "@/lib/file-preview";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import type { MessageAttachmentContext } from "./AttachmentPreview";
import { StoreContext } from "@/state/store-context";
import { useNearScreen } from "@/lib/on-screen";
import { countLines, startsWrapped, downloadSnippetFile, formatLineCount, getLanguageDisplayName, getSnippetFileName } from "../lib/code-block";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";

const highlightCache = new Map<string, string>();
export const HIGHLIGHT_CACHE_MAX = 200;
export const HIGHLIGHT_CACHE_MAX_CHARS = 4 * 1024 * 1024;
function rememberHighlight(key: string, html: string) {
  if (html.length > HIGHLIGHT_CACHE_MAX_CHARS) return;
  highlightCache.set(key, html);
  let chars = 0;
  for (const cached of highlightCache.values()) chars += cached.length;
  for (const [oldest, oldestHtml] of highlightCache) {
    if (highlightCache.size <= HIGHLIGHT_CACHE_MAX && chars <= HIGHLIGHT_CACHE_MAX_CHARS) break;
    highlightCache.delete(oldest);
    chars -= oldestHtml.length;
  }
}

/** A short stable hash for cache keys. */
export const codeHash = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
};

// Shiki's package entry registers every grammar and theme (hundreds of chunks), so each one is imported on its own.
const LIGHT_THEME = "github-light-default";
const DARK_THEME = "github-dark-default";
const grammarLoaders = {
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  json5: () => import("shiki/langs/json5.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  fish: () => import("shiki/langs/fish.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  sass: () => import("shiki/langs/sass.mjs"),
  less: () => import("shiki/langs/less.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  mdx: () => import("shiki/langs/mdx.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  proto: () => import("shiki/langs/proto.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  wasm: () => import("shiki/langs/wasm.mjs"),
};
type GrammarFile = keyof typeof grammarLoaders;
const grammarAlias: Record<string, GrammarFile> = {
  js: "javascript", node: "javascript",
  ts: "typescript",
  sh: "bash", zsh: "bash", shell: "bash",
  ps1: "powershell",
  py: "python",
  htm: "html",
  yml: "yaml",
  md: "markdown",
  svg: "xml",
  "c++": "cpp", cc: "cpp", cxx: "cpp",
  cs: "csharp", "c#": "csharp",
  rs: "rust",
  golang: "go",
  rb: "ruby",
  kt: "kotlin",
  gql: "graphql",
  protobuf: "proto",
  docker: "dockerfile",
  make: "makefile",
};
const PLAIN_LANGS = new Set(["", "text", "txt", "plaintext", "plain"]);
let highlighterPromise: Promise<HighlighterCore> | undefined;
const grammarLoading = new Map<string, Promise<void>>();

function grammarFile(lang: string): GrammarFile | undefined {
  const alias = grammarAlias[lang];
  if (alias) return alias;
  return Object.prototype.hasOwnProperty.call(grammarLoaders, lang) ? lang as GrammarFile : undefined;
}

function getHighlighter(): Promise<HighlighterCore> {
  if (highlighterPromise) return highlighterPromise;
  const created = (async () => {
    const { createHighlighterCore } = await import("shiki/core");
    const { createJavaScriptRegexEngine } = await import("shiki/engine/javascript");
    return createHighlighterCore({
      themes: [
        import("shiki/themes/github-light-default.mjs").then((mod) => mod.default),
        import("shiki/themes/github-dark-default.mjs").then((mod) => mod.default),
      ],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })().catch((error: unknown) => {
    highlighterPromise = undefined;
    throw error;
  });
  highlighterPromise = created;
  return created;
}

function loadGrammar(highlighter: HighlighterCore, file: GrammarFile): Promise<void> {
  const pending = grammarLoading.get(file);
  if (pending) return pending;
  const next = grammarLoaders[file]().then((mod) => highlighter.loadLanguage(mod.default)).catch((error: unknown) => {
    grammarLoading.delete(file);
    throw error;
  });
  grammarLoading.set(file, next);
  return next;
}

async function highlightFence(code: string, lang: string): Promise<string> {
  const highlighter = await getHighlighter();
  const requested = lang.trim().toLowerCase();
  const plain = PLAIN_LANGS.has(requested);
  const file = plain ? undefined : grammarFile(requested);
  if (!plain && !file) throw new Error(`No bundled grammar for ${requested}`);
  if (file) await loadGrammar(highlighter, file);
  return highlighter.codeToHtml(code, {
    lang: file ?? "text",
    themes: { light: LIGHT_THEME, dark: DARK_THEME },
    defaultColor: "light-dark()",
  });
}
const highlightKey = (lang: string, code: string) => `${lang}:${codeHash(code)}`;
// Shiki tokenizes on the renderer's main thread: 100 KB of TypeScript took 1.1 s, 1 MB took 12 s.
export const HIGHLIGHT_MAX_CHARS = 100_000;

/** Colourings waiting for the page to be idle, one per idle period, in the order their blocks mounted. */
const idleColouring: Array<{ key: string; code: string; lang: string }> = [];
let idleColouringRuns = false;
function nextIdleColouring() {
  const job = idleColouring.shift();
  if (!job) {
    idleColouringRuns = false;
    return;
  }
  const run = (deadline?: IdleDeadline) => {
    // Only a long idle period: a job is a tokenizing pass (and, the first time, a grammar) that must not hold up a
    // switch's answer or a frame. A short one waits for the next.
    if (deadline && deadline.timeRemaining() < IDLE_COLOURING_MIN_MS) {
      requestIdleCallback(run);
      return;
    }
    if (highlightCache.has(job.key)) return nextIdleColouring();
    highlightFence(job.code, job.lang).then((out) => rememberHighlight(job.key, out)).catch(() => {}).finally(nextIdleColouring);
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(run);
  else setTimeout(run, 50);
}
const IDLE_COLOURING_MIN_MS = 10;
/**
 * Colours a block that is not near the screen while the page is idle, into the cache only: the first scroll that brings
 * it near then swaps in markup already made, and the highlighter and its grammar load before anyone scrolls, not during
 * the scroll. Returns the cancel, for a block that unmounts or comes near first.
 */
export function colourWhenIdle(key: string, code: string, lang: string): () => void {
  const job = { key, code, lang };
  idleColouring.push(job);
  if (!idleColouringRuns) {
    idleColouringRuns = true;
    nextIdleColouring();
  }
  return () => {
    const at = idleColouring.indexOf(job);
    if (at >= 0) idleColouring.splice(at, 1);
  };
}

export interface CodeBlockProps {
  code: string;
  lang: string;
  location?: FilePreview["location"];
  initialWrap?: boolean;
  message?: MessageAttachmentContext;
  open?: boolean;
  /** False where the file itself is saved from elsewhere, so the block offers no snippet download of its own. */
  saveable?: boolean;
}

const CODE_ACTION = "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors md:min-h-6 md:rounded-md md:text-[12px] md:leading-4";
export const CODE_BUTTON = CODE_ACTION + " text-ink-secondary hover:bg-raised hover:text-ink";
export const CODE_SELECTED = CODE_ACTION + " bg-accent/15 text-ink max-md:text-accent font-medium";

const PLATE_BUTTON = "inline-flex size-7 touch:size-11 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

/** Simple mode's hover plate on a code block or diagram: Copy, and a ⋯ menu for the rest. It shows on hover, on
 * keyboard focus and always on touch screens, and stays while its menu is open. */
export function CodePlate({ copied, onCopy, copyLabel, items }: {
  copied: "idle" | "copied" | "failed";
  onCopy: () => void;
  copyLabel: string;
  items: SidebarMenuItem[];
}) {
  return (
    <div data-code-plate className="absolute end-1 top-1 z-[1] flex gap-0.5 rounded-full bg-composer p-0.5 opacity-0 ring-[0.5px] ring-ink/10 transition-opacity focus-within:opacity-100 group-hover/code:opacity-100 touch:opacity-100 has-[[aria-expanded=true]]:opacity-100">
      <button type="button" onClick={onCopy} className={PLATE_BUTTON}
        title={copied === "copied" ? t("code.copiedTitle") : copied === "failed" ? t("common.copyFailed") : copyLabel}
        aria-label={copied === "copied" ? t("code.copiedTitle") : copied === "failed" ? t("common.copyFailed") : copyLabel}>
        <CopyFeedbackIcon state={copied} size={16} />
      </button>
      {copied !== "idle" && <span role="status" className="sr-only">{copied === "failed" ? t("common.copyFailed") : t("code.copiedTitle")}</span>}
      <SidebarPopoverMenu items={items} ariaLabel={t("chat.more")} placement="above" align="end" triggerTitle={t("chat.more")}
        triggerClassName="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        renderTrigger={() => <span className={PLATE_BUTTON}><MoreHorizontal size={16} aria-hidden="true" /></span>} />
    </div>
  );
}

export function plainCodeLines(text: string, location: FilePreview["location"], first = 1, count = Infinity) {
  if (!location || location.line >= first + count) return text;
  const start = Math.max(0, location.line - first);
  const end = (location.endLine ?? location.line) - first + 1;
  if (end <= 0) return text;
  const lines = text.split(/(?<=\n)/);
  if (start >= lines.length) return text;
  return <>
    {lines.slice(0, start).join("")}
    <span data-code-target>{lines[start]}</span>
    {end > start + 1 && <span data-code-target>{lines.slice(start + 1, end).join("")}</span>}
    {lines.slice(end).join("")}
  </>;
}

export function CodeBlock({ code, lang, location, initialWrap = false, message, open = false, saveable = true }: CodeBlockProps) {
  const simple = !useAdvancedMode();
  const phone = useMediaQuery(PHONE_LAYOUT);
  const frame = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const lineCount = useMemo(() => countLines(code), [code]);
  const canFold = !simple && !phone && saveable && lineCount > 24;
  const [folded, setFolded] = useState(false);
  const collapsed = canFold && folded;
  const visibleCode = collapsed ? code.split(/\r\n|\r|\n/, 8).join("\n") : code;
  const focus = collapsed && message ? use(StoreContext)?.state.focusMessage : null;
  if (focus?.matchText && !focus.consumed && focus.threadId === message?.threadId && focus.messageId === message.messageId) {
    const normalize = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
    const needle = normalize(focus.matchText.trim());
    if (needle && normalize(code).includes(needle) && !normalize(visibleCode).includes(needle)) setFolded(false);
  }
  // A long chat can hold dozens of blocks: coloured ones are thousands of spans to style and lay out on every switch,
  // so a block is coloured only once it comes near the screen.
  const highlightable = !open && visibleCode.length <= HIGHLIGHT_MAX_CHARS;
  const key = useMemo(() => highlightable ? highlightKey(lang, visibleCode) : null, [highlightable, lang, visibleCode]);
  // A colouring already made (a chat opened again) is drawn in the frame the block first appears in, read here in render.
  const cached = key === null ? undefined : highlightCache.get(key);
  const near = useNearScreen(frame, cached !== undefined);
  const [html, setHtml] = useState<{ key: string; out: string } | null>(null);
  const shown = !highlightable || !near ? null : cached ?? (html?.key === key ? html.out : null);
  // React compares dangerouslySetInnerHTML by identity: a fresh object each render rebuilds the highlighted DOM.
  const markup = useMemo(() => (shown ? { __html: shown } : null), [shown]);
  useLayoutEffect(() => {
    if (!location || !markup) return;
    const lines = frame.current!.querySelectorAll("code > .line");
    const marked = Array.from(lines).slice(location.line - 1, location.endLine ?? location.line);
    for (const line of marked) line.setAttribute("data-code-target", "");
    return () => { for (const line of marked) line.removeAttribute("data-code-target"); };
  }, [location, markup]);
  const { state: copied, copy } = useCopyFeedback(code);
  const [wrapChoice, setWrapChoice] = useState<boolean>();
  const wrapLines = wrapChoice ?? (initialWrap || (open && !simple && !phone && startsWrapped(code)));

  useEffect(() => {
    if (key === null) return setHtml(null);
    if (!near) return;
    // Held in state too, so a colouring the cache later lets go of stays drawn.
    const ready = highlightCache.get(key);
    if (ready) return setHtml({ key, out: ready });
    let alive = true;
    highlightFence(visibleCode, lang || "text")
      .then((out) => {
        if (!alive) return;
        rememberHighlight(key, out);
        setHtml({ key, out });
      })
      .catch(() => {
      });
    return () => {
      alive = false;
    };
  }, [visibleCode, lang, key, near]);
  useEffect(() => (key !== null && !near && !highlightCache.has(key) ? colourWhenIdle(key, visibleCode, lang || "text") : undefined), [visibleCode, lang, key, near]);

  const download = () => {
    const filename = getSnippetFileName(lang);
    downloadSnippetFile(filename, code);
  };

  const displayLanguage = getLanguageDisplayName(lang);
  const body = (pad: string, plainInk: string) => markup ? (
    <div
      className={cn(`text-[13px] [&_pre]:!bg-transparent [&_pre]:m-0 ${pad}`, wrapLines
        ? "whitespace-pre-wrap break-words overflow-x-hidden [&_pre]:!whitespace-pre-wrap [&_pre]:!break-words [&_code]:!whitespace-pre-wrap [&_code]:!break-words"
        : "overflow-x-auto")}
      dangerouslySetInnerHTML={markup}
    />
  ) : (
    <pre className={cn(`text-[13px] ${pad.replaceAll("[&_pre]:", "")}`, plainInk, wrapLines ? "whitespace-pre-wrap break-words overflow-x-hidden" : "overflow-x-auto")}>
      {plainCodeLines(visibleCode, location)}
    </pre>
  );

  if (simple) {
    return (
      <div ref={frame} dir="ltr" data-look="code-block" className="chat-code-block group/code relative my-2 overflow-hidden rounded-xl bg-ink/[0.04]">
        {!open && <CodePlate copied={copied} onCopy={copy} copyLabel={t("code.copyTitle")} items={[
          { key: "wrap", label: t("code.wrapLines"), icon: <WrapText size={14} aria-hidden="true" />, active: wrapLines, onSelect: () => setWrapChoice(!wrapLines) },
          ...(saveable ? [{ key: "save", label: t("code.saveAsFile"), icon: <Download size={14} aria-hidden="true" />, onSelect: download }] : []),
          { key: "about", label: t("code.caption", { language: displayLanguage, lines: formatLineCount(lineCount) }), disabled: true, separatorBefore: true, onSelect: () => {} },
        ]} />}
        {body("leading-5 [&_pre]:px-3 [&_pre]:py-2", "text-ink-secondary")}
      </div>
    );
  }

  return (
    <div ref={frame} dir="ltr" data-look="code-block" className="chat-code-block my-2 overflow-hidden md:overflow-clip rounded-lg border border-hairline/40 bg-inset">
      <div ref={toolbar} className="flex flex-wrap items-center justify-between gap-2 md:sticky md:top-[var(--glass-top,0px)] md:z-10 md:bg-inset border-b border-hairline/30 bg-raised/30 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2 md:basis-24">
          <span title={displayLanguage} className="min-w-0 truncate rounded border border-hairline/40 bg-raised px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-ink select-none">
            {displayLanguage}
          </span>
          {lineCount > 0 && (
            <span className="shrink-0 whitespace-nowrap text-[11px] text-ink-secondary select-none">
              {formatLineCount(lineCount)}
            </span>
          )}
        </div>
        <div className={cn("chat-code-actions flex shrink-0 items-center gap-1 whitespace-nowrap max-w-full flex-wrap", open && phone && "invisible")} inert={(open && phone) || undefined}>
          {canFold && <button type="button" aria-expanded={!collapsed} className={CODE_BUTTON}
            onClick={() => {
              const block = frame.current;
              if (!collapsed && block && toolbar.current && block.getBoundingClientRect().top < toolbar.current.getBoundingClientRect().top - 1) {
                block.scrollIntoView({ block: "start" });
              }
              setFolded(!collapsed);
            }}>
            {collapsed ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
            {collapsed ? t("code.expandAll", { count: lineCount }) : t("code.collapse")}
          </button>}
          <button
            type="button"
            onClick={() => setWrapChoice(!wrapLines)}
            className={wrapLines ? CODE_SELECTED : CODE_BUTTON}
            title={wrapLines ? t("code.unwrapLong") : t("code.wrapLong")}
            aria-label={wrapLines ? t("code.unwrapLong") : t("code.wrapLong")}
            aria-pressed={wrapLines}
          >
            <WrapText size={phone ? 12 : 14} aria-hidden="true" />
            <span>{wrapLines ? t("code.unwrap") : t("code.wrap")}</span>
          </button>
          {saveable && <button
            type="button"
            onClick={download}
            className={cn(CODE_BUTTON, open && "invisible")} disabled={open}
            title={t("code.saveTitle")}
            aria-label={t("code.saveTitle")}
          >
            <Download size={phone ? 12 : 14} aria-hidden="true" />
            <span>{t("code.save")}</span>
          </button>}
          <button
            type="button"
            onClick={copy}
            className={cn(CODE_BUTTON, open && "invisible")} disabled={open}
            title={copied === "copied" ? t("code.copiedTitle") : copied === "failed" ? t("common.copyFailed") : t("code.copyTitle")}
            aria-label={copied === "copied" ? t("code.copiedAria") : copied === "failed" ? t("common.copyFailed") : t("code.copyAria")}
          >
            <CopyFeedbackIcon state={copied} size={phone ? 12 : 14} />
            <span aria-hidden="true" className="hidden max-sm:inline touch:inline">{t("code.copy")}</span>
            <span role="status" className={`max-sm:sr-only touch:sr-only ${copied === "idle" ? "" : "text-ink font-medium"}`}>
              {copied === "failed" ? t("common.copyFailed") : copied === "copied" ? t("code.copied") : t("code.copy")}
            </span>
          </button>
        </div>
      </div>
      {body("leading-relaxed [&_pre]:p-3", "text-ink")}
    </div>
  );
}
