import { execFile } from "node:child_process";

/** Runs Git for Windows in the knowledge base root and never signs, so a personal signing setup cannot stop a commit; a failed run rejects with Git's own message. */
export function kbGit(root: string): (args: string[]) => Promise<string> {
  return (args) => new Promise((resolve, reject) => {
    execFile("git", ["-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout);
    });
  });
}

/** Who a commit is made as: the owner's own edits and uploads, and the nightly tidy. */
export const KB_USER = "kb-user";
export const KB_NIGHTLY = "kb-nightly";

export type KbGitRun = (args: string[]) => Promise<string>;

/** Commits exactly `paths` once as `author`; nothing is committed when they hold no change, so a retry never doubles up. */
export async function commitKb(git: KbGitRun, input: { author: string; subject: string; paths: string[] }): Promise<void> {
  const base = ["--literal-pathspecs", "-c", `user.name=${input.author}`, "-c", "user.email=kb@local"];
  await git([...base, "add", "--", ...input.paths]);
  if (!(await git([...base, "diff", "--cached", "--name-only", "--", ...input.paths])).trim()) return;
  await git([...base, "commit", "-m", input.subject, `--author=${input.author} <kb@local>`, "--", ...input.paths]);
}

export type KbRecentChange = { hash: string; at: number; author: string; subject: string; files: { status: string; path: string }[] };

const INGEST_HEADING = /^## \[[^\]]*\] ingest \|.*$/;
const RECENT_ENTRIES = 20;

const ingestHeadings = (text: string) => text.split(/\r?\n/).filter((line) => INGEST_HEADING.test(line));

/**
 * The commits that introduced the newest `log.md` ingest entries still in it, newest first. An edit or a revert adds no
 * entry heading, so it takes no place; a heading that was later removed counts for nothing.
 */
export async function recentChanges(git: KbGitRun, logText: string, limit = RECENT_ENTRIES): Promise<KbRecentChange[]> {
  const wanted = new Map<string, number>();
  for (const heading of ingestHeadings(logText).slice(-RECENT_ENTRIES)) wanted.set(heading, (wanted.get(heading) ?? 0) + 1);
  if (!wanted.size) return [];
  const history = await git(["log", "-p", "-U0", "--no-renames", "--format=%x01%H", "--", "log.md"]);
  const hashes: string[] = [];
  for (const record of history.split("\u0001").slice(1)) {
    const [hash, ...diff] = record.split("\n");
    let used = false;
    for (const line of diff) {
      const heading = line.startsWith("+") && !line.startsWith("+++") ? line.slice(1).replace(/\r$/, "") : "";
      if (INGEST_HEADING.test(heading) && (wanted.get(heading) ?? 0) > 0) {
        wanted.set(heading, wanted.get(heading)! - 1);
        used = true;
      }
    }
    if (used) hashes.push(hash);
  }
  if (!hashes.length) return [];
  const shown = await git(["log", "-z", "--no-walk=unsorted", "--no-renames", "--name-status", "--format=%x01%H%x02%an%x02%at%x02%s%x02", ...hashes.slice(0, limit)]);
  return shown.split("\u0001").slice(1).map((record) => {
    const [hash, author, at, subject, rest = ""] = record.split("\u0002");
    const tokens = rest.split("\0").map((token) => token.trim()).filter(Boolean);
    const files: KbRecentChange["files"] = [];
    for (let i = 0; i + 1 < tokens.length; i += 2) files.push({ status: tokens[i], path: tokens[i + 1] });
    return { hash, at: Number(at) * 1000, author, subject, files };
  });
}
