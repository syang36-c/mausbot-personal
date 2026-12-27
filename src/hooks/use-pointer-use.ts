import { useEffect, useState } from "react";

const NAVIGATION_KEYS = new Set(["Tab", "Enter", " ", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/**
 * Whether a control was last used with a pointer, which hides its focus ring (`data-pointer-used`) until a key moves or
 * presses something. Chrome (158) matches :focus-visible on a scripted focus that follows an element showing its ring,
 * and on any key, Shift or a letter included, pressed while an element has focus: without this, a control focused by a
 * click would show the ring to someone who only clicked.
 */
export function usePointerUse() {
  const [pointer, setPointer] = useState(false);
  useEffect(() => {
    if (!pointer) return;
    const key = (event: KeyboardEvent) => { if (NAVIGATION_KEYS.has(event.key)) setPointer(false); };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [pointer]);
  return { "data-pointer-used": pointer ? "" : undefined, onPointerDown: () => setPointer(true) };
}
