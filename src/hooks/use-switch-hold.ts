import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The longest a chat switch keeps the chat it left on screen while the one it opens is read. */
export const SWITCH_HOLD_MS = 150;

interface Switchable {
  id: string;
  threadId: string;
  switchingTo?: string;
  awaitingThreadSnapshot?: boolean;
}

export function useSwitchHold<T extends Switchable>(selected: T | undefined, find: (id: string) => T | undefined, desktopAdvanced = false): T | undefined {
  const drawn = useRef<T | undefined>(undefined);
  const [expired, setExpired] = useState<string | null>(null);
  const target = desktopAdvanced && selected?.awaitingThreadSnapshot ? selected.threadId : selected?.switchingTo;
  const waitingFor = selected && target && ((desktopAdvanced && selected.awaitingThreadSnapshot) || target !== selected.threadId)
    ? `${selected.id}:${target}` : null;
  const previous = drawn.current;
  let from: T | undefined;
  if (waitingFor && expired !== waitingFor && previous) {
    if (desktopAdvanced) {
      if (!previous.awaitingThreadSnapshot) from = previous;
    } else if (previous.id !== selected?.id) from = find(previous.id);
  }
  const shown = from ?? selected;
  const holding = from !== undefined;
  useLayoutEffect(() => {
    drawn.current = shown;
  });
  useEffect(() => {
    // A switch that landed lets the next one to the same conversation hold again.
    if (waitingFor === null) return setExpired(null);
    if (!holding) return;
    const timer = setTimeout(() => setExpired(waitingFor), SWITCH_HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding, waitingFor]);
  return desktopAdvanced && from && selected ? { ...from, switchingTo: selected.threadId } : shown;
}
