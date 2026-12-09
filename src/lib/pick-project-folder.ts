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

/** Opens the native folder picker; null when there is none here or the person cancels. */
export async function pickProjectFolder(machine: string): Promise<{ machine: string; cwd: string } | null> {
  if (!canPickProjectFolder()) return null;
  const picked = await window.ogb?.pickFolder?.();
  return picked ? projectFolderFromPickedPath(picked, machine) : null;
}
