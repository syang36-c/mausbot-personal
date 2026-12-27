import { useEffect, useState } from "react";

/** Whether something waited for has taken long enough to say why. */
export function useSlow(waits: boolean, afterMs = 4_000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setSlow(true), afterMs);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [waits, afterMs]);
  return slow && waits;
}
