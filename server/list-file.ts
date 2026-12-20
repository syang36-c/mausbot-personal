import { readFileSync } from "node:fs";

export type ListFileRead = { rows: unknown[] } | "unreadable";

export function readListFile(file: string, key: string): ListFileRead {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? { rows: [] } : "unreadable"; }
  try {
    const disk = JSON.parse(text) as Record<string, unknown> | null;
    if (disk?.version === 1 && Array.isArray(disk[key])) return { rows: disk[key] as unknown[] };
  } catch { /* unreadable below */ }
  return "unreadable";
}
