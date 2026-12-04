import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import { CHAT_BASE_REMARK_PLUGINS, CHAT_MARKDOWN_COMPONENTS, loadChatKatexPlugin, messageNeedsKatex, normalizeMathDelimiters } from "@/components/ChatMarkdown";
import { kbRawUrl, type KbPage } from "@/lib/kb";
import { remarkWikilinks, resolveKbHref, splitFrontmatter, type KbTarget } from "@/lib/kb-markdown";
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
function wikiTarget(name: string, pages: readonly KbPage[]): KbTarget {
  const at = name.indexOf("#");
  const base = at < 0 ? name : name.slice(0, at);
  const anchor = at < 0 ? "" : name.slice(at + 1);
  const found = pages.find((page) => page.path.startsWith("wiki/") && page.path.slice(page.path.lastIndexOf("/") + 1).toLowerCase() === `${base.toLowerCase()}.md`);
  const path = found?.path ?? `wiki/${base}.md`;
  return anchor ? { kind: "page", path, anchor } : { kind: "page", path };
}

function heading(tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
  const Tag = tag;
  return ({ node, children }: ComponentProps<typeof Tag> & ExtraProps) => <Tag data-kb-heading={node ? hastText(node as HastNode) : undefined} className={HEADING[tag]}>{children}</Tag>;
}

/** A page of the knowledge base: its properties as a bar over the text, links that stay inside it, images served by it. */
export function KbMarkdown({ path, text, pages, onOpen, anchor }: {
  path: string;
  text: string;
  pages: readonly KbPage[];
  onOpen: (target: KbTarget) => void;
  /** The section to scroll to once the page is drawn. */
  anchor?: string;
}) {
  const { props, body } = useMemo(() => splitFrontmatter(text), [text]);
  const [math, setMath] = useState<Awaited<ReturnType<typeof loadChatKatexPlugin>> | null>(null);
  const needsMath = messageNeedsKatex(body);
  useEffect(() => {
    if (needsMath) void loadChatKatexPlugin().then((plugin) => setMath(() => plugin)).catch(() => {});
  }, [needsMath]);
  const latest = useRef({ pages, onOpen });
  latest.current = { pages, onOpen };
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
      return target?.kind === "raw" ? <img src={kbRawUrl(target.path)} alt={alt} className="max-w-full rounded-md" /> : <span>{alt}</span>;
    },
    a({ href = "", children }: { href?: string; children?: ReactNode }) {
      let target: KbTarget;
      if (href.startsWith("#kb:")) {
        let name = href.slice(4);
        try { name = decodeURIComponent(name); } catch { /* as written */ }
        target = wikiTarget(name, latest.current.pages);
      } else target = resolveKbHref(path, href);
      if (target.kind === "external") return <a href={target.url} target="_blank" rel="noreferrer" className={LINK}>{children}</a>;
      if (target.kind === "raw") return <a href={kbRawUrl(target.path)} target="_blank" rel="noreferrer" className={LINK}>{children}</a>;
      if (target.kind === "invalid") return <a className="text-ink-secondary">{children}</a>;
      return <a href="#" onClick={(event) => { event.preventDefault(); latest.current.onOpen(target); }} className={LINK}>{children}</a>;
    },
  }), [path]);

  const entries = Object.entries(props);
  return (
    <div ref={frame} className="flex flex-col gap-3 text-[14px] text-ink">
      {entries.length > 0 && (
        <dl data-kb-props className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-lg bg-raised px-3 py-2 text-[13px]">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-ink-secondary">{key}</dt>
              <dd className="min-w-0 break-words">{propText(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={math ? [math] : []} urlTransform={(value) => value} components={components}>{normalizeMathDelimiters(body, undefined, { latexBrackets: false })}</Markdown>
    </div>
  );
}
