import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

import { createKbIndex, type KbHit } from "./kb-index.ts";
import { KB_DEEP_MAX_MS } from "./kb-search-eval.ts";
import { createKbStore } from "./kb-store.ts";

/** Runs a program and resolves with its stdout. */
export type KbQmdRun = (file: string, args: string[], options?: { timeoutMs?: number }) => Promise<string>;

/** Index and collection names are derived from the normalized root so each root gets its own. */
export function kbQmdNames(root: string) {
  const name = `omb-kb-${createHash("sha256").update(root.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()).digest("hex").slice(0, 12)}`;
  return { index: name, collection: name };
}

const KB_QMD_SETUP_MAX_MS = 60000;

export const kbQmdWslRoot = async (run: KbQmdRun, root: string) => (await run("wsl.exe", ["--exec", "wslpath", "-u", root], { timeoutMs: KB_QMD_SETUP_MAX_MS })).trim();

/** The embedding model the index is built with; a query must use the same one. */
export const KB_QMD_EMBED_MODEL = "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf";

/** qmd in the account's default WSL distro. `wsl.exe --exec` reads no shell profile, so the model is set here, and the
 * node qmd runs on is looked for where qmd is installed. */
export const runKbQmd = (run: KbQmdRun, args: string[], options?: { timeoutMs?: number }) =>
  run("wsl.exe", ["--exec", "sh", "-c", `PATH="$HOME/.local/bin:$PATH" QMD_EMBED_MODEL=${KB_QMD_EMBED_MODEL} exec "$HOME/.local/bin/qmd" "$@"`, "qmd", ...args], options);

export type KbQmdHit = { path: string; snippet?: string };

/** The top `limit` library paths for `q` in the root's own collection, each with qmd's snippet when it gave one. */
export async function queryKbQmd({ run, root, q, limit = 5, timeoutMs = KB_DEEP_MAX_MS }: { run: KbQmdRun; root: string; q: string; limit?: number; timeoutMs?: number }): Promise<KbQmdHit[]> {
  const { index, collection } = kbQmdNames(root);
  // Typed lines skip qmd's query expansion, whose model's cold start alone took queries past 15 s; a line must be one
  // line with balanced quotes.
  const line = q.replaceAll('"', " ").replace(/\s+/g, " ").trim();
  const out = await runKbQmd(run, ["--index", index, "query", `lex: ${line}\nvec: ${line}`, "-c", collection, "-n", String(limit), "--json"], { timeoutMs });
  // qmd names a hit `qmd://<collection>/<path>?index=<index>` with the file's name as it is, not URL-encoded.
  return (JSON.parse(out) as { file: string; snippet?: string }[]).map((hit) => {
    const rest = hit.file.slice(hit.file.indexOf("/", "qmd://".length) + 1);
    const at = rest.lastIndexOf("?index=");
    // The snippet's first line is qmd's "@@ -line,count @@" header.
    const snippet = hit.snippet?.replace(/^@@[^\n]*\n?/, "").trim();
    return { path: at < 0 ? rest : rest.slice(0, at), ...(snippet && { snippet }) };
  });
}

/** The real runner: stdout of a child process, which is ended when `timeoutMs` passes. */
export const execKbQmd: KbQmdRun = (file, args, options) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: options?.timeoutMs }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout))),
  );

const KB_QMD_INDEX_MAX_MS = 600000;

/** Search by meaning over the root's wiki, and keeping qmd's index of it current. */
export function createKbDeepSearch({ run, root, index = createKbIndex(createKbStore(root)), timeoutMs = KB_DEEP_MAX_MS }: { run: KbQmdRun; root: string; index?: ReturnType<typeof createKbIndex>; timeoutMs?: number }) {
  const { index: indexName, collection } = kbQmdNames(root);
  let reindexing: Promise<void> | undefined;
  let again = false;
  let added: Promise<boolean> | undefined;

  const update = async () => {
    // Made once per app run; qmd says "already exists" when an earlier run made it, any other failure skips this round and is tried again next time.
    const made = await (added ??= kbQmdWslRoot(run, root)
      .then((wslRoot) => runKbQmd(run, ["--index", indexName, "collection", "add", wslRoot, "--name", collection, "--mask", "wiki/**/*.md"], { timeoutMs: KB_QMD_SETUP_MAX_MS }))
      .then(() => true, (error: { stderr?: unknown; message?: string }) => {
        if (/already exists/i.test(String(error.stderr ?? ""))) return true;
        added = undefined;
        console.warn(`kb deep search: qmd collection add failed: ${error.message ?? error}`);
        return false;
      }));
    if (!made) return;
    await runKbQmd(run, ["--index", indexName, "update"], { timeoutMs: KB_QMD_INDEX_MAX_MS });
    await runKbQmd(run, ["--index", indexName, "embed", "-c", collection], { timeoutMs: KB_QMD_INDEX_MAX_MS });
  };

  return {
    /** Changes asked for while a run is going share the one run after it. */
    reindex(): Promise<void> {
      if (reindexing) { again = true; return reindexing; }
      const loop = async () => {
        do { again = false; await update(); } while (again);
      };
      reindexing = loop().finally(() => { reindexing = undefined; });
      return reindexing;
    },
    /** Pages kept by `filters`, in qmd's order; superseded pages only with `includeSuperseded`. */
    async search(q: string, { filters = {}, includeSuperseded }: { filters?: Record<string, string>; includeSuperseded?: boolean } = {}): Promise<KbHit[]> {
      // Reads the index as it stands: qmd answers while an update runs, a changed page counting once it is embedded.
      // Asked for more than are shown: filters and superseded pages drop some of qmd's first ones.
      const hits = await queryKbQmd({ run, root, q, limit: 20, timeoutMs });
      const kept = new Map((Object.keys(filters).length ? index.search("", { filters, includeSuperseded }) : index.pages({ includeSuperseded }).map((page) => ({ path: page.path, title: page.title }))).map((page) => [page.path, page.title]));
      // A hit by meaning has no matched words to mark.
      return hits.flatMap(({ path, snippet }, rank) => (kept.has(path) ? [{ path, title: kept.get(path)!, snippets: snippet ? [{ text: snippet, start: 0, end: 0 }] : [], score: hits.length - rank }] : [])).slice(0, 5);
    },
  };
}
