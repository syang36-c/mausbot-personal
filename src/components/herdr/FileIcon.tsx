import { File, Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/cn";
import { useFileIconUrl } from "@/lib/file-icons";

export function FileIcon({ name, isDir = false, expanded = false, size = 16, className }: {
  name: string; isDir?: boolean; expanded?: boolean; size?: number; className?: string;
}) {
  const url = useFileIconUrl({ name, isDir, expanded });
  if (url) return <img src={url} alt="" aria-hidden="true" width={size} height={size} draggable={false} className={cn("shrink-0", className)} />;
  const Fallback = isDir ? (expanded ? FolderOpen : Folder) : File;
  return <Fallback size={size - 2} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary", className)} />;
}
