import type { ITheme } from "@xterm/xterm";

function parseRgbLuminance(cssColor: string): number {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(cssColor);
  if (m) {
    const r = Number(m[1]) / 255;
    const g = Number(m[2]) / 255;
    const b = Number(m[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const hex = cssColor.trim().replace(/^#/, "");
  if (hex.length === 6) {
    const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
    const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
    const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return 0.95;
}

function resolveCssColor(varName: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const probe = document.createElement("div");
  probe.style.color = `var(${varName}, ${fallback})`;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color || fallback;
  probe.remove();
  return computed;
}

function cssToHex(cssColor: string | undefined): string | undefined {
  if (!cssColor) return undefined;
  if (/^#[0-9a-f]{6}$/i.test(cssColor)) return cssColor.toLowerCase();
  const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(cssColor);
  return m ? `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : undefined;
}

/** The pane's colors for Herdr, which answers a program's color queries (OSC 10/11) with them. */
export function terminalDisplayColors(theme: ITheme): { bg?: string; fg?: string; cursor?: string } {
  const colors = { bg: cssToHex(theme.background), fg: cssToHex(theme.foreground), cursor: cssToHex(theme.cursor) };
  return Object.fromEntries(Object.entries(colors).filter(([, v]) => v));
}

export function buildSkinXtermTheme(): ITheme {
  const bg = resolveCssColor("--color-app", "#ffffff");
  const fg = resolveCssColor("--color-ink", "#18181b");
  const muted = resolveCssColor("--color-ink-tertiary", "#71717a");
  const isLight = parseRgbLuminance(bg) > 0.5;

  if (isLight) {
    return {
      background: bg,
      foreground: fg,
      cursor: fg,
      cursorAccent: bg,
      selectionBackground: "rgba(16, 132, 254, 0.20)",
      black: "#18181b",
      red: "#c93b2b",
      green: "#157f4b",
      yellow: "#9a6700",
      blue: "#0969da",
      magenta: "#8250df",
      cyan: "#0e7490",
      white: "#52525b",
      brightBlack: muted,
      brightRed: "#dc2626",
      brightGreen: "#16a34a",
      brightYellow: "#b45309",
      brightBlue: "#2563eb",
      brightMagenta: "#9333ea",
      brightCyan: "#0891b2",
      brightWhite: "#18181b",
    };
  }

  return {
    background: bg,
    foreground: fg,
    cursor: fg,
    cursorAccent: bg,
    selectionBackground: "rgba(96, 165, 250, 0.28)",
    black: "#27272a",
    red: "#f87171",
    green: "#4ade80",
    yellow: "#facc15",
    blue: "#60a5fa",
    magenta: "#c084fc",
    cyan: "#22d3ee",
    white: "#e4e4e7",
    brightBlack: muted,
    brightRed: "#fca5a5",
    brightGreen: "#86efac",
    brightYellow: "#fde047",
    brightBlue: "#93c5fd",
    brightMagenta: "#d8b4fe",
    brightCyan: "#67e8f9",
    brightWhite: "#fafafa",
  };
}
