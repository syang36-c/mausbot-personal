import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { foldIdentity, scanFileTexts } from "./bots-text.ts";
import { DATA_FORMAT, stampDataFormat } from "./data-format.ts";
import { quickCheck, REGISTRY_DB_VERSION, registryDbPath } from "./registry-db.ts";
import { acceptHash, drainSliced, FLIPPED_PRAGMAS, FLIPPED_VERSION, getMetaJson, getMetaWord, setMeta, writeRecordsFile } from "./registry-flipped-io.ts";
import { checkFlippedFiles } from "./registry-flipped-load.ts";
import { bumpGeneration, loadErrorOf } from "./registry-flipped-open.ts";
import { FLIP_UNBLOCK_CLEAN_STARTS, FLIP_UNBLOCK_DAYS_MS, readRegistryHistory, recordPromoteFailure, recordRegistryFlip } from "./registry-history.ts";
import { loadCompareSliced } from "./registry-load-compare.ts";
import type { FileTexts, RowFile } from "./registry-rows.ts";
import type { RegistryFolderState } from "./registry-state.ts";

export function promoteVerifiedRows(dataDir: string, version: string, state: RegistryFolderState): boolean {
  if (state.db.kind !== "ok" || state.db.version !== REGISTRY_DB_VERSION || state.db.layout !== "json" || !state.files.allInline) return false;
  const history = readRegistryHistory(dataDir);
  const recent = history.starts.slice(-FLIP_UNBLOCK_CLEAN_STARTS);
  const at = Date.now();
  if (history.flipBlocked || recent.length < FLIP_UNBLOCK_CLEAN_STARTS || recent.some((start) => start?.loadCompare?.result !== "clean")) return false;
  if (history.cleanSince === null || at - history.cleanSince < FLIP_UNBLOCK_DAYS_MS) return false;

  const pathOf = (file: RowFile) => join(dataDir, `${file}.json`);
  const files = new Map<RowFile, string>();
  const loaded: Partial<Record<RowFile, FileTexts>> = {};
  const identities: Partial<Record<RowFile, string>> = {};
  const threads = new Set<string>();
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(registryDbPath(dataDir));
    db.exec(FLIPPED_PRAGMAS);
    db.exec("BEGIN IMMEDIATE");
    if (getMetaWord(db, "layout") !== "json" || getMetaJson<{ state: string }>(db, "backfill")?.state !== "done" || quickCheck(db) !== "ok") return false;
    if (db.prepare("SELECT 1 FROM tombstones LIMIT 1").get()) return false;
    for (const file of ["bots", "groups"] as const) {
      let raw: string;
      try { raw = readFileSync(pathOf(file), "utf8"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      const owners = drainSliced(scanFileTexts(raw));
      const seen = new Set<string>();
      for (const owner of owners) {
        if (!owner.id || seen.has(owner.id)) return false;
        seen.add(owner.id);
        for (const id of owner.ids ?? []) {
          if (!id || threads.has(id)) return false;
          threads.add(id);
        }
      }
      files.set(file, raw);
      loaded[file] = { owners, identity: foldIdentity(owners) };
      identities[file] = getMetaWord(db, `identity.${file}`) ?? undefined;
    }
    if (!threads.size || db.prepare("SELECT COUNT(*) AS n FROM threads WHERE deleted_at IS NULL").get()?.n !== threads.size) return false;
    const comparison = drainSliced(loadCompareSliced(db, loaded, identities, true));
    if (comparison.result !== "clean" || comparison.counts.compared !== threads.size) return false;

    const generation = bumpGeneration(db, 0);
    for (const file of files.keys()) acceptHash(db, file, loaded[file]!.identity);
    checkFlippedFiles({ db, pathOf, generation, accepted: { records: false, threads: false }, log: console.warn });
    for (const [file, raw] of files) writeRecordsFile(join(dataDir, `${file}.before-rows.json`), raw);
    setMeta(db, "layout", "rows");
    db.exec(`PRAGMA user_version = ${FLIPPED_VERSION}`);
    stampDataFormat(dataDir, version, DATA_FORMAT, writeRecordsFile);
    db.exec("COMMIT");
    recordRegistryFlip(dataDir, { at, durationMs: Date.now() - at, threadsBefore: threads.size, threadsAfter: comparison.counts.compared });
    return true;
  } catch (error) {
    const failure = loadErrorOf(error, "switching the conversations to rows");
    if (failure.reason === "db_damaged") throw failure;
    console.warn(`[registry-promote] the conversations stay in bots.json and groups.json: ${failure.detail}`);
    recordPromoteFailure(dataDir, failure.reason, at);
    return false;
  } finally {
    db?.close();
  }
}
