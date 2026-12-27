import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { navigateThreadMenu } from "../BotProjects";

/** A menu at a point: opens with the focus on its first item, moves by the arrow keys, Home and End, and gives the focus
 * back to what opened it unless a click or a choice took it elsewhere. Whoever draws it closes it. */
export function KeyboardMenu({ className, ...props }: ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    const menu = ref.current!;
    if (!menu.contains(document.activeElement)) menu.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      if (menu.contains(document.activeElement) && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  return <div ref={ref} role="menu" onMouseDown={(e) => e.stopPropagation()} onKeyDown={navigateThreadMenu} className={cn("touch-room", className)} {...props} />;
}
