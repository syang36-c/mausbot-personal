import { t } from "@/lib/i18n";
import { ApiError } from "@/state/api";

/** Nothing answered: `fetch` rejects with a TypeError, and a tunnel or relay in between answers for a server that is away, without the reason the server itself always gives. */
const unreached = (err: unknown) => err instanceof TypeError || (err instanceof ApiError && err.status >= 502 && err.status <= 504 && !err.body?.error);

/** What failed, in words. */
export function failureText(err: unknown, sending = false): string {
  if (unreached(err)) return t(sending ? "externalAgents.unreached.send" : "externalAgents.unreached");
  return err instanceof Error ? err.message : String(err);
}

/** The words of a failure that is over once the app is connected again. */
export const isUnreachedText = (text: string | null | undefined): boolean =>
  Boolean(text && ["externalAgents.unreached", "externalAgents.unreached.send"].some((key) => text.endsWith(t(key as "externalAgents.unreached"))));
