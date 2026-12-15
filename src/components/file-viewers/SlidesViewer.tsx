import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "@aiden0z/pptx-renderer";
import { t } from "@/lib/i18n";

/** A PowerPoint file drawn as HTML and SVG, one slide under another, with only the slides near the view mounted.
 * Security: pptx-renderer 1.4 escapes slide text and links only http, https and mailto; media a slide links to outside
 * the file is never fetched. */
export default function SlidesViewer({ data }: { data: Uint8Array }) {
  const scroller = useRef<HTMLDivElement>(null);
  const slides = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    const abort = new AbortController();
    let viewer: PptxViewer | null = null;
    setState("loading");
    PptxViewer.open(data, slides.current!, {
      signal: abort.signal, fitMode: "contain", externalMedia: "block", pdfjs: false, zipLimits: RECOMMENDED_ZIP_LIMITS,
      lazySlides: true, lazyMedia: true, scrollContainer: scroller.current!, listOptions: { windowed: true },
    }).then((opened) => {
      if (abort.signal.aborted) { opened.destroy(); return; }
      viewer = opened;
      setState("ready");
    }, () => { if (!abort.signal.aborted) setState("failed"); });
    return () => { abort.abort(); viewer?.destroy(); };
  }, [data]);
  return <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto bg-inset p-4">
    {state === "loading" && <div role="status" className="flex items-center justify-center gap-2 p-12 text-sm text-ink-secondary"><LoaderCircle size={16} className="animate-spin" />{t("markdown.loading")}</div>}
    {state === "failed" && <p role="alert" className="p-8 text-center text-sm text-ink-secondary">{t("slides.cannotOpen")}</p>}
    <div ref={slides} hidden={state === "failed"} className="mx-auto max-w-[1100px]" />
  </div>;
}
