import { useId, type CSSProperties } from "react";
import { Terminal } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ExternalAgentAttention, ExternalAgentSource } from "../../../shared/external-agents";

export type AgentBrandKind = "claude" | "agy" | "codex" | "gemini" | "cursor" | "terminal";

export function resolveAgentBrand(
  program?: string | null,
  source?: ExternalAgentSource | string | null,
): AgentBrandKind {
  const p = String(program ?? "").trim().toLowerCase();
  const s = String(source ?? "").trim().toLowerCase();
  if (s === "agy-desktop" || p.includes("agy") || p.includes("antigravity")) return "agy";
  if (s === "claude-standalone" || p.includes("claude")) return "claude";
  if (s === "codex-standalone" || p.includes("codex") || p.includes("openai")) return "codex";
  if (p.includes("gemini")) return "gemini";
  if (p.includes("cursor")) return "cursor";
  return "terminal";
}

export function agentBrandLabel(
  program?: string | null,
  source?: ExternalAgentSource | string | null,
): string {
  switch (resolveAgentBrand(program, source)) {
    case "agy":
      return "Antigravity";
    case "claude":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "gemini":
      return "Gemini";
    case "cursor":
      return "Cursor";
    default: {
      const trimmed = String(program ?? "").trim();
      return trimmed || "Terminal";
    }
  }
}

export interface AgentBrandIconProps {
  program?: string | null;
  source?: ExternalAgentSource | string | null;
  size?: number;
  className?: string;
  title?: string;
}

/** Brand marks ported from `herdr-app/defaults/icons/` with unique per-instance SVG IDs. */
export function AgentBrandIcon({
  program,
  source,
  size = 16,
  className,
  title,
}: AgentBrandIconProps) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const brand = resolveAgentBrand(program, source);
  const a11yProps = title
    ? ({ role: "img", "aria-label": title } as const)
    : ({ "aria-hidden": true } as const);

  if (brand === "claude") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", className)}
        {...a11yProps}
      >
        {title && <title>{title}</title>}
        <path
          fill="#D97757"
          fillRule="evenodd"
          clipRule="evenodd"
          d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
        />
      </svg>
    );
  }

  if (brand === "agy") {
    const maskId = `agy-mask-${rawId}`;
    const gradTop = `agy-top-${rawId}`;
    const gradLeft = `agy-left-${rawId}`;
    const gradRight = `agy-right-${rawId}`;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", className)}
        {...a11yProps}
      >
        {title && <title>{title}</title>}
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="1" width="24" height="23">
            <path
              fill="#fff"
              d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"
            />
          </mask>
          <linearGradient id={gradTop} x1="4" y1="1" x2="20" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FBBC04" />
            <stop offset="52%" stopColor="#FC413D" />
            <stop offset="100%" stopColor="#3186FF" />
          </linearGradient>
          <linearGradient id={gradLeft} x1="0" y1="5" x2="12" y2="23" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#00B95C" />
            <stop offset="100%" stopColor="#3186FF" />
          </linearGradient>
          <linearGradient id={gradRight} x1="12" y1="8" x2="23" y2="23" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FC413D" />
            <stop offset="100%" stopColor="#3186FF" />
          </linearGradient>
        </defs>
        <g mask={`url(#${maskId})`}>
          <rect x="0" y="0" width="24" height="24" fill={`url(#${gradTop})`} />
          <path d="M0 4h12v20H0z" fill={`url(#${gradLeft})`} opacity="0.88" />
          <path d="M12 7h12v17H12z" fill={`url(#${gradRight})`} opacity="0.85" />
        </g>
      </svg>
    );
  }

  if (brand === "codex") {
    const gradId = `codex-grad-${rawId}`;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", className)}
        {...a11yProps}
      >
        {title && <title>{title}</title>}
        <defs>
          <linearGradient id={gradId} x1="12" y1="3" x2="12" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#8E82FF" />
            <stop offset="0.5" stopColor="#5B86FF" />
            <stop offset="1" stopColor="#3941FF" />
          </linearGradient>
        </defs>
        <path
          fill={`url(#${gradId})`}
          d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335 5.81 5.81 0 01-.784-1.578 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.39-.26.808-.434 1.247-.557a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z"
        />
      </svg>
    );
  }

  if (brand === "gemini") {
    const gradId = `gemini-grad-${rawId}`;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", className)}
        {...a11yProps}
      >
        {title && <title>{title}</title>}
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4E86F8" />
            <stop offset="100%" stopColor="#9B72CB" />
          </linearGradient>
        </defs>
        <path
          fill={`url(#${gradId})`}
          d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"
        />
      </svg>
    );
  }

  if (brand === "cursor") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        fillRule="evenodd"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0 text-ink", className)}
        {...a11yProps}
      >
        {title && <title>{title}</title>}
        <path d="M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z" />
      </svg>
    );
  }

  return (
    <Terminal
      size={size}
      aria-hidden={title ? undefined : "true"}
      aria-label={title}
      className={cn("shrink-0 text-ink-secondary", className)}
    />
  );
}

const SPACE_COLOR_VARS: Record<string, string> = {
  ansi6: "var(--identity-teal)",
  teal: "var(--identity-teal)",
  ansi3: "var(--identity-orange)",
  orange: "var(--identity-orange)",
  ansi4: "var(--identity-blue)",
  blue: "var(--identity-blue)",
  ansi5: "var(--identity-purple)",
  purple: "var(--identity-purple)",
  ansi2: "var(--identity-green)",
  green: "var(--identity-green)",
  ansi1: "var(--identity-pink)",
  pink: "var(--identity-pink)",
  coral: "var(--identity-coral)",
  cyan: "var(--identity-cyan)",
  red: "var(--identity-red)",
};

const SPACE_PALETTE_CYCLE = [
  "var(--identity-teal)",
  "var(--identity-orange)",
  "var(--identity-green)",
  "var(--identity-blue)",
  "var(--identity-purple)",
  "var(--identity-pink)",
] as const;

const LEADING_EMOJI_RE = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?)/u;

export function extractSpaceGlyph(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  if (trimmed === "~") return "~";
  const emoji = LEADING_EMOJI_RE.exec(trimmed);
  if (emoji?.[0]) return emoji[0];
  const first = [...trimmed][0];
  return first ? first.toUpperCase() : "?";
}

export function resolveSpaceColorVar(name: string, color?: string | null): string {
  const key = String(color ?? "").trim().toLowerCase();
  if (key && SPACE_COLOR_VARS[key]) return SPACE_COLOR_VARS[key]!;
  if (name.trim() === "~") return "var(--identity-teal)";
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return SPACE_PALETTE_CYCLE[Math.abs(hash) % SPACE_PALETTE_CYCLE.length]!;
}

export interface SpaceBadgeProps {
  name: string;
  color?: string | null;
  size?: "sm" | "md";
  className?: string;
}

/** Colored rounded-md letter tile (`[~]`, `[S]`, `[O]`) matching Herdr's Spaces sidebar. */
export function SpaceBadge({ name, color, size = "sm", className }: SpaceBadgeProps) {
  const glyph = extractSpaceGlyph(name);
  const bg = resolveSpaceColorVar(name, color);
  const style: CSSProperties = {
    backgroundColor: bg,
    color: "var(--color-accent-ink)",
  };

  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-md font-semibold leading-none",
        size === "sm" ? "size-[18px] text-[11px]" : "size-5 text-[11px]",
        className,
      )}
    >
      {glyph}
    </span>
  );
}

export interface AgentStatusRingProps {
  attention: ExternalAgentAttention;
  unreadDone?: boolean;
  size?: number;
  className?: string;
  label?: string;
}

/** Live status ring for agent rows, tabs, and pane headers (`working`, `blocked`, `unreadDone`, `idle`). */
export function AgentStatusRing({
  attention,
  unreadDone = false,
  size = 13,
  className,
  label,
}: AgentStatusRingProps) {
  const a11y = label
    ? ({ role: "img", "aria-label": label } as const)
    : ({ "aria-hidden": true } as const);

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5", className)} {...a11y}>
      {unreadDone && attention !== "working" && attention !== "blocked" && (
        <span className="size-1.5 shrink-0 rounded-full bg-accent" />
      )}
      {attention === "working" ? (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          className="shrink-0 animate-spin text-success motion-reduce:animate-none"
        >
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.24" strokeWidth="2.2" />
          <path
            d="M13.5 8a5.5 5.5 0 0 0-5.5-5.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      ) : attention === "blocked" ? (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0 text-warning">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="2" />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" />
        </svg>
      ) : attention === "error" ? (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0 text-danger">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="2" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </svg>
      ) : (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0 text-ink-tertiary">
          <circle cx="8" cy="8" r="5.25" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.75" />
        </svg>
      )}
    </span>
  );
}
