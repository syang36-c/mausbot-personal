import { AlarmClock } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { ConfirmDialog } from "./ConfirmDialog";
import { t } from "@/lib/i18n";
import { dismissNotifications, reminderBannerId, type NotificationTarget } from "@/lib/notify";
import { reminderPopups } from "@/lib/reminder-popups";

/** A key or click already on its way when the popup takes the focus must not answer it unread. */
export const SETTLE_MS = 800;

/** A reminder that came due, over the whole page until the person answers it; several take their turn. */
export function ReminderPopup({ onOpen }: { onOpen: (target: NotificationTarget) => void }) {
  const reminder = useSyncExternalStore(reminderPopups.subscribe, reminderPopups.current, reminderPopups.current)[0];
  const shownAt = useRef(0);
  useEffect(() => { shownAt.current = Date.now(); }, [reminder?.id]);
  if (!reminder) return null;
  const answer = (open: boolean) => {
    if (Date.now() - shownAt.current < SETTLE_MS) return;
    reminderPopups.close(reminder.id);
    dismissNotifications([reminderBannerId(reminder.id)]);
    if (open) onOpen({ botId: reminder.botId, threadId: reminder.threadId });
  };
  return (
    <ConfirmDialog
      key={reminder.id}
      open
      layer="z-[100]"
      tone="neutral"
      icon={<AlarmClock size={18} />}
      title={reminder.title}
      body={<span className="block max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words text-[15px] text-ink">{reminder.body}</span>}
      cancelLabel={t("teamsNew.gotIt")}
      confirmLabel={t("canvas.openChat")}
      onCancel={() => answer(false)}
      onConfirm={() => answer(true)}
    />
  );
}
