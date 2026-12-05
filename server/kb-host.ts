// The knowledge base as the app runs it: captures, the nightly tidy and the routes, over the base the owner has configured now.
import { join } from "node:path";

import { onConfigSaved, tidyHour, type AppConfig } from "./config.ts";
import { kbRoot } from "./kb-config.ts";
import { createKbCaptureRun, type KbCaptureStartOptions } from "./kb-capture-run.ts";
import { createKbCaptures } from "./kb-captures.ts";
import { kbGit } from "./kb-git.ts";
import { linksIn } from "./kb-index.ts";
import { lintKb } from "./kb-lint.ts";
import { createKbNightly, type KbNightlyDeps } from "./kb-nightly.ts";
import { openKb, type KbOpened } from "./kb-open.ts";
import { execKbQmd } from "./kb-qmd.ts";
import { kbStateFile } from "./kb-review.ts";
import { createKbRoutes } from "./routes/kb.ts";

export interface KbHostDeps {
  dataDir: string;
  config(): AppConfig;
  botExists(botId: string): boolean;
  createTask(botId: string, title: string): { threadId: string } | null | undefined;
  startTurn(botId: string, text: string, opts: { threadId: string } | KbCaptureStartOptions): Promise<unknown>;
  /** Written in a new task whose turn was refused before it began, so it does not open empty. */
  refused(threadId: string, message: string): void;
  /** To the admin's streams only. */
  broadcast(payload: Record<string, unknown>): void;
  engine(stewardBotId: string): ReturnType<KbNightlyDeps["engine"]>;
  stewardBusy(stewardBotId: string): boolean;
}

export function createKbHost(deps: KbHostDeps) {
  const cfg = deps.config;
  // How a capture or a question reaches the steward: a new task of its own, then a turn in it.
  const steward = {
    // A steward deleted since it was chosen is no steward: the person is asked to choose one.
    steward: () => { const id = cfg().kb?.stewardBotId; return id && deps.botExists(id) ? id : undefined; },
    createTask: async (botId: string, title: string) => { const task = deps.createTask(botId, title); if (!task) throw new Error("no such bot"); return { threadId: task.threadId }; },
    startTurn: (botId: string, text: string, opts: { threadId: string } | KbCaptureStartOptions) => deps.startTurn(botId, text, opts).catch((error: unknown) => {
      deps.refused(opts.threadId, error instanceof Error ? error.message : String(error));
      throw error;
    }),
  };
  const captures = createKbCaptures({
    file: join(deps.dataDir, "kb-captures.json"), root: () => kbRoot(cfg()), changed: (capture) => deps.broadcast({ kind: "kb.capture", capture }),
    run: (capture) => createKbCaptureRun({ ...steward, bindTarget: (id, botId, threadId) => captures.bindTarget(id, botId, threadId), git: kbGit(capture.root) })(capture),
  });
  // The pages, the nightly tidy and the review use the base opened once, and opened again when the root moves.
  let opened: KbOpened | undefined;
  const open = () => {
    const root = kbRoot(cfg());
    if (opened?.root !== root) {
      opened = openKb(deps.dataDir, root);
      captures.rootChanged();
    }
    return opened;
  };
  const stewardId = () => cfg().kb?.stewardBotId;
  const nightly = createKbNightly({
    tidyHour: () => tidyHour(cfg()),
    lint: () => {
      const { store, index, heat } = open();
      const pages = index.pages();
      const home = store.readDoc("index.md");
      return lintKb(pages, { indexLinks: home.exists ? linksIn("index.md", home.text, pages) : [], score: heat.score, now: Date.now() });
    },
    changedSince: (cursor) => open().index.pages({ includeSuperseded: true })
      .map((page) => ({ at: Math.floor(page.mtimeMs), path: page.path }))
      .sort((a, b) => a.at - b.at || (a.path < b.path ? -1 : 1))
      .filter((page) => !cursor || page.at > cursor.at || (page.at === cursor.at && page.path > cursor.path)),
    pagesFor: (paths) => paths.map((path) => open().store.readDoc(path)).filter((doc) => doc.exists).map(({ path, text, hash }) => ({ path, text, hash })),
    catalog: () => open().index.pages().map(({ path, title }) => ({ path, title })),
    engine: () => { const id = stewardId(); return id ? deps.engine(id) : null; },
    review: { submit: (batchId, proposals) => open().review.submit(batchId, proposals), paused: () => open().review.paused() },
    file: () => kbStateFile(deps.dataDir, kbRoot(cfg()), "kb-nightly"),
    // Without a knowledge base repository there is nothing to tidy; otherwise wait out the steward's own turn.
    busy: () => { const id = stewardId(); return !open().store.ready() || (id ? deps.stewardBusy(id) : false); },
  });
  const changed = () => deps.broadcast({ kind: "kb.changed" });
  // Another folder chosen while the app runs: the base is opened there now, and open pages read it again.
  onConfigSaved((before, after) => { if (kbRoot(before) === kbRoot(after)) return; open(); changed(); });
  const routes = createKbRoutes({ captures, kb: open, deepSearch: () => cfg().kb?.deepSearch === true, deep: { run: execKbQmd }, lastRun: () => nightly.status().lastRun ?? null, changed, ...steward });
  return {
    routes,
    /** A capture's own queue reports its turn and decides on any retry. */
    collecting: (threadId: string) => captures.collecting(threadId),
    /** Once the endpoint listens and the engines are read: a capture that was running goes back to its steward then. */
    start: () => { captures.start(); nightly.start(); },
    stop: () => nightly.stop(),
  };
}
