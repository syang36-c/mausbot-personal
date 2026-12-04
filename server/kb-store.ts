// Reads the knowledge base from disk. Every path is checked against the base before any file is touched.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { validWirePath, windowsProblem } from "../electron/cloud-sync-rules.mjs";
import { writeFileAtomic } from "./atomic.ts";
import { mimeTypeForPath } from "./host/herdr-fs-resolve.ts";
import { KB_USER, commitKb, kbGit, type KbGitRun } from "./kb-git.ts";

export type KbErrorCode = "path" | "read-only" | "conflict" | "too-large" | "type" | "commit-failed";

const STATUS: Record<KbErrorCode, number> = {
  path: 400,
  "read-only": 403,
  conflict: 409,
  "too-large": 413,
  type: 415,
  "commit-failed": 500,
};

export class KbStoreError extends Error {
  readonly code: KbErrorCode;
  readonly status: number;
  readonly current?: string;
  readonly currentHash?: string;
  constructor(
    code: KbErrorCode,
    message: string,
    detail: { current?: string; currentHash?: string } = {},
  ) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    this.current = detail.current;
    this.currentHash = detail.currentHash;
  }
}

export type KbEntry = { name: string; path: string; kind: "dir" | "file"; size: number; mtimeMs: number };
export type KbDoc = { path: string; text: string; hash: string; exists: boolean };

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** `.git` and `.githooks` in any letter case: a case-insensitive disk opens them under either spelling. */
const PROTECTED = new Set([".git", ".githooks"]);

export type KbChange = { path: string; text: string; expectedHash?: string };

/** Pages the owner may edit: Markdown under wiki/, and the index. */
const EDITABLE = /^(?:wiki\/.+\.md|index\.md)$/;
const MAX_BYTES = 30 * 1024 * 1024;

export type KbStore = ReturnType<typeof createKbStore>;

export function createKbStore(root: string, options: { git?: KbGitRun } = {}) {
  const git = options.git ?? kbGit(root);
  // Edits are checked, written and committed one at a time, so two saves from the same hash cannot both pass.
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work);
    tail = run.catch(() => undefined);
    return run;
  };

  /** Checks a relative path and returns its absolute form; no part of it, as far as it exists, may be a link. */
  function resolve(rel: string): string {
    if (!validWirePath(rel) || windowsProblem(rel) || rel.split("/").some((part) => PROTECTED.has(part.toLowerCase()))) {
      throw new KbStoreError("path", `Not a path inside the knowledge base: ${rel}`);
    }
    let at = root;
    for (const part of rel.split("/")) {
      at = join(at, part);
      let info;
      try {
        info = lstatSync(at);
      } catch (error) {
        if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) break;
        throw error;
      }
      if (info.isSymbolicLink()) throw new KbStoreError("path", `Link in path: ${rel}`);
    }
    return join(root, ...rel.split("/"));
  }

  const ready = () => {
    try {
      // A base without its own repository would commit into whatever repository encloses it.
      return statSync(root).isDirectory() && existsSync(join(root, ".git"));
    } catch {
      return false;
    }
  };

  function listTree(dir = ""): KbEntry[] {
    const abs = dir === "" ? root : resolve(dir);
    if (!existsSync(abs)) return [];
    const entries: KbEntry[] = [];
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || !(entry.isDirectory() || entry.isFile())) continue;
      const info = lstatSync(join(abs, entry.name));
      entries.push({
        name: entry.name,
        path: dir === "" ? entry.name : `${dir}/${entry.name}`,
        kind: entry.isDirectory() ? "dir" : "file",
        size: info.size,
        mtimeMs: info.mtimeMs,
      });
    }
    return entries.sort((a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.kind === "dir" ? -1 : 1));
  }

  function readDoc(path: string): KbDoc {
    const abs = resolve(path);
    if (!existsSync(abs)) return { path, text: "", hash: "", exists: false };
    const info = statSync(abs);
    if (!info.isFile()) throw new KbStoreError("path", `Not a file: ${path}`);
    const bytes = readFileSync(abs);
    return { path, text: bytes.toString("utf8"), hash: sha256(bytes), exists: true };
  }

  async function commit(author: string, subject: string, paths: string[], currentHash?: string) {
    try {
      await commitKb(git, { author, subject, paths });
    } catch (error) {
      throw new KbStoreError("commit-failed", error instanceof Error ? error.message : String(error), { currentHash });
    }
  }

  /** The last part of an uploaded name, whichever separator it came with, held to what a Windows disk accepts. */
  function uploadName(name: string): string {
    const base = name.split(/[\\/]/).pop()!.normalize("NFC");
    if (!validWirePath(base) || windowsProblem(base)) throw new KbStoreError("path", `Not a usable file name: ${name}`);
    return base;
  }

  /** Writes `bytes` to `path` unless that very content is already there; other content under that name is never replaced. */
  function putRaw(path: string, bytes: Uint8Array) {
    if (bytes.length > MAX_BYTES) throw new KbStoreError("too-large", `Too large: ${path}`);
    const abs = resolve(path);
    // The name carries the content's hash: a file already there is this one.
    if (existsSync(abs)) return;
    mkdirSync(dirname(abs), { recursive: true });
    writeFileAtomic(abs, bytes);
  }

  const ASSET_TYPES = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

  /** An image for a page, named by its content so the same image is one file; it is committed before this returns. */
  function addAsset(name: string, bytes: Uint8Array): Promise<{ path: string }> {
    return serial(async () => {
      const base = uploadName(name);
      const ext = base.includes(".") ? base.split(".").pop()!.toLowerCase() : "";
      if (!ASSET_TYPES.has(ext)) throw new KbStoreError("type", `Not an image type: ${name}`);
      const path = `raw/assets/${sha256(bytes).slice(0, 12)}.${ext}`;
      putRaw(path, bytes);
      await commit(KB_USER, `add: ${path}`, [path]);
      return { path };
    });
  }

  /** A file kept as received; the capture that brought it commits it with the rest of its material. */
  function addInbox(name: string, bytes: Uint8Array): Promise<{ path: string }> {
    return serial(async () => {
      const path = `raw/inbox/${sha256(bytes).slice(0, 12)}-${uploadName(name).replace(/\s+/g, "-")}`;
      putRaw(path, bytes);
      return { path };
    });
  }

  function openRaw(path: string): { bytes: Buffer; mimeType: string } {
    const abs = resolve(path);
    const info = path.startsWith("raw/") && existsSync(abs) ? statSync(abs) : null;
    if (!info?.isFile()) throw new KbStoreError("path", `No such original: ${path}`);
    if (info.size > MAX_BYTES) throw new KbStoreError("too-large", `Too large: ${path}`);
    return { bytes: readFileSync(abs), mimeType: mimeTypeForPath(path) };
  }

  /** All of `changes` is checked first (path, boundary, size, hash), then written and committed once as `author`. */
  function writeBatch(changes: KbChange[], meta: { author: string; subject: string }): Promise<{ path: string; hash: string }[]> {
    return serial(async () => {
      const plan = changes.map((change) => {
        const abs = resolve(change.path);
        if (!EDITABLE.test(change.path)) throw new KbStoreError("read-only", `Not editable: ${change.path}`);
        if (Buffer.byteLength(change.text) > MAX_BYTES) throw new KbStoreError("too-large", `Too large: ${change.path}`);
        const current = readDoc(change.path);
        if ((change.expectedHash ?? "") !== current.hash) {
          throw new KbStoreError("conflict", `Changed since it was read: ${change.path}`, { current: current.text, currentHash: current.hash });
        }
        return { abs, path: change.path, text: change.text, hash: sha256(change.text), same: current.hash === sha256(change.text) };
      });
      for (const item of plan) {
        if (item.same) continue;
        mkdirSync(dirname(item.abs), { recursive: true });
        writeFileAtomic(item.abs, item.text);
      }
      const saved = plan.map(({ path, hash }) => ({ path, hash }));
      await commit(meta.author, meta.subject, saved.map((item) => item.path), saved[0]?.hash);
      return saved;
    });
  }

  async function saveDoc(path: string, text: string, options: { expectedHash?: string } = {}) {
    const [saved] = await writeBatch([{ path, text, expectedHash: options.expectedHash }], { author: KB_USER, subject: `edit: ${path}` });
    return { ...saved, text, exists: true };
  }

  return { ready, listTree, readDoc, writeBatch, saveDoc, addAsset, addInbox, openRaw };
}
