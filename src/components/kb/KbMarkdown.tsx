import { ArrowUpRight, ChevronDown, CornerUpLeft } from "lucide-react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { Children, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import { blockDirection, CHAT_BASE_REMARK_PLUGINS, CHAT_MARKDOWN_COMPONENTS, loadChatKatexPlugin, messageNeedsKatex, normalizeMathDelimiters } from "@/components/ChatMarkdown";
import { safeHttpUrl } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { confirmKb, kbRawUrl, type KbPage } from "@/lib/kb";
import { remarkDropTitle, remarkWikilinks, resolveKbHref, splitFrontmatter, type KbTarget } from "@/lib/kb-markdown";
import { propText } from "@/lib/kb-table";
import { propLabel } from "./KbTable";
import { KB_CITATION, KB_HEADING, KB_LINK } from "./kb-syntax";

const REMARK_PLUGINS = [...CHAT_BASE_REMARK_PLUGINS, remarkWikilinks];
const LINK = `${KB_LINK} hover:decoration-ink focus-visible:decoration-ink active:bg-ink/[0.08]`;
const CITATION = `${KB_CITATION} hover:bg-ink/10 hover:text-ink active:bg-ink/[0.08]`;
const IMAGE = "h-auto max-h-[60vh] max-w-full rounded-lg object-contain";
const PROSE = [
  "chat-md min-w-0 text-[15px] [&>:where(:not(:first-child,section))]:mt-2 [&>p+p]:mt-3 [&>hr]:my-5",
  "[&_.chat-table>*]:w-full [&_.chat-table>*]:rounded-lg [&_.chat-table>*]:border [&_.chat-table>*]:border-hairline/40 [&_.chat-table>*]:bg-app",
  "[&_.chat-table_thead]:bg-app [&_.chat-table_td]:border-hairline/40 [&_.chat-table_:is(th,td)]:px-3 [&_.chat-table_:is(th,td)]:py-1.5",
  "[&_.chat-table_.ui-code-chip]:wrap-break-word",
].join(" ");

type HastNode = { type: string; value?: string; children?: HastNode[] };
const hastText = (node: HastNode): string => node.value ?? node.children?.map(hastText).join("") ?? "";

function sourceLinks(source: string) {
  const tree = fromMarkdown(source.replace(/[（），。；：、]/g, " "), { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const parts: ReactNode[] = [];
  let end = 0;
  function visit(node: (typeof tree.children)[number]) {
    if (node.type === "link" && node.position) {
      const from = node.position.start.offset!;
      const to = node.position.end.offset!;
      const url = source.slice(from, to);
      if (!safeHttpUrl(url)) return;
      parts.push(source.slice(end, from), (
        <a key={from} href={url} target="_blank" rel="noreferrer" title={url} className={`${LINK} inline-flex max-w-full items-center gap-1 align-bottom`}>
          <span dir="ltr" className="truncate">{url}</span><ArrowUpRight size={12} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
        </a>
      ));
      end = to;
    } else if ("children" in node) node.children.forEach(visit);
  }
  tree.children.forEach(visit);
  parts.push(source.slice(end));
  return parts;
}

/** `[[name]]` and `[[name#section]]` point at the page of that file name under `wiki/`, in any case. */
function wikiTarget(name: string, pages: readonly KbPage[]): { target: KbTarget; title?: string } {
  const at = name.indexOf("#");
  const base = at < 0 ? name : name.slice(0, at);
  const anchor = at < 0 ? "" : name.slice(at + 1);
  const found = pages.find((page) => page.path.startsWith("wiki/") && page.path.slice(page.path.lastIndexOf("/") + 1).toLowerCase() === `${base.toLowerCase()}.md`);
  const path = found?.path ?? `wiki/${base}.md`;
  return { target: anchor ? { kind: "page", path, anchor } : { kind: "page", path }, title: found?.title };
}

function heading(Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6", footnoteLabel?: string) {
  return ({ node, children, id }: ComponentProps<typeof Tag> & ExtraProps) => {
    if (id === "footnote-label") return <Tag id={footnoteLabel} className="sr-only">{children}</Tag>;
    return <Tag data-kb-heading={node ? hastText(node as HastNode) : undefined} dir={blockDirection(node)} className={`md-heading scroll-mt-4 text-balance font-semibold ${KB_HEADING[Tag]}`}>{children}</Tag>;
  };
}

/** A page of the knowledge base: its properties as a bar over the text, links that stay inside it, images served by it. */
export function KbMarkdown({ path, text, pages, onOpen, anchor, title, preview }: {
  path: string;
  text: string;
  pages: readonly KbPage[];
  onOpen: (target: KbTarget) => void;
  /** The section to scroll to once the page is drawn. */
  anchor?: string;
  /** The title drawn above the page: a first heading of the same name is not drawn twice. */
  title?: string;
  /** A preview of text being edited: nothing in it can be confirmed. */
  preview?: boolean;
}) {
  const { props, body } = useMemo(() => splitFrontmatter(text), [text]);
  const scope = useId();
  const markdown = normalizeMathDelimiters(body, undefined, { latexBrackets: false });
  const [math, setMath] = useState<Awaited<ReturnType<typeof loadChatKatexPlugin>> | null>(null);
  const [confirmation, setConfirmation] = useState<{ path: string; state: "pending" | "confirmed" } | { path: string; state: "error"; error: string }>();
  const result = confirmation?.path === path ? confirmation : undefined;
  const confirm = async () => {
    setConfirmation({ path, state: "pending" });
    try {
      await confirmKb(path);
      setConfirmation({ path, state: "confirmed" });
    } catch (error) {
      setConfirmation({ path, state: "error", error: error instanceof Error ? error.message : String(error) });
    }
  };
  const needsMath = messageNeedsKatex(body);
  useEffect(() => {
    if (needsMath) void loadChatKatexPlugin().then((plugin) => setMath(() => plugin)).catch(() => {});
  }, [needsMath]);
  const latest = useRef({ pages, onOpen, markdown });
  latest.current = { pages, onOpen, markdown };
  const remarkPlugins = useMemo(() => (title ? [...REMARK_PLUGINS, remarkDropTitle(title)] : REMARK_PLUGINS), [title]);
  const [allProps, setAllProps] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anchor) return;
    [...frame.current?.querySelectorAll<HTMLElement>("[data-kb-heading]") ?? []].find((node) => node.dataset.kbHeading === anchor)?.scrollIntoView?.();
  }, [anchor, body, path]);

  const components = useMemo<Components>(() => ({
    ...CHAT_MARKDOWN_COMPONENTS,
    h1: heading("h1"), h2: heading("h2", `${scope}-notes`), h3: heading("h3"), h4: heading("h4"), h5: heading("h5"), h6: heading("h6"),
    blockquote({ node, children }) {
      return <blockquote dir={blockDirection(node)} className="space-y-2 rounded-lg bg-ink/[0.04] px-4 py-3 text-ink-secondary">{children}</blockquote>;
    },
    section({ node: _node, className, ...rest }) {
      return <section {...rest} className={cn(className, "mt-5 border-t border-hairline/40 pt-3 text-[13px] leading-5 text-ink-secondary")} />;
    },
    li({ node: _node, id, className, ...rest }) {
      return <li {...rest} id={id} tabIndex={id ? -1 : undefined} className={cn(className, "scroll-mt-4 marker:text-ink-tertiary [&>p+p]:mt-2 [&>ul]:mt-1 [&>ol]:mt-1")} />;
    },
    img({ src, alt }) {
      const target = src ? resolveKbHref(path, src) : null;
      if (target?.kind === "raw") return <img src={kbRawUrl(target.path)} alt={alt} className={IMAGE} />;
      if (target?.kind === "external") return <img src={target.url} alt={alt} referrerPolicy="no-referrer" loading="lazy" className={IMAGE} />;
      return <span className="text-ink-secondary">{alt}</span>;
    },
    a({ node, href = "", children, ...attrs }) {
      const ref = node?.properties.dataFootnoteRef;
      if (ref || node?.properties.dataFootnoteBackref !== undefined) {
        return <a {...attrs} href={href} aria-describedby={ref ? `${scope}-notes` : undefined}
          className={ref ? CITATION : "inline-flex min-h-7 min-w-7 items-center justify-center rounded-md align-middle text-[12px] hover:bg-ink/[0.06] hover:text-ink active:bg-ink/[0.08]"}
          onClick={(event) => {
            event.preventDefault();
            const destination = document.getElementById(href.slice(1));
            destination?.focus({ preventScroll: true });
            destination?.scrollIntoView?.({ block: "nearest" });
          }}>{!ref && <CornerUpLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />}{children}</a>;
      }
      let target: KbTarget;
      let label = children;
      if (href.startsWith("#kb:")) {
        let name = href.slice(4);
        try { name = decodeURIComponent(name); } catch { /* as written */ }
        const wiki = wikiTarget(name, latest.current.pages);
        target = wiki.target;
        // Written without an alias, a link to a known page reads as that page's title.
        if (wiki.title && target.kind === "page" && Children.toArray(children).join("") === name) label = target.anchor ? `${wiki.title} › ${target.anchor}` : wiki.title;
      } else target = resolveKbHref(path, href);
      if (target.kind === "invalid") return <a className="text-ink-secondary">{label}</a>;
      const position = node?.position;
      const citation = typeof children === "string" && /^\d+$/.test(children) && position && latest.current.markdown.slice(position.start.offset, position.end.offset) === `[${children}]`;
      if (target.kind === "external") {
        const image = node?.children.some((child) => child.type === "element" && child.tagName === "img");
        return <a dir="auto" href={target.url} title={target.url} target="_blank" rel="noreferrer" className={citation ? CITATION : LINK}>
          {label}{!image && !citation && <ArrowUpRight size={12} aria-hidden="true" className="inline align-baseline text-ink-secondary rtl:-scale-x-100" />}
        </a>;
      }
      return <a dir="auto" href="#" title={target.path} onClick={(event) => { event.preventDefault(); latest.current.onOpen(target); }}
        className={citation ? CITATION : `${LINK} font-medium`}>{label}</a>;
    },
  }), [path, scope]);

  const rest = Object.entries(props).filter(([key]) => key !== "title");
  const successor = props.status === "superseded" && typeof props.superseded_by === "string" ? props.superseded_by : undefined;
  const summary = ["type", "platform", "updated"].flatMap((key) => (props[key] === undefined ? [] : [propText(props[key])])).join(" · ");
  const source = typeof props.source === "string" ? props.source : undefined;
  return (
    <div ref={frame} className="flex min-w-0 flex-col gap-4 text-ink [overflow-wrap:anywhere]">
      {successor && (
        <button type="button" data-kb-superseded onClick={() => onOpen({ kind: "page", path: successor })} className={`${LINK} min-h-7 self-start text-start text-[13px] font-medium touch:min-h-10`}>
          {t("kb.superseded", { title: pages.find((page) => page.path === successor)?.title ?? successor })}
        </button>
      )}
      {(rest.length > 0 || (!preview && "title" in props)) && (
        <div className="flex min-w-0 flex-col gap-1 text-[12px] leading-4 text-ink-secondary">
          {summary && <p dir="auto" className="tabular-nums">{summary}</p>}
          {source && <p className="flex min-w-0 items-start gap-1.5">
            <span className="shrink-0 text-ink-tertiary">{t("kb.doc.source")}</span>
            <span dir="auto" className="min-w-0">{sourceLinks(source)}</span>
          </p>}
          <div className="-ms-2 flex flex-wrap items-center gap-1">
            {rest.length > 0 && <button type="button" data-kb-props-toggle aria-expanded={allProps} aria-controls={`${scope}-props`} onClick={() => setAllProps(!allProps)} className="ui-button ui-button-md ui-button-ghost">
              <ChevronDown size={14} aria-hidden="true" className={allProps ? "rotate-180" : undefined} />{t("kb.doc.allProps")}
            </button>}
            {!preview && <button type="button" data-kb-confirm onClick={confirm} disabled={result?.state === "pending"} className="ui-button ui-button-md ui-button-ghost">
              {result?.state === "pending" ? t("common.saving") : t("kb.confirm")}
            </button>}
            {!preview && result && result.state !== "pending" && <span data-kb-confirmed role="status" className={cn("ms-2", result.state === "error" && "text-danger")}>
              {result.state === "error" ? result.error : t("kb.confirmed")}
            </span>}
          </div>
          <dl id={`${scope}-props`} data-kb-props hidden={!allProps} className={cn("grid-cols-[fit-content(35%)_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px] leading-[18px]", allProps ? "grid" : "hidden")}>
            {rest.map(([key, value]) => (
              <div key={key} className="contents">
                <dt dir="auto">{propLabel(key)}</dt>
                <dd dir="auto" className="text-ink">{propText(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className={PROSE}>
        <Markdown remarkPlugins={remarkPlugins} rehypePlugins={math ? [math] : []} urlTransform={(value) => value} components={components}
          remarkRehypeOptions={{
            clobberPrefix: `${scope}-`,
            footnoteLabel: t("kb.doc.footnotes"),
            footnoteBackContent: (_, count) => count === 1 ? "" : String(count),
            footnoteBackLabel: (index, count) => t("kb.doc.backToReference", { number: count === 1 ? index + 1 : `${index + 1}-${count}` }),
          }}>{markdown}</Markdown>
      </div>
    </div>
  );
}
