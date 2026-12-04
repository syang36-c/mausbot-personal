export type DesktopNotificationNote = {
  title: string;
  body: string;
  tag?: string;
  silent?: boolean;
  /** The bot's picture, on the page's own origin. */
  picture?: string;
  /** A knowledge-base page (`wiki/…` or `raw/…`) the click opens instead of the thread. */
  kbPath?: string | null;
} & ({ botId: string; threadId: string } | { capture: { id: string; title: string; body: string } });

export interface DesktopNotificationsBridge {
  /** Resolves false when main shows nothing (no system support, or not this window's page): the page shows its own. */
  show(note: DesktopNotificationNote): Promise<boolean>;
  /** A click on one of them brought this page up: open that thread. */
  onOpen(cb: (target: { botId: string; threadId: string } | { kbPath: string } | { capture: { id: string; title: string; body: string } }) => void): () => void;
}
