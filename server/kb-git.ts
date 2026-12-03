import { execFile } from "node:child_process";

/** Runs Git for Windows in the knowledge base root; a failed run rejects with Git's own message. */
export function kbGit(root: string): (args: string[]) => Promise<string> {
  return (args) => new Promise((resolve, reject) => {
    execFile("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout);
    });
  });
}
