// Reads the knowledge base from disk. Every path is checked against the base before any file is touched.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fromMarkdown, type CompileContext, type Extension, type Token } from "mdast-util-from-markdown";
import { stringify as stringifyYaml } from "yaml";

import { KB_MAX_BYTES as MAX_BYTES, isKbText } from "../shared/kb-files.ts";
import { validWirePath, windowsProblem } from "../electron/cloud-sync-rules.mjs";
import { encodeText, fileText, type FileText } from "./editable-text.ts";
import { writeFileAtomic } from "./atomic.ts";
import { mimeTypeForPath } from "./host/herdr-fs-resolve.ts";
import { restoreKbBackup } from "./kb-init.ts";
import { FRONT_MATTER } from "./kb-index.ts";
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
export type KbDoc = FileText & { path: string; hash: string; exists: boolean };

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** `.git` and `.githooks` in any letter case: a case-insensitive disk opens them under either spelling. */
const PROTECTED = new Set([".git", ".githooks"]);

export type KbChange = { path: string; text: string; expectedHash?: string };

/** Pages the owner may edit: Markdown under wiki/, and the index. */
const EDITABLE = /^(?:wiki\/.+\.md|index\.md|practice\.md)$/;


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

  /** A name the store opens: not `.git`, and one Windows can hold. */
  // A name copied from a Mac may be in decomposed form; it is the same name, and opened as the disk spells it.
  const openable = (rel: string) => validWirePath(rel.normalize("NFC")) && !windowsProblem(rel) && !rel.split("/").some((part) => PROTECTED.has(part.toLowerCase()));

  /** Checks a relative path and returns its absolute form; no part of it, as far as it exists, may be a link. */
  function resolve(rel: string): string {
    if (!openable(rel)) {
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

  let checkedBackup = false;
  const ready = () => {
    try {
      // A base without its own repository would commit into whatever repository encloses it.
      if (!statSync(root).isDirectory() || !existsSync(join(root, ".git"))) return false;
    } catch {
      return false;
    }
    if (!checkedBackup) {
      checkedBackup = true;
      try {
        restoreKbBackup(root);
      } catch (error) {
        console.warn("Could not set up the knowledge base backup hook", error);
      }
    }
    return true;
  };

  function listTree(dir = ""): KbEntry[] {
    const abs = dir === "" ? root : resolve(dir);
    if (!existsSync(abs)) return [];
    const entries: KbEntry[] = [];
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      // A name the store would refuse to open is not listed, so one odd file cannot stop the whole base from listing.
      if (entry.name.startsWith(".") || !(entry.isDirectory() || entry.isFile()) || !openable(path)) continue;
      const info = lstatSync(join(abs, entry.name));
      entries.push({
        name: entry.name,
        path,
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
    if (info.size > MAX_BYTES) throw new KbStoreError("too-large", `Too large: ${path}`);
    if (!isKbText(path)) throw new KbStoreError("type", `Not text: ${path}`);
    const bytes = readFileSync(abs);
    return { path, ...fileText(bytes), hash: sha256(bytes), exists: true };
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
    // The name carries the content's hash: a file already there is this one; anything else in its place is not.
    if (existsSync(abs)) {
      if (!statSync(abs).isFile()) throw new KbStoreError("conflict", `Not a file: ${path}`);
      return;
    }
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

  /** A file kept as received, committed before this returns, as a clip is: the original is backed up whatever the steward commits. */
  function addInbox(name: string, bytes: Uint8Array): Promise<{ path: string }> {
    return serial(async () => {
      const path = `raw/inbox/${sha256(bytes).slice(0, 12)}-${uploadName(name).replace(/\s+/g, "-")}`;
      putRaw(path, bytes);
      await commit(KB_USER, `add: ${path}`, [path]);
      return { path };
    });
  }

  type MdNode = { type: string; url?: string; children?: MdNode[]; data?: { destination?: [number, number] } };
  // Same as mdast's own handler, plus where the address sits in the source, so only that span is ever replaced.
  const recordDestination: Extension = {
    exit: {
      resourceDestinationString(this: CompileContext, token: Token) {
        const url = this.resume();
        const node = this.stack[this.stack.length - 1] as unknown as MdNode;
        node.url = url;
        node.data = { destination: [token.start.offset, token.end.offset] };
      },
    },
  };
  const imageNodes = (markdown: string): MdNode[] => {
    const found: MdNode[] = [];
    const walk = (node: MdNode) => {
      if (node.type === "image" && node.url && node.data?.destination) found.push(node);
      node.children?.forEach(walk);
    };
    walk(fromMarkdown(markdown, { mdastExtensions: [recordDestination] }) as MdNode);
    return found;
  };

  /** Replaces the address of each image whose address is in `local`, back to front so the offsets stay valid. */
  function relinkImages(markdown: string, local: Map<string, string>): string {
    // A clip with no images kept is not parsed at all: a long article would hold the server for a quarter second.
    if (!local.size) return markdown;
    let out = markdown;
    for (const node of imageNodes(markdown).reverse()) {
      const target = local.get(node.url!);
      if (target === undefined) continue;
      const [start, end] = node.data!.destination!;
      out = out.slice(0, start) + target + out.slice(end);
    }
    return out;
  }

  const MAX_CLIP_IMAGES = 12;
  const MAX_CLIP_IMAGE_BYTES = 2 * 1024 * 1024;

  /**
   * A web page kept as an original. Its file is named by `id` (the capture's), so a resend, a restart on another day or a
   * retry after the write but before the queue finds the first copy and changes nothing.
   */
  function addClip(clip: { id: string; url: string; title: string; markdown: string; images?: { url: string; type: string; dataBase64: string }[] }): Promise<{ path: string }> {
    return serial(async () => {
      const tail = `-${sha256(clip.id).slice(0, 12)}.md`;
      const dir = resolve("raw/clips");
      const existing = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).find((entry) => entry.isFile() && new RegExp(`^\\d{8}${tail.replace(".", "\\.")}$`).test(entry.name))?.name : undefined;
      if (existing) {
        // A first attempt may have written the files and failed to commit; commit is idempotent.
        const path = `raw/clips/${existing}`;
        const text = readFileSync(resolve(path), "utf8");
        const body = text.slice(FRONT_MATTER.exec(text)?.[0].length ?? 0);
        const assets = new Set<string>();
        for (const node of imageNodes(body)) {
          if (!/^\.\.\/assets\/[0-9a-f]{12}\.(png|jpg|gif|webp)$/.test(node.url!)) continue;
          const asset = node.url!.replace(/^\.\.\//, "raw/");
          if (!existsSync(resolve(asset)) || !statSync(resolve(asset)).isFile()) throw new KbStoreError("conflict", `Image missing for ${path}: ${asset}`);
          assets.add(asset);
        }
        await commit(KB_USER, `add: ${path}`, [path, ...assets]);
        return { path };
      }
      const images = clip.images ?? [];
      if (images.length > MAX_CLIP_IMAGES) throw new KbStoreError("too-large", `More than ${MAX_CLIP_IMAGES} images`);
      const files = images.map((image) => {
        const [kind, sub = ""] = image.type.split(";")[0].trim().toLowerCase().split("/");
        const ext = sub === "jpeg" ? "jpg" : sub;
        if (kind !== "image" || !ASSET_TYPES.has(ext)) throw new KbStoreError("type", `Not an image type: ${image.type}`);
        const bytes = Buffer.from(image.dataBase64, "base64");
        if (bytes.length > MAX_CLIP_IMAGE_BYTES) throw new KbStoreError("too-large", `Image larger than 2 MiB: ${image.url}`);
        return { url: image.url, bytes, path: `raw/assets/${sha256(bytes).slice(0, 12)}.${ext}` };
      });
      const markdown = relinkImages(clip.markdown, new Map(files.map((file) => [file.url, `../${file.path.slice("raw/".length)}`])));
      const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      const path = `raw/clips/${day}${tail}`;
      const head = `---\n${stringifyYaml({ title: clip.title.replace(/\s+/g, " ").trim(), source: clip.url, captured: new Date().toISOString() })}---\n\n`;
      if (Buffer.byteLength(head + markdown) > MAX_BYTES) throw new KbStoreError("too-large", "The page is larger than 30 MiB");
      // Images first: a page file that exists always has its images.
      for (const file of files) putRaw(file.path, file.bytes);
      putRaw(path, Buffer.from(head + markdown));
      await commit(KB_USER, `add: ${path}`, [path, ...files.map((file) => file.path)]);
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

  /** All of `changes` is checked first (path, boundary, size, hash), then written and committed once as `author`. Runs inside the write queue. */
  async function checkedWrite(changes: KbChange[], meta: { author: string; subject: string }): Promise<{ path: string; hash: string }[]> {
    const plan = changes.map((change) => {
      const abs = resolve(change.path);
      if (!EDITABLE.test(change.path)) throw new KbStoreError("read-only", `Not editable: ${change.path}`);
      const current = readDoc(change.path);
      if ((change.expectedHash ?? "") !== current.hash) {
        throw new KbStoreError("conflict", `Changed since it was read: ${change.path}`, { current: current.text, currentHash: current.hash });
      }
      const bytes = !current.readOnly && encodeText(change.text, current.encoding);
      if (!bytes) throw new KbStoreError("read-only", `Cannot save in the original encoding: ${change.path}`);
      if (bytes.length > MAX_BYTES) throw new KbStoreError("too-large", `Too large: ${change.path}`);
      const hash = sha256(bytes);
      return { abs, path: change.path, bytes, hash, same: current.hash === hash };
    });
    for (const item of plan) {
      if (item.same) continue;
      mkdirSync(dirname(item.abs), { recursive: true });
      writeFileAtomic(item.abs, item.bytes);
    }
    const saved = plan.map(({ path, hash }) => ({ path, hash }));
    await commit(meta.author, meta.subject, saved.map((item) => item.path), saved[0]?.hash);
    return saved;
  }

  const writeBatch = (changes: KbChange[], meta: { author: string; subject: string }) => serial(() => checkedWrite(changes, meta));

  /** Rewrites one page from its current text, read inside the write queue so no save can land between the read and the write. */
  function rewriteDoc(path: string, edit: (current: KbDoc) => string, meta: { author: string; subject: string }): Promise<{ path: string; hash: string }> {
    return serial(async () => {
      const current = readDoc(path);
      const text = edit(current);
      if (text === current.text) return { path, hash: current.hash };
      const [saved] = await checkedWrite([{ path, text, expectedHash: current.hash }], meta);
      return saved!;
    });
  }

  async function saveDoc(path: string, text: string, options: { expectedHash?: string } = {}) {
    const [saved] = await writeBatch([{ path, text, expectedHash: options.expectedHash }], { author: KB_USER, subject: `edit: ${path}` });
    return { ...saved, text, exists: true };
  }

  return {
    ready, listTree, readDoc, writeBatch, rewriteDoc, saveDoc, addAsset, addInbox, addClip, openRaw,
    /** Runs `work` in the store's write queue, as Git work outside `writeBatch` (an undo) must, so no save runs in between. */
    exclusive: serial,
  };
}
