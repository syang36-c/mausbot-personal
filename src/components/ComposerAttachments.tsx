import { LocalFileReference } from "./OutsideWorkspacePreview";
import { useEffect, useRef, useState } from "react";
import { ClipboardPaste, File as FileIcon, Image as ImageIcon, LoaderCircle, MessageSquareText, X } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  attachmentImageUrl,
  dataTransferFiles,
  dataTransferHasFiles,
  discardUnplacedAttachments,
  imageBytesLeft,
  imageSlotsLeft,
  type Attachment,
  type ImageAttachment,
  type PasteAttachment,
} from "@/lib/composer-attachments";
import { LazyAttachmentPreviewDialog, previewImage, type PreviewImage } from "./AttachmentPreview";
import { FileTypeIcon } from "./FileTypeIcon";
import { CitationBadge } from "./CitationUI";
import type { CitationAttachment } from "@/lib/citations";
import { t } from "@/lib/i18n";
import { useSlow } from "@/lib/use-slow";
import { intakeFilesWithNotice, pasteSummaryText, sizeText } from "@/lib/attach-notice";

/** Electron 32 removed File.path — only the preload can name a file. */
export function pathForFile(file: File): string {
  return window.ogb?.getPathForFile?.(file) ?? "";
}

export type ComposerPreviewImage = PreviewImage & { id: string };

/** Pending composer images as a preview queue, in chip order, keyed by attachment id. */
export function composerImagePreviews(items: readonly Attachment[]): ComposerPreviewImage[] {
  return items.flatMap((attachment) => {
    if (attachment.kind !== "image") return [];
    const image = previewImage(attachment.path, attachment.name);
    if (image) return [{ ...image, id: attachment.id }];
    if (attachment.previewUrl) return [{ src: attachment.previewUrl, name: attachment.name, id: attachment.id }];
    return [];
  });
}

/** Index of `id` in the preview queue, or -1 when that chip is not in it. */
export function composerPreviewIndex(images: readonly ComposerPreviewImage[], id: string): number {
  return images.findIndex((image) => image.id === id);
}

const THREAD_PANEL = "[data-thread-panel]";

// The open thread panel under a point, or null for the main view. The drop overlay covers the
// whole window, so the event target can't tell where the files were dropped; the point can.
function threadPanelAt(x: number, y: number): Element | null {
  for (const panel of document.querySelectorAll(THREAD_PANEL)) {
    const r = panel.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return panel;
  }
  return null;
}

/** A file's place for a bot on this same computer: the desktop app on its own server, never one paired to another. */
export function localPathForFile(file: File): string {
  return window.ogb?.remoteClient?.active === true ? "" : pathForFile(file);
}

type FileTarget = {
  items: Attachment[];
  allowImages?: boolean;
  filesUnavailable?: () => void;
  onAdd: (attachments: Attachment[]) => void;
  onNotice: (notice: string | null) => void;
  onPendingChange?: (pending: boolean) => void;
  onIncomplete?: () => void;
  uploadImage: (file: File) => Promise<Attachment | null>;
};

export async function pickFiles(target: FileTarget, files: readonly File[], keep?: (attachment: Attachment) => boolean): Promise<Attachment[]> {
  if (target.filesUnavailable) {
    target.filesUnavailable();
    return [];
  }
  target.onPendingChange?.(true);
  let complete = false;
  try {
    const { attachments, notice } = await intakeFilesWithNotice(files, {
      allowImages: target.allowImages ?? true, getPath: pathForFile, localPath: localPathForFile, uploadImage: target.uploadImage,
      imageSlots: imageSlotsLeft(target.items), imageBytes: imageBytesLeft(target.items),
    });
    const added = keep ? attachments.filter(keep) : attachments;
    if (keep) discardUnplacedAttachments(attachments.filter((each) => !added.includes(each)));
    if (added.length) target.onAdd(added);
    if (notice) target.onNotice(notice);
    complete = !notice && added.length === attachments.length;
    return added;
  } finally {
    if (!complete) target.onIncomplete?.();
    target.onPendingChange?.(false);
  }
}

export function ComposerAttachments(props: FileTarget & {
  onRemove: (id: string) => void;
  onChangeCitation: (citation: CitationAttachment) => void;
  onDisplayInChatBox: (attachment: PasteAttachment) => void;
  notice: string | null;
  stacked?: boolean;
}) {
  const { items, onRemove, onChangeCitation, onDisplayInChatBox, notice, onNotice, stacked } = props;
  const display = t(stacked ? "composer.chip.append" : "composer.chip.display");
  const [dragging, setDragging] = useState(false);
  // Live queue by id so a failed upload drops its revoked blob instead of leaving it arrowable.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewQueue = previewId ? composerImagePreviews(items) : [];
  const previewIndex = previewId ? composerPreviewIndex(previewQueue, previewId) : -1;
  const preview = previewIndex >= 0 ? previewQueue[previewIndex]! : null;
  const openPreview = (id: string) => {
    if (composerPreviewIndex(composerImagePreviews(items), id) < 0) return;
    setPreviewId(id);
  };
  useEffect(() => {
    if (previewId !== null && previewIndex < 0) setPreviewId(null);
  }, [previewId, previewIndex]);
  // dragenter/dragleave fire once per element crossed, so the overlay tracks depth.
  const depth = useRef(0);
  const callbacks = useRef(props);
  callbacks.current = props;
  // Marks which pane this composer sits in, so a drop is taken only by the composer under it.
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const carriesFiles = (e: DragEvent) => dataTransferHasFiles(e.dataTransfer);

    const onEnter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth.current += 1;
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    // Without preventDefault the window navigates to the dropped file.
    const onOver = (e: DragEvent) => {
      if (carriesFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const hasFiles = carriesFiles(e);
      const wasDragging = depth.current > 0;
      depth.current = 0;
      setDragging(false);
      if (!hasFiles && !wasDragging) return;
      e.preventDefault();
      if (threadPanelAt(e.clientX, e.clientY) !== (anchor.current?.closest(THREAD_PANEL) ?? null)) return;
      const files = dataTransferFiles(e.dataTransfer);
      if (files.length === 0) {
        callbacks.current.onNotice(t("attach.dropUnavailable"));
        return;
      }
      void pickFiles(callbacks.current, files);
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <>
      <span ref={anchor} hidden />
      {dragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-10">
          <div className="rounded-2xl border-2 border-dashed border-accent/70 bg-panel/90 px-8 py-6 text-[14px] font-medium text-ink shadow-2xl">
            {t("composer.dropToAttach")}
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-2 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
          <span role="status" className="min-w-0 flex-1">{notice}</span>
          <button
            onClick={() => onNotice(null)}
            aria-label={t("composer.notice.dismiss")}
            className="shrink-0 rounded p-0.5"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {items.length > 0 && (
        <div className={cn("mb-2 flex flex-wrap gap-2", stacked && "p-2")}>
          {items.map((a) =>
            a.kind === "citation" ? (
              <CitationBadge
                key={a.id}
                citation={a}
                onChange={onChangeCitation}
                onRemove={() => onRemove(a.id)}
                solid
              />
            ) : a.kind === "paste" ? (
              <Chip
                key={a.id}
                label="PASTED"
                title={a.text.slice(0, 4000)}
                onRemove={() => onRemove(a.id)}
              >
                <div className="relative h-[76px] overflow-hidden">
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.45] text-ink-secondary">
                    {a.text.slice(0, 400)}
                  </pre>
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-b from-transparent to-raised" />
                </div>
                <div className="mt-1 text-[11px] text-ink-tertiary">{pasteSummaryText(a)}</div>
                <button
                  type="button"
                  onClick={() => onDisplayInChatBox(a)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-accent/25 bg-accent/5 px-2 py-1.5 text-[11px] font-medium text-accent-text transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/60"
                  aria-label={stacked ? display : t("composer.chip.displayLabel")}
                  title={display}
                >
                  <MessageSquareText size={12} aria-hidden="true" />
                  <span>{display}</span>
                </button>
              </Chip>
            ) : a.kind === "image" ? (
              <ImageChip key={a.id} image={a} src={attachmentImageUrl(a.path) ?? a.previewUrl} onPreview={() => openPreview(a.id)} onRemove={() => onRemove(a.id)} />
            ) : (
              <Chip key={a.id} label="FILE" title={a.path} onRemove={() => onRemove(a.id)}>
                <div className="flex h-[76px] items-center gap-2">
                  <FileTypeIcon name={a.name} size={16} className="text-ink-secondary" />
                  <div className="min-w-0">
                    <div className="truncate text-[12px] text-ink">{a.name}</div>
                    {a.local ? <LocalFileReference path={a.path} /> : <div className="text-[11px] text-ink-tertiary">{sizeText(a.size)}</div>}
                  </div>
                </div>
              </Chip>
            ),
          )}
        </div>
      )}
      {preview && (
        <LazyAttachmentPreviewDialog
          key={`${previewId}:${previewQueue.map((image) => image.id).join(",")}`}
          image={preview}
          images={previewQueue.length > 1 ? previewQueue : undefined}
          initialIndex={previewIndex}
          onClose={() => setPreviewId(null)}
        />
      )}
    </>
  );
}

const CHIP_LABEL = { PASTED: "composer.chip.pasted", IMAGE: "composer.chip.image", FILE: "composer.chip.file" } as const;

export function ImageChip({ image, src, onPreview, onRemove, onRetry }: {
  image: ImageAttachment;
  src: string | undefined;
  onPreview: () => void;
  onRemove: () => void;
  onRetry?: () => void;
}) {
  const slow = useSlow(Boolean(image.uploading));
  return (
    <Chip label="IMAGE" title={image.name} onRemove={onRemove}>
      <button
        type="button"
        onClick={onPreview}
        disabled={!src}
        aria-busy={image.uploading || undefined}
        className="relative flex h-[76px] w-full items-center justify-center overflow-hidden rounded-lg bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default"
        aria-label={t("attach.previewAria", { name: image.name })}
      >
        <img
          src={src}
          alt={image.name}
          loading="eager"
          fetchPriority="high"
          className="max-h-[76px] max-w-full object-contain"
        />
        {image.uploading && (
          <span className="absolute bottom-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white shadow-sm">
            <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
          </span>
        )}
      </button>
      <div className="mt-1 truncate text-[11px] text-ink-tertiary">
        {image.failed ? (
          <span role="alert" className="text-danger">
            {t("composer.chip.uploadFailed")} · <button type="button" onClick={onRetry} className="underline underline-offset-2">{t("chat.retry")}</button>
          </span>
        ) : image.uploading ? t(slow ? "externalAgents.stillWaiting" : "composer.chip.uploading") : image.size ? sizeText(image.size) : image.name}
      </div>
    </Chip>
  );
}

function Chip({
  children,
  label,
  title,
  onRemove,
}: {
  children: React.ReactNode;
  label: "PASTED" | "FILE" | "IMAGE";
  title: string;
  onRemove: () => void;
}) {
  const Icon = label === "PASTED" ? ClipboardPaste : label === "IMAGE" ? ImageIcon : FileIcon;
  return (
    <div
      title={title}
      className={cn(
        "group relative w-[172px] rounded-xl border border-hairline/40 bg-raised px-2.5 py-2",
        "transition-colors hover:border-hairline",
      )}
    >
      {children}
      <div className="mt-1 flex items-center gap-1">
        <Icon size={11} className="text-ink-tertiary" />
        <span className="rounded border border-hairline/60 px-1 py-px text-[10px] font-medium tracking-wide text-ink-secondary">
          {t(CHIP_LABEL[label])}
        </span>
      </div>
      {/* Not `hidden`: that would take the only way to remove a chip out of the keyboard's reach. */}
      <button
        type="button"
        data-look="attachment-remove"
        onClick={onRemove}
        aria-label={t(label === "PASTED" ? "composer.chip.removePasted" : "composer.chip.removeFile")}
        className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full border border-hairline/60 bg-panel text-ink-secondary opacity-0 transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100"
      >
        <X size={11} />
      </button>
    </div>
  );
}
