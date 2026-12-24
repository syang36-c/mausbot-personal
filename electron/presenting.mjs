import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./resources/presenting-windows.ps1", import.meta.url));
const LIMIT_MS = 1_500;
/** SHQueryUserNotificationState: Windows' own presentation settings. 2 (busy) is also a full-screen video, 3 a game. */
const QUNS_PRESENTATION_MODE = 4;

/** The script is read from the app (inside the asar archive when packaged), which PowerShell cannot open as a file. */
function runScript() {
  const powershell = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const encoded = Buffer.from(readFileSync(SCRIPT, "utf8"), "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { timeout: LIMIT_MS, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** Whether the person is presenting. Anything unknown is "no": a popup over a slide is better than a missed one. */
export function createPresenting({ run = runScript, platform = process.platform } = {}) {
  return {
    async check() {
      if (platform !== "win32") return false;
      let timer;
      try {
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), LIMIT_MS); });
        const answer = JSON.parse(await Promise.race([run(), late]));
        return answer?.state === QUNS_PRESENTATION_MODE || answer?.slideshow === true;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
