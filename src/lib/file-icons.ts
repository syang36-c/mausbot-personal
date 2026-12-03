import { useEffect, useState } from "react";
import { useColorScheme, type ColorScheme } from "@/lib/color-scheme";

interface IconAssociations {
  fileExtensions?: Record<string, string>;
  fileNames?: Record<string, string>;
  folderNames?: Record<string, string>;
  folderNamesExpanded?: Record<string, string>;
}

export interface MaterialIconManifest extends IconAssociations {
  iconDefinitions: Record<string, { iconPath: string }>;
  file: string;
  folder: string;
  folderExpanded: string;
  light?: IconAssociations;
}

export interface FileIconTheme {
  manifest: MaterialIconManifest;
  urls: Record<string, string>;
}

function lookup(map: Record<string, string> | undefined, lightMap: Record<string, string> | undefined, key: string): string | undefined {
  return lightMap?.[key] ?? map?.[key];
}

/**
 * The Material Icon Theme icon VS Code shows for an entry: folder names, then file names, then the
 * longest matching extension (`d.ts` before `ts`). shortcut: VS Code's language-id fallback is not
 * mapped; the theme's extension table already covers the common languages.
 */
export function resolveMaterialIconName(
  manifest: MaterialIconManifest,
  entry: { name: string; isDir: boolean; expanded?: boolean },
  scheme: ColorScheme,
): string {
  const light = scheme === "light" ? manifest.light : undefined;
  const name = entry.name.toLowerCase();
  if (entry.isDir) {
    return entry.expanded
      ? lookup(manifest.folderNamesExpanded, light?.folderNamesExpanded, name) ?? manifest.folderExpanded
      : lookup(manifest.folderNames, light?.folderNames, name) ?? manifest.folder;
  }
  const byName = lookup(manifest.fileNames, light?.fileNames, name);
  if (byName) return byName;
  const parts = name.split(".");
  for (let i = 1; i < parts.length; i++) {
    const byExt = lookup(manifest.fileExtensions, light?.fileExtensions, parts.slice(i).join("."));
    if (byExt) return byExt;
  }
  return manifest.file;
}

export function materialIconUrl(theme: FileIconTheme, iconName: string): string | undefined {
  const iconPath = theme.manifest.iconDefinitions[iconName]?.iconPath;
  if (!iconPath) return undefined;
  return theme.urls[iconPath.slice(iconPath.lastIndexOf("/") + 1).replace(/\.svg$/, "")];
}

let themePromise: Promise<FileIconTheme> | null = null;
let loadedTheme: FileIconTheme | null = null;

function loadFileIconTheme(): Promise<FileIconTheme> {
  themePromise ??= import("@/lib/file-icon-theme-data").then((mod) => {
    loadedTheme = { manifest: mod.materialIconManifest as MaterialIconManifest, urls: mod.materialIconUrls };
    return loadedTheme;
  });
  return themePromise;
}

export function useFileIconUrl(entry: { name: string; isDir: boolean; expanded?: boolean }): string | undefined {
  const scheme = useColorScheme();
  const [theme, setTheme] = useState<FileIconTheme | null>(loadedTheme);
  useEffect(() => {
    if (theme) return;
    let alive = true;
    void loadFileIconTheme().then((t) => { if (alive) setTheme(t); }, () => {});
    return () => { alive = false; };
  }, [theme]);
  if (!theme) return undefined;
  return materialIconUrl(theme, resolveMaterialIconName(theme.manifest, entry, scheme));
}
