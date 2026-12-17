// Who uploaded a file to attachments/: the file's uploader alone may discard it before it is sent, and on a Team Cloud a
// member's uploads are kept in people/<person>/uploads.json, so the ones nothing uses go when they leave.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { conversationAttachments } from "../conversation-attachments.ts";
import { writeFileAtomic } from "../atomic.ts";
import { personKey } from "../person-key.ts";
import type { RequestAuth } from "../request-auth.ts";

const UPLOADS = "uploads.json";
const MAX_UPLOADS = 5_000;

const uploadsFile = (dataDir: string, person: string) => join(dataDir, "people", person, UPLOADS);

export function memberUploads(dataDir: string, person: string): string[] {
  try {
    const names: unknown = JSON.parse(readFileSync(uploadsFile(dataDir, person), "utf8"));
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/** `member`: the uploader's person key when they are a Team Cloud member, so their uploads are remembered past a restart. */
export function createUploadOwners(dataDir: string) {
  const drafts = join(dataDir, "draft-uploads.json");
  const pending = new Map<string, string>();
  try {
    const saved = JSON.parse(readFileSync(drafts, "utf8"));
    for (const [name, owner] of Object.entries(saved)) if (typeof owner === "string") pending.set(name, owner);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const save = () => writeFileAtomic(drafts, JSON.stringify(Object.fromEntries(pending)), { mode: 0o600 });
  const forget = (name: string) => { if (pending.delete(name)) save(); };
  return {
    note(uploader: string, name: string, member?: string): void {
      if (!member) {
        pending.delete(name);
        pending.set(name, uploader);
        if (pending.size > MAX_UPLOADS) pending.delete(pending.keys().next().value!);
        return save();
      }
      const names = memberUploads(dataDir, member).filter((known) => known !== name);
      mkdirSync(join(dataDir, "people", member), { recursive: true, mode: 0o700 });
      writeFileAtomic(uploadsFile(dataDir, member), JSON.stringify([...names, name].slice(-MAX_UPLOADS)), { mode: 0o600 });
    },
    owns(uploader: string, name: string, member?: string): boolean {
      return member ? memberUploads(dataDir, member).includes(name) : pending.get(name) === uploader;
    },
    forget,
    sent(text: string) {
      if (!pending.size || !text.includes("<attached-")) return;
      const files = conversationAttachments([{ role: "user", text }]);
      const before = pending.size;
      for (const { path } of files) pending.delete(path.split(/[\\/]/).pop()!);
      if (pending.size < before) save();
    },
  };
}

/** The thread routes' `uploads` (server/routes/threads.ts): a session's uploader is its person, a paired phone's is that
 * phone, anything else "local"; on a Team Cloud (`team`) a member's are remembered past a restart. */
export function uploadsFor(owners: ReturnType<typeof createUploadOwners>, team: boolean) {
  const uploaderOf = (auth: RequestAuth) => auth.kind === "session" ? personKey(auth.session)
    : auth.companionDevice ? `companion:${auth.companionDevice}` : "local";
  const teamMemberOf = (auth: RequestAuth) => team && auth.kind === "session" && auth.session.membershipAuthority === "team" ? personKey(auth.session) : undefined;
  return {
    forget: owners.forget,
    sent: owners.sent,
    note: (auth: RequestAuth, name: string) => owners.note(uploaderOf(auth), name, teamMemberOf(auth)),
    owns: (auth: RequestAuth, name: string) => owners.owns(uploaderOf(auth), name, teamMemberOf(auth)),
  };
}
