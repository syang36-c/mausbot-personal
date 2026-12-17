import { lazy, useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { readResponseBytes } from "../TableFilePreview";
import { PREVIEW_MAX_BYTES } from "../../../shared/upload-limits";
import { t } from "@/lib/i18n";

const WordViewer = lazy(() => import("../file-viewers/WordViewer"));
const SpreadsheetViewer = lazy(() => import("../file-viewers/SpreadsheetViewer"));
const SlidesViewer = lazy(() => import("../file-viewers/SlidesViewer"));

export type OfficePreviewKind = "word" | "sheet" | "slides";

export function OfficeLoading() {
  return <div role="status" className="flex items-center justify-center gap-2 p-12 text-sm text-ink-secondary"><LoaderCircle size={16} className="animate-spin" />{t("markdown.loading")}</div>;
}

export function OfficeFailed({ reason }: { reason: "size" | "load" }) {
  return <p role="alert" className="p-8 text-center text-sm text-ink-secondary">{t(reason === "size" ? "preview.tooLarge" : "word.loadFailed")}</p>;
}

export default function HerdrOfficePreview({ kind, title, rawUrl }: { kind: OfficePreviewKind; title: string; rawUrl: string }) {
  const [file, setFile] = useState<{ url: string; data: Uint8Array } | { url: string; failed: "size" | "load" } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch(rawUrl, { signal: abort.signal })
      .then((response) => {
        if (!response.ok) throw new Error("load");
        return readResponseBytes(response, abort.signal, PREVIEW_MAX_BYTES);
      })
      .then(
        (data) => setFile({ url: rawUrl, data }),
        (error: unknown) => { if (!abort.signal.aborted) setFile({ url: rawUrl, failed: error instanceof Error && error.message === "size" ? "size" : "load" }); },
      );
    return () => abort.abort();
  }, [rawUrl]);
  if (file?.url !== rawUrl) return <OfficeLoading />;
  if ("failed" in file) return <>
    <OfficeFailed reason={file.failed} />
    {file.failed === "size" && <a className="self-center underline" href={rawUrl} download={title}>{t("code.saveAsFile")}</a>}
  </>;
  if (kind === "word") return <WordViewer data={file.data} name={title} fill />;
  if (kind === "sheet") return <SpreadsheetViewer data={file.data} name={title} />;
  return <SlidesViewer data={file.data} />;
}
