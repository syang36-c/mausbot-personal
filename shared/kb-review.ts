// The review queue as the server sends it and the knowledge base page reads it.
export type KbProposalKind = "mechanical" | "link" | "tag" | "merge" | "rewrite" | "contradiction" | "delete" | "rename";
/** `kind` is what the server graded the change to, which may be lower than what was proposed. */
export type KbReviewItem = { id: string; kind: Exclude<KbProposalKind, "delete" | "rename">; path: string; reason: string; before: string; after?: string; sources?: string[]; batchId: string; createdAt: number };
export type KbNightlyRun = { at: number; batchId: string; auto: number; pending: number; deferred: number; error?: string };
export type KbReviewState = { items: KbReviewItem[]; lastRun: KbNightlyRun | null; paused: boolean };
