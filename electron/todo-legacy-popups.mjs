// What the old reminder popups left unanswered. This computer's become todos on its server; another server's stay here.

import nodeFs from "node:fs";

const ID = /^[\w-]{1,128}$/;
const TEXT_LIMIT = 1024;
const text = (value) => (typeof value === "string" ? value.slice(0, TEXT_LIMIT) : "");
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };

/** The unanswered popups a file holds; a bad entry is left out. An `origin` of null is this computer. */
function parsePopups(json) {
  const value = JSON.parse(json);
  if (value?.v !== 1 || !Array.isArray(value.reminders)) return [];
  return value.reminders.flatMap((entry) => {
    const { id, title, body, place, target } = entry ?? {};
    const { origin, profile } = place ?? {}, { botId, threadId } = target ?? {};
    if (![id, botId, threadId].every((part) => typeof part === "string" && ID.test(part))) return [];
    if (!text(title) || typeof body !== "string" || !(origin === null || originOf(origin)) || !(profile === null || typeof profile === "string")) return [];
    return [{ id, title: text(title), body: text(body), place: { origin, profile }, target: { botId, threadId } }];
  });
}

/**
 * Sends this computer's (and this workspace's) leftovers to its server as `todo.legacy_popups` and shows other servers' on
 * `panel`. An entry leaves the file only on `todo.legacy_popups.done` or an answer; give `receive` the server's messages.
 * Another workspace's local entries wait for a launch of their own; `profile` answers undefined on a data folder that
 * wrote none of them.
 */
export function handOverLegacyPopups({ file, fs = nodeFs, localOrigin, profile, send, panel }) {
  const read = () => { try { return parsePopups(fs.readFileSync(file, "utf8")); } catch { return []; } };
  const isLocal = ({ place }) => place.origin === null || place.origin === localOrigin();
  const forget = (matches) => {
    const entries = read(), left = entries.filter((entry) => !matches(entry));
    if (left.length === entries.length) return;
    try {
      if (!left.length) return fs.rmSync(file, { force: true });
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ v: 1, reminders: left }), { mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch { /* still in the file: the next launch asks again */ }
  };

  const entries = read();
  const ours = entries.filter((entry) => isLocal(entry) && entry.place.profile === profile());
  if (ours.length) send({ type: "todo.legacy_popups", reminders: ours.map(({ id, title, body, target }) => ({ id, title, body, ...target })) });
  panel.leftovers(entries.filter((entry) => !isLocal(entry)).map(({ id, title, body, place, target }) => ({
    id, title, body, target, key: `${place.origin}\n${place.profile ?? ""}`,
    answered: () => forget((entry) => !isLocal(entry) && entry.id === id),
  })));

  return {
    /** True when the message was the server's receipt. */
    receive(message) {
      if (message?.type !== "todo.legacy_popups.done" || !Array.isArray(message.ids)) return false;
      forget((entry) => isLocal(entry) && message.ids.includes(entry.id));
      return true;
    },
  };
}
