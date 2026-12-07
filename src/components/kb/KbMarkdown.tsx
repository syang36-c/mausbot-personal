import { Children, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import { CHAT_BASE_REMARK_PLUGINS, CHAT_MARKDOWN_COMPONENTS, loadChatKatexPlugin, messageNeedsKatex, normalizeMathDelimiters } from "@/components/ChatMarkdown";
import { t } from "@/lib/i18n";
import { confirmKb, kbRawUrl, type KbPage } from "@/lib/kb";
import { remarkDropTitle, remarkWikilinks, resolveKbHref, splitFrontmatter, type KbTarget } from "@/lib/kb-markdown";
import { propText } from "@/lib/kb-table";

const REMARK_PLUGINS = [...CHAT_BASE_REMARK_PLUGINS, remarkWikilinks];
const LINK = "text-accent underline-offset-2 hover:underline";
const HEADING: Record<string, string> = {
  h1: "mt-3 text-[20px] font-semibold leading-[26px]",
  h2: "mt-2 text-[17px] font-semibold leading-6",
  h3: "mt-1.5 font-semibold", h4: "mt-1.5 font-semibold", h5: "mt-1.5 text-[14px] font-semibold", h6: "mt-1.5 text-[14px] font-semibold text-ink-secondary",
};

type HastNode = { type: string; value?: string; children?: HastNode[] };
const hastText = (node: HastNode): string => node.value ?? node.children?.map(hastText).join("") ?? "";

/** `[[name]]` and `[[name#section]]` point at the page of that file name under `wiki/`, in any case. */
function wikiTarget(name: string, pages: readonly KbPage[]): { target: KbTarget; title?: string } {
  const at = name.indexOf("#");
  const base = at < 0 ? name : name.slice(0, at);
  const anchor = at < 0 ? "" : name.slice(at + 1);
  const found = pages.find((page) => page.path.startsWith("wiki/") && page.path.slice(page.path.lastIndexOf("/") + 1).toLowerCase() === `${base.toLowerCase()}.md`);
  const path = found?.path ?? `wiki/${base}.md`;
  return { target: anchor ? { kind: "page", path, anchor } : { kind: "page", path }, title: found?.title };
}

function heading(tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
  const Tag = tag;
  return ({ node, children }: ComponentProps<typeof Tag> & ExtraProps) => <Tag data-kb-heading={node ? hastText(node as HastNode) : undefined} className={HEADING[tag]}>{children}</Tag>;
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
  const [math, setMath] = useState<Awaited<ReturnType<typeof loadChatKatexPlugin>> | null>(null);
  // How the last confirmation of this page went: "Confirmed", or why it was not.
  const [confirmed, setConfirmed] = useState<{ path: string; text: string } | null>(null);
  const confirm = () => void confirmKb(path).then(() => setConfirmed({ path, text: t("kb.confirmed") }), (error) => setConfirmed({ path, text: error instanceof Error ? error.message : String(error) }));
  const needsMath = messageNeedsKatex(body);
  useEffect(() => {
    if (needsMath) void loadChatKatexPlugin().then((plugin) => setMath(() => plugin)).catch(() => {});
  }, [needsMath]);
  const latest = useRef({ pages, onOpen });
  latest.current = { pages, onOpen };
  const remarkPlugins = useMemo(() => (title ? [...REMARK_PLUGINS, remarkDropTitle(title)] : REMARK_PLUGINS), [title]);
  const [allProps, setAllProps] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anchor) return;
    [...frame.current?.querySelectorAll<HTMLElement>("[data-kb-heading]") ?? []].find((node) => node.dataset.kbHeading === anchor)?.scrollIntoView?.();
  }, [anchor, body, path]);

  const components = useMemo<Components>(() => ({
    ...CHAT_MARKDOWN_COMPONENTS,
    h1: heading("h1"), h2: heading("h2"), h3: heading("h3"), h4: heading("h4"), h5: heading("h5"), h6: heading("h6"),
    img({ src, alt }) {
      const target = src ? resolveKbHref(path, src) : null;
      if (target?.kind === "raw") return <img src={kbRawUrl(target.path)} alt={alt} className="max-w-full rounded-md" />;
      if (target?.kind === "external") return <img src={target.url} alt={alt} referrerPolicy="no-referrer" loading="lazy" className="max-w-full rounded-md" />;
      return <span>{alt}</span>;
    },
    a({ href = "", children }: { href?: string; children?: ReactNode }) {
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
      if (target.kind === "external") return <a href={target.url} target="_blank" rel="noreferrer" className={LINK}>{label}</a>;
      if (target.kind === "invalid") return <a className="text-ink-secondary">{label}</a>;
      return <a href="#" onClick={(event) => { event.preventDefault(); latest.current.onOpen(target); }} className={LINK}>{label}</a>;
    },
  }), [path]);

  const rest = Object.entries(props).filter(([key]) => key !== "title");
  const successor = props.status === "superseded" && typeof props.superseded_by === "string" ? props.superseded_by : undefined;
  const summary = ["type", "platform", "updated"].flatMap((key) => (props[key] === undefined ? [] : [propText(props[key])])).join(" · ");
  const source = typeof props.source === "string" ? props.source : undefined;
  return (
    <div ref={frame} className="flex flex-col gap-3 text-[14px] text-ink">
      {successor && (
        <button type="button" data-kb-superseded onClick={() => onOpen({ kind: "page", path: successor })} className={`${LINK} self-start text-start`}>
          {t("kb.superseded", { title: pages.find((page) => page.path === successor)?.title ?? successor })}
        </button>
      )}
      {Object.keys(props).length > 0 && (
        <div className="flex flex-col gap-1 text-[12px] text-ink-secondary">
          {summary && <p>{summary}</p>}
          {source && (
            <p className="flex min-w-0 gap-1.5">
              <span className="shrink-0">{t("kb.doc.source")}</span>
              {/^https?:\/\//i.test(source) ? <a href={source} target="_blank" rel="noreferrer" title={source} className={`${LINK} min-w-0 truncate`}>{source}</a> : <span title={source} className="min-w-0 truncate">{source}</span>}
            </p>
          )}
          <div className="flex items-center gap-3">
            {rest.length > 0 && <button type="button" data-kb-props-toggle aria-expanded={allProps} onClick={() => setAllProps(!allProps)} className="hover:text-ink">{t("kb.doc.allProps")}</button>}
            {!preview && <button type="button" data-kb-confirm onClick={confirm} className={LINK}>{t("kb.confirm")}</button>}
            {!preview && confirmed?.path === path && <span data-kb-confirmed role="status">{confirmed.text}</span>}
          </div>
          <div className={allProps ? undefined : "hidden"}>
            <dl data-kb-props className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-lg bg-raised px-3 py-2 text-[13px]">
              {rest.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="text-ink-secondary">{key}</dt>
                  <dd className="min-w-0 break-words text-ink">{propText(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
      <Markdown remarkPlugins={remarkPlugins} rehypePlugins={math ? [math] : []} urlTransform={(value) => value} components={components}>{normalizeMathDelimiters(body, undefined, { latexBrackets: false })}</Markdown>
    </div>
  );
}
