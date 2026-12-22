// "Which one?": one button per candidate; the press keeps that row of the held commands (§6.1).
import { useId, useState } from "react";

import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { CardShell, end, heading, useCardOps } from "./TodoCardShell";

export function TodoAskCard({ message }: { message: Message }) {
  const card = message.todo!;
  const head = useId();
  const ops = useCardOps();
  const [sent, setSent] = useState(false);
  return (
    <CardShell kind={card.kind} headId={head} ops={ops}>
      <h3 id={head} className={heading}>{card.head ?? t("todos.chat.which")}</h3>
      <ul>
        {card.items.map((item) => (
          <li key={item.opId} className="flex min-h-9 items-center">
            <button type="button" disabled={ops.busy || ops.offline || sent}
              onClick={() => void ops.send([{ kind: "confirm", fields: { messageId: message.id, rows: [{ opId: item.opId }] } }], () => setSent(true))}
              className="ui-button ui-button-ghost ui-button-sm w-full min-w-0 justify-between">
              <span dir="auto" className="min-w-0 truncate">{item.title}</span>
              <span className={end}>{item.before}</span>
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  );
}
