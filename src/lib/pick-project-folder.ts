import { api } from "@/state/store";
import type { HerdrResolveFileResponse } from "../../shared/herdr-workspace-types";

/** Where a terminal opens a folder the native picker returned. The picker on Windows reaches WSL's files as
 * `\\wsl.localhost\<distro>\...` (or `\\wsl$\...`); a Windows drive is opened from WSL through `/mnt/<drive>`. */
export function projectFolderFromPickedPath(picked: string, machine: string): { machine: string; cwd: string } {
  const unc = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+(.*)$/i.exec(picked);
  if (unc) return { machine: "wsl", cwd: unc[1]!.replace(/\\/g, "/").replace(/\/+$/, "") || "/" };
  const drive = /^([A-Za-z]):[\\/]?(.*)$/.exec(picked);
  if (drive && machine === "wsl") {
    return { machine: "wsl", cwd: `/mnt/${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, "/")}`.replace(/\/+$/, "") };
  }
  return { machine: drive ? "win32" : machine, cwd: picked };
}

/** The desktop app's folder picker, when this window can open one on this computer. */
export function canPickProjectFolder(): boolean {
  return Boolean(window.ogb?.pickFolder) && !window.ogb?.remoteClient?.active;
}

/** The folder the picker opens in: the given one, or WSL's home, as Windows reaches it. Windows' picker lists no WSL
 * distro unless the person has pinned one, so a WSL folder is otherwise out of reach. */
async function startFolder(machine: string, cwd: string | undefined): Promise<string | undefined> {
  if (machine !== "wsl" && !cwd) return undefined;
  try {
    const resolved = await api<HerdrResolveFileResponse>("/api/external-agents/fs/resolve", {
      method: "POST",
      body: JSON.stringify({ rawRef: cwd || "~", machine }),
      background: true,
    });
    return resolved?.hostPath;
  } catch {
    return undefined;
  }
}

/** Opens the native folder picker in `cwd`, or WSL's home; null when there is none here or the person cancels. */
export async function pickProjectFolder(machine: string, cwd?: string): Promise<{ machine: string; cwd: string } | null> {
  if (!canPickProjectFolder()) return null;
  const picked = await window.ogb?.pickFolder?.(await startFolder(machine, cwd?.trim() || undefined));
  return picked ? projectFolderFromPickedPath(picked, machine) : null;
}
