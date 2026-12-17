import { useState } from "react";
import { productName } from "@/lib/brand";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import {
  setFinishedNotifications,
  setNotificationFeed,
  setNotificationSounds,
  setReportNotifications,
  useFinishedNotifications,
  useNotificationFeed,
  useNotificationSounds,
  useReportNotifications,
} from "@/lib/notification-preferences";
import {
  allowNotifications, openNotificationSettings, sendTestNotification, useNotificationStatus,
  type NotificationStatus,
} from "@/lib/notification-status";
import { SettingRow, Switch } from "./SettingsPrimitives";

export function NotificationRows({ simple = false, advanced = false }: { simple?: boolean; advanced?: boolean }) {
  return (
    <div data-settings-block="notification-status" className="contents">
      <NotificationStatusRow />
      <DeviceNotificationsRow simple={simple} />
      <div data-settings-block="report-notifications" className="contents"><ReportNotificationsRow simple={simple} /></div>
      <NotificationSoundsRow simple={simple} />
      {advanced && <NotificationFeedRow simple={simple} />}
    </div>
  );
}

type StatusWords = { title: LocaleKey; line?: LocaleKey };

const BLOCKED: Record<NotificationStatus["system"], StatusWords> = {
  mac: { title: "settings.notificationStatus.blockedMac", line: "settings.notificationStatus.blockedLineMac" },
  windows: { title: "settings.notificationStatus.blockedWindows", line: "settings.notificationStatus.blockedLineWindows" },
  computer: { title: "settings.notificationStatus.blockedComputer", line: "settings.notificationStatus.blockedLineComputer" },
  browser: { title: "settings.notificationStatus.blockedBrowser", line: "settings.notificationStatus.blockedLineBrowser" },
};

/** The words for a status and the last test: what is true now, and the one thing to do next. */
function statusWords(status: NotificationStatus): StatusWords | null {
  switch (status.kind) {
    case "on": return null;
    case "blocked": return BLOCKED[status.system];
    case "ask": return { title: "settings.notificationStatus.off", line: "settings.notificationStatus.offLine" };
    case "check": return { title: "settings.notificationStatus.check", line: "settings.notificationStatus.checkLine" };
    case "asking": return { title: "settings.notificationStatus.asking", line: "settings.notificationStatus.askingLine" };
    case "unavailable": return { title: "settings.notificationStatus.unavailable" };
  }
}

/** The one thing to do next. Blocked with a settings page: open it, and once it was opened, a test tells whether it worked. */
function statusControl(status: NotificationStatus, settingsOpened: boolean): "settings" | "test" | "allow" | null {
  switch (status.kind) {
    case "ask": return "allow";
    case "unavailable": return null;
    case "blocked":
      if (status.settings) return settingsOpened ? "test" : "settings";
      return status.system === "computer" ? "test" : null;
    default: return "test";
  }
}

/** The text keeps at least this width beside its button, so a long one ("Open System Settings") drops under it at phone
 * width instead of squeezing the title. */
const TEXT_BEFORE_BUTTON = "[&>div>div:first-child]:min-w-[min(100%,15rem)]";

/** Whether this app can notify here, and a test that shows one now; on the desktop app what the system itself said. */
function NotificationStatusRow() {
  const { status, testing, detail } = useNotificationStatus();
  const sounds = useNotificationSounds();
  const [settingsOpened, setSettingsOpened] = useState(false);
  if (!status) return null;
  const app = productName();
  const note = { title: t("settings.notificationStatus.testTitle", { app }), body: t("settings.notificationStatus.testBody"), silent: !sounds };
  const words = statusWords(status);
  if (!words) return null;
  const control = statusControl(status, settingsOpened);
  const settingsLabel = t(status.system === "mac" ? "settings.notificationStatus.openSystemSettings" : "settings.notificationStatus.openSettings");
  const allow = async () => {
    const permission = await allowNotifications();
    if (permission === "granted") setFinishedNotifications(true);
  };
  return (
    <SettingRow title={t(words.title, { app })} subtitle={words.line && t(words.line, { app })} className={TEXT_BEFORE_BUTTON}
      message={detail && <span data-notification-detail="" className="select-text break-words">{detail}</span>}>
      {control === "settings" && (
        <button type="button" className="ui-button" onClick={() => void openNotificationSettings().then(setSettingsOpened)}>{settingsLabel}</button>
      )}
      {control === "test" && (
        <button type="button" className="ui-button" disabled={testing} aria-busy={testing || undefined} data-notification-test=""
          onClick={() => void sendTestNotification(note).then(() => setSettingsOpened(false))}>{t("settings.notificationStatus.test")}</button>
      )}
      {control === "allow" && (
        <button type="button" className="ui-button" disabled={testing} onClick={() => void allow()}>{t("settings.notificationStatus.allow")}</button>
      )}
    </SettingRow>
  );
}

export function DeviceNotificationsRow({ simple = false }: { simple?: boolean }) {
  const { status } = useNotificationStatus();
  const enabled = useFinishedNotifications();
  if (typeof Notification === "undefined") return null;
  const allowed = status?.kind === "on";
  return (
    <SettingRow title={t("settings.deviceNotifications.show")} subtitle={t(simple ? "settings.simple.deviceNotifications" : "settings.deviceNotifications.subtitle")}>
      <Switch checked={allowed && enabled} disabled={!allowed} aria-label={t("settings.deviceNotifications.show")} onClick={() => setFinishedNotifications(!enabled)} />
    </SettingRow>
  );
}

/** Scheduled routine reports, apart from chat replies; it can be changed once the browser lets this app notify. */
export function ReportNotificationsRow({ simple = false }: { simple?: boolean }) {
  const { status } = useNotificationStatus();
  const enabled = useReportNotifications();
  if (typeof Notification === "undefined") return null;
  const allowed = status?.kind === "on";
  return (
    <SettingRow title={t("settings.reportNotifications.title")} subtitle={t(simple ? "settings.simple.reportNotifications" : "settings.reportNotifications.subtitle")}>
      <Switch
        checked={allowed && enabled}
        disabled={!allowed}
        aria-label={t("settings.reportNotifications.show")}
        onClick={() => setReportNotifications(!enabled)}
      />
    </SettingRow>
  );
}

export function NotificationSoundsRow({ simple = false }: { simple?: boolean }) {
  const enabled = useNotificationSounds();
  return (
    <SettingRow title={t("settings.notificationSounds.title")} subtitle={t(simple ? "settings.simple.notificationSounds" : "settings.notificationSounds.subtitle")}>
      <Switch
        checked={enabled}
        aria-label={t("settings.notificationSounds.play")}
        onClick={() => setNotificationSounds(!enabled)}
      />
    </SettingRow>
  );
}

export function NotificationFeedRow({ simple = false }: { simple?: boolean }) {
  const enabled = useNotificationFeed();
  return (
    <SettingRow title={t("settings.notificationFeed.title")} subtitle={t(simple ? "settings.simple.notificationFeed" : "settings.notificationFeed.subtitle")}>
      <Switch
        checked={enabled}
        aria-label={t("settings.notificationFeed.show")}
        onClick={() => setNotificationFeed(!enabled)}
      />
    </SettingRow>
  );
}
