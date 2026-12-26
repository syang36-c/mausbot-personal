import { GalleryVerticalEnd } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { openCards, useCards } from "@/state/cards";
import { CornerMark } from "../StatusMark";

/** The pending cards as one of the sidebar's top icons: brings the card up wherever it is kept, an empty one too, with a dot while something waits for them to do. */
export function CardsEntry({ className, iconSize }: { className: string; iconSize: number }) {
  const cards = useCards()?.cards;
  if (!cards) return null;
  const count = cards.filter((card) => card.kind === "act").length;
  const label = count ? t("cards.stack", { count }) : t("cards.openCard");
  return (
    <button type="button" data-sidebar-cards={count} aria-label={label} title={label} onClick={() => openCards({})} className={cn("relative", className)}>
      <GalleryVerticalEnd size={iconSize} aria-hidden="true" />
      <CornerMark mark={count > 0 ? "needs" : null} label="" />
    </button>
  );
}
