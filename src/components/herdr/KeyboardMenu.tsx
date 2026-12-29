import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { navigateThreadMenu } from "../BotProjects";

/** A menu at a point: opens with the focus on its first item, moves by the arrow keys, Home and End, clamps itself inside
 * the viewport using its measured bounds, closes on Tab when `onClose` is given, and gives focus back to what opened it. */
export function KeyboardMenu({ className, onClose, onKeyDown, style, ...props }: ComponentProps<"div"> & { onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    const menu = ref.current!;
    if (typeof window !== "undefined") {
      const rect = menu.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        const margin = 8;
        if (rect.right > window.innerWidth - margin) {
          menu.style.left = `${Math.max(margin, window.innerWidth - rect.width - margin)}px`;
        } else if (rect.left < margin && menu.style.left) {
          menu.style.left = `${margin}px`;
        }
        if (rect.bottom > window.innerHeight - margin) {
          menu.style.top = `${Math.max(margin, window.innerHeight - rect.height - margin)}px`;
        } else if (rect.top < margin && menu.style.top) {
          menu.style.top = `${margin}px`;
        }
      }
    }
    if (!menu.contains(document.activeElement)) menu.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      if (menu.contains(document.activeElement) && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [opener, style?.left, style?.top]);
  return (
    <div
      ref={ref}
      role="menu"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === "Tab") {
          onClose?.();
          return;
        }
        navigateThreadMenu(e, onClose);
      }}
      className={cn("touch-room", className)}
      {...props}
    />
  );
}
