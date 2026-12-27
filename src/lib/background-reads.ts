import { api } from "@/state/api";

/** A browser opens 6 connections to one server, and live events hold one of them. What the pages of terminals keep reading takes at most this many of them,
 * so that a slow machine never holds up what the person clicks. */
const MOST = 2;
let running = 0;
const waiting: Array<() => void> = [];

export async function backgroundRead<T>(path: string, init?: { signal?: AbortSignal }): Promise<T> {
  if (running < MOST) running++;
  else await new Promise<void>((start) => { waiting.push(start); });
  try { return await api<T>(path, { ...init, background: true }); }
  finally {
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}
