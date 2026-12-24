import { AlarmClock } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import type { TodoAlerts, TodoOp } from "../../../shared/todo";
import { Layer, useIsTopLayer } from "@/components/Layer";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { notificationSoundsEnabled } from "@/lib/notification-preferences";
import { deliverNotification, dismissNotifications } from "@/lib/notify";
import { useShowThreads } from "@/lib/thread-preferences";
import { useTodoAlerts } from "@/lib/todos";
import { openNotificationTarget, useStore } from "@/state/store";

/** A key or click already on its way when the popup appears or moves must not answer it unread. */
const SETTLE_MS = 800;
const OFFLINE_WITHDRAW_MS = 30_000;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};

type Alert = TodoAlerts["alerts"][number];

/** A restored backup can ring the same id again, under another epoch. */
const ringKeyIn = (epoch: string | undefined) => (alert: Alert) => `${epoch}-${alert.id}-${alert.attempt}`;
const target = (alert: Alert): TodoOp["target"] => ({ id: alert.todoId, seriesId: alert.seriesId, occurrenceDate: alert.occurrenceDate, ringId: alert.id, attempt: alert.attempt });
const command = (action: string) =>
  action === "snooze10" || action === "snooze60"
    ? { kind: "snooze", fields: { minutes: Number(action.slice("snooze".length)) } }
    : { kind: action === "backfill" ? "done" : action };

/** Holds the focus while it is up: Tab stays inside, Escape closes, and whatever had the focus before gets it back. */
function Dialog({ changed, wide, onEscape, children }: { changed: string; wide: boolean; onEscape: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;
  const isTop = useIsTopLayer();
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The dialog, not a button, takes the focus: a key already on its way answers nothing.
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        escape.current();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = dialog.current!.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      if (!controls.length) { event.preventDefault(); dialog.current!.focus(); return; }
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      const from = document.activeElement;
      if (event.shiftKey && (from === first || from === dialog.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && from === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [isTop]);
  // A button that went away or was disabled leaves the focus nowhere.
  useEffect(() => {
    const focused = document.activeElement;
    if (isTop() && (!dialog.current?.contains(focused) || focused?.matches(":disabled"))) dialog.current?.focus();
  }, [changed, isTop]);
  return (
    <div ref={dialog} role="alertdialog" aria-modal="true" aria-label={t("todos.title")} tabIndex={-1} data-look="dialog" data-todo-alerts
      className={cn("max-h-full w-full overflow-y-auto rounded-2xl border border-hairline/50 bg-panel p-5 shadow-2xl", wide ? "max-w-[960px]" : "max-w-[520px]")}>
      {children}
    </div>
  );
}

/** The todos ringing now, over the page of a browser. The desktop app draws its own, so nothing comes here in it. */
export function ReminderPopup() {
  const { alerts, submit, withdraw } = useTodoAlerts();
  const { state, dispatch } = useStore();
  const { connected } = state;
  const threadsShown = useShowThreads();
  const follow = useRef<(open: Partial<Alert["open"]>) => void>(() => {});
  follow.current = (open) => openNotificationTarget(dispatch, open, state, threadsShown);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  const [revealed, setRevealed] = useState(false);
  const reported = useRef(new Set<string>());
  const raised = useRef(new Set<string>());
  const shownAt = useRef(0);
  const ringKey = ringKeyIn(alerts?.epoch);
  const rows = alerts?.alerts.filter((alert) => alert.loud !== "banner" && !answered.has(ringKey(alert))) ?? [];
  const visible = useSyncExternalStore(onVisibility, () => document.visibilityState === "visible");
  const [olderSeen, setOlderSeen] = useState(false);
  const older = rows.length || olderSeen ? 0 : alerts?.older ?? 0;
  const open = rows.length > 0 || older > 0;
  const hidden = alerts?.hideContent === true && !revealed;
  const layout = `${hidden} ${older} ${rows.map(ringKey).join(" ")}`;

  useLayoutEffect(() => { shownAt.current = Date.now(); }, [layout]);
  useEffect(() => { if (!open) setRevealed(false); }, [open]);
  const missed = (alerts?.older ?? 0) > 0;
  useEffect(() => { if (!missed) setOlderSeen(false); }, [missed, alerts?.epoch]);
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(withdraw, OFFLINE_WITHDRAW_MS);
    return () => clearTimeout(timer);
  }, [connected, withdraw]);
  useEffect(() => {
    if (!alerts) return;
    const ringKey = ringKeyIn(alerts.epoch);
    /** Whether a browser notification for `key` is out. */
    const raise = (key: string, title: string, open: Partial<Alert["open"]> & { messageId?: string }, quiet = false, plain = false) => {
      if (raised.current.has(key)) return true;
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
      try {
        deliverNotification({ title: alerts.hideContent && !plain ? t("todos.ringing.hidden", { count: 1 }) : title, body: "", tag: `openmausbot:todo:${key}`, id: `todo-${key}`,
          silent: quiet || !notificationSoundsEnabled(), sticky: true, target: { botId: "", threadId: "" } }, () => follow.current(open));
      } catch {
        return false;
      }
      raised.current.add(key);
      return true;
    };
    const still = new Set(alerts.alerts.map(ringKey));
    const olderKey = `${alerts.epoch}-older`;
    if (older) {
      still.add(olderKey);
      raise(olderKey, t("todos.ringing.older", { count: older }), {}, false, true);
    }
    for (const key of raised.current) if (!key.includes("-notice-") && !still.has(key)) {
      raised.current.delete(key);
      dismissNotifications([`todo-${key}`]);
    }
    for (const alert of alerts.alerts) {
      const banner = alert.loud === "banner";
      const out = (banner || !alert.shownBefore) && raise(ringKey(alert), alert.title, alert.open, alert.shownBefore);
      // A popup on a page nobody sees was not shown.
      if (!out && (banner || !visible)) continue;
      if (alert.shownBefore || reported.current.has(ringKey(alert))) continue;
      reported.current.add(ringKey(alert));
      submit({ kind: "shown", target: target(alert), fields: { on: "web" } }).catch(() => reported.current.delete(ringKey(alert)));
    }
    for (const notice of alerts.notices) raise(`${alerts.epoch}-notice-${notice.key}`, notice.text, { messageId: notice.messageId });
  }, [alerts, older, submit, visible]);

  if (!open) return null;
  const flip = (set: typeof setSending, key: string, on: boolean) => set((held) => {
    const next = new Set(held);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  });
  const answer = async (alert: Alert, action: string) => {
    const key = ringKey(alert);
    flip(setUnsaved, key, false);
    flip(setSending, key, true);
    const result = await submit({ ...command(action), target: target(alert) }).catch(() => null);
    flip(setSending, key, false);
    if (!result || result.status === "rejected" || result.status === "confirm") flip(setUnsaved, key, true);
    else flip(setAnswered, key, true);
  };
  const seeOlder = () => {
    if (!settled()) return false;
    setOlderSeen(true);
    submit({ kind: "older_seen" }).catch(() => setOlderSeen(false));
    return true;
  };
  const settled = () => Date.now() - shownAt.current >= SETTLE_MS;
  const able = (action: string) => rows.filter((alert) => !sending.has(ringKey(alert)) && alert.buttons.some((button) => button.action === action));
  const answerAll = (action: string) => { if (settled()) for (const alert of able(action)) void answer(alert, action); };
  const press = (alert: Alert, action: string) => { if (settled()) void answer(alert, action); };
  const choice = (alert: Alert, button: Alert["buttons"][number]) => (
    <button key={button.action} type="button" className="ui-button" disabled={sending.has(ringKey(alert))} onClick={() => press(alert, button.action)}>{button.label}</button>
  );
  const notSaved = <p role="alert" className="mt-2 text-[13px] text-danger">{t("todos.notSaved")}</p>;
  return (
    <Layer modal>
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-6">
        <Dialog wide={!hidden && rows.some((alert) => alert.report?.length)} changed={`${layout} ${[...sending].join(" ")}`} onEscape={() => { if (older) seeOlder(); else answerAll("close"); }}>
          <AlarmClock size={18} aria-hidden="true" className="text-warning" />
          {older > 0 ? (
            <>
              <h2 className="mt-2 text-[20px] font-semibold text-ink">{t("todos.ringing.older", { count: older })}</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className="ui-button" onClick={() => { if (seeOlder()) follow.current({}); }}>{t("todos.ringing.openTodos")}</button>
                <button type="button" className="ui-button" onClick={seeOlder}>{t("common.close")}</button>
              </div>
            </>
          ) : hidden ? (
            <>
              <h2 className="mt-2 text-[20px] font-semibold text-ink">{t("todos.ringing.hidden", { count: rows.length })}</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className="ui-button" onClick={() => { if (settled()) setRevealed(true); }}>{t("todos.ringing.show")}</button>
                {rows.length === 1
                  ? rows[0]!.buttons.filter((button) => button.action === "snooze10" || button.action === "close").map((button) => choice(rows[0]!, button))
                  : ([["snooze10", "todos.ringing.snoozeAll"], ["close", "todos.ringing.closeAll"]] as const).map(([action, label]) => able(action).length > 0 && (
                    <button key={action} type="button" className="ui-button" onClick={() => answerAll(action)}>{t(label, { count: rows.length })}</button>
                  ))}
              </div>
              {rows.some((alert) => unsaved.has(ringKey(alert))) && notSaved}
            </>
          ) : rows.map((alert) => (
            <section key={ringKey(alert)} className="mt-4">
              <p className="text-[13px] text-ink-secondary">{alert.when}</p>
              <h2 className="break-words text-[20px] font-semibold text-ink">{alert.title}</h2>
              {alert.step && <p className="break-words text-[15px] text-ink-secondary">{alert.step}</p>}
              {alert.report?.map(({ kind, parts }, at) => (
                <p key={at} className={cn("mt-2 whitespace-pre-line break-words text-[15px] leading-6 text-ink", kind === "heading" && "mt-4 text-[16px] font-semibold", kind === "item" && "ps-4", kind === "code" && "font-mono text-[13px]")}>
                  {parts.map((part, i) => (part.href
                    ? <a key={i} href={part.href} target="_blank" rel="noreferrer" className="text-accent underline">{part.text}</a>
                    : <span key={i} className={cn(part.strong && "font-semibold", part.code && "font-mono text-[0.9em]")}>{part.text}</span>))}
                </p>
              ))}
              <div className="mt-3 flex flex-wrap gap-2">
                {alert.buttons.map((button) => choice(alert, button))}
                {!alert.missed && <button type="button" className="ui-button" disabled={sending.has(ringKey(alert))} onClick={() => { if (settled()) { void answer(alert, "close"); follow.current(alert.open); } }}>{t(alert.open.threadId ? "todos.ringing.openChat" : "todos.ringing.openTodos")}</button>}
              </div>
              {unsaved.has(ringKey(alert)) && notSaved}
            </section>
          ))}
          {!hidden && rows.length > 1 && able("close").length > 0 && (
            <button type="button" className="ui-button mt-4" onClick={() => answerAll("close")}>{t("todos.ringing.closeAll", { count: rows.length })}</button>
          )}
        </Dialog>
      </div>
    </Layer>
  );
}
