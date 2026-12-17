import { access, readdir } from "node:fs/promises";
import { join } from "node:path";

const listed = new Map<string, Promise<string[]>>();

/** Where Windows sees a WSL distro's home folders. Reaching it may start the WSL machine, so it is only read on first use. */
export const wslHomesRoot = (distro: string): string => `\\\\wsl.localhost\\${distro}\\home`;

/** The first home folder under `root` holding any of `markers`, or "". The homes are listed once per root. */
export async function wslHomeWith(root: string, markers: readonly string[]): Promise<string> {
  let homes = listed.get(root);
  if (!homes) {
    homes = readdir(root, { withFileTypes: true }).then((entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name)), () => []);
    listed.set(root, homes);
  }
  for (const home of await homes) {
    const found = await Promise.all(markers.map((marker) => access(join(home, marker)).then(() => true, () => false)));
    if (found.includes(true)) return home;
  }
  return "";
}
