import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { hintSeen, hintSeenPatch } from "@/lib/onboarding";
import { api } from "@/state/store";
import { useOptionalStoreRef } from "@/state/store-ref";

const COPY = { "spot.approval": "onboarding.hint.approval", "spot.connector": "onboarding.hint.connector", "todo.card": "todos.chat.hint" } as const;
const shownHere = new Set<string>();

/** A one-line hint under a card, the first time one shows: approval and app cards in Simple mode (Advanced mode
 * spotlights them instead, FirstConversationTour), a todo card in both. Seen once it shows, in the same record the spotlight uses. */
export function CardHint({ id }: { id: keyof typeof COPY }) {
  const store = useOptionalStoreRef();
  const dispatch = store?.dispatch;
  const advanced = useAdvancedMode();
  const record = store?.state().config?.onboarding;
  // The todo hint has no spotlight, so Advanced mode shows it too.
  const [wanted] = useState(() => Boolean(dispatch) && (!advanced || id === "todo.card") && Boolean(record?.completedAt) && !hintSeen(record, id));
  const [show, setShow] = useState(false);
  useEffect(() => {
    // Claimed here, not while drawing, so only one of several cards drawn together takes it.
    if (!wanted || shownHere.has(id)) return;
    shownHere.add(id);
    setShow(true);
    const patch = hintSeenPatch(record, id);
    if (!patch) return;
    void api("/api/config", { method: "PUT", body: JSON.stringify(patch) })
      .then((config) => dispatch?.({ type: "configStatus", config }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  if (!show) return null;
  return <p data-card-hint={id} className="text-[12px] leading-4 text-ink-secondary">{t(COPY[id])}</p>;
}
