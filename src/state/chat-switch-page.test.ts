// @vitest-environment happy-dom
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, StoreProvider, useStore, type AppState, type Bot, type Message } from "./store"; import type { Action } from "./actions";
import { visibleMessages } from "./snapshot-navigation";
import { openBotRow, openThread } from "./thread-navigation";
import { forgetTranscriptPositions, rememberTranscriptPosition } from "@/lib/transcript-follow";
import { setAdvancedMode } from "@/lib/interface-mode";
import { t } from "@/lib/i18n";
import { readComputerPanelView } from "@/lib/computer-panel-view";
import { archiveThreadsInBulk } from "@/components/BulkSelectBar";

const profile: Bot = {
  id: "B", name: "B", threadId: "B-old", title: "", description: "", color: "green", unread: false, notifications: true,
  messages: [], modelSelection: { instanceId: "fake", model: "test" },
  tasks: [{ threadId: "B-old", title: "Existing", createdAt: 1 }, { threadId: "B-other", title: "Other", createdAt: 2 }],
};
class OfflineEvents {
  onopen = null;
  onerror = null;
  onmessage = null;
  close() {}
}

const original = { bots: initialState.bots, selectedId: initialState.selectedId };
let root: Root;
let host: HTMLDivElement;
let dispatch: Dispatch<Action>;
let state: AppState;
let requests: ReturnType<typeof vi.fn<typeof fetch>>;
function Probe() {
  ({ state, dispatch } = useStore());
  return null;
}

beforeEach(() => {
  Object.assign(initialState, { bots: [profile], selectedId: "B" });
  requests = vi.fn<typeof fetch>(() => new Promise(() => {}));
  vi.stubGlobal("fetch", requests);
  vi.stubGlobal("EventSource", OfflineEvents);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Probe))));
});
afterEach(() => {
  forgetTranscriptPositions();
  setAdvancedMode(false);
  flushSync(() => root.unmount());
  host.remove();
  Object.assign(initialState, original);
  vi.unstubAllGlobals();
});

it("asks for the newest 80 messages when switching to a bot's chat", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other?messages=80", expect.objectContaining({ method: "POST" })));
});

it("still asks for the whole chat when a jump needs it", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", whole: true }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other", expect.objectContaining({ method: "POST" })));
});

const oldHandoff: Message = {
  id: "old-handoff", at: 1, role: "bot", kind: "signin",
  signIn: { url: "", site: "GitHub", place: "browser", instruction: "Sign in to GitHub." },
};
const destinationQuestion: Message = {
  id: "destination-question", at: 2, role: "bot", kind: "options",
  card: { title: "Which report?", subtitle: "", options: ["Weekly"], requestId: "request" },
};

function answerTasks(answer: (path: string) => Response | Promise<Response>) {
  requests.mockImplementation(async path => typeof path === "string" && path.startsWith("/api/bots/B/tasks/") ? answer(path) : new Promise(() => {}));
}

it("keeps both bulk archives when the older bot snapshot arrives last", async () => {
  const first = Promise.withResolvers<Response>();
  const tasks = profile.tasks!.map((task, index) => ({ ...task, archivedAt: index + 1 }));
  answerTasks(path => path === "/api/bots/B/tasks/B-old" ? first.promise : Response.json({ bot: { ...profile, tasks } }));
  const writes = archiveThreadsInBulk("B", ["B-old", "B-other"], dispatch);
  await vi.waitFor(() => expect(state.bots[0]!.tasks![1]!.archivedAt).toBe(2));
  first.resolve(Response.json({ bot: { ...profile, tasks: [tasks[0], profile.tasks![1]] } }));
  expect(await writes).toEqual(["B-old", "B-other"]);
  await vi.waitFor(() => expect(state.bots[0]!.tasks![0]!.archivedAt).toBe(1));
  expect(state.bots[0]!.tasks![1]!.archivedAt).toBe(2);
});

const offline = () => Response.json({ error: "offline" }, { status: 500 });
function retrySwitch() {
  const { message, ...target } = state.threadSwitchError!;
  expect(message).toBe("offline");
  expect(target).not.toHaveProperty("signal");
  flushSync(() => dispatch({ type: "switchTask", ...target }));
}

it("reveals the actual conversation again and reports a failure outside another bot's pane", async () => {
  host.dataset.botThreadsPane = "other";
  answerTasks(() => offline());
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  const nonce = state.revealThread!.nonce;
  await vi.waitFor(() => expect(state.error).toBe("offline"));
  expect(state.revealThread).toEqual({ threadId: "B-old", nonce: nonce + 1 });
  expect(state.threadSwitchError).toBeFalsy();
});

it("retries a fork watch on the requested browser only after the target opens", async () => {
  host.dataset.botThreadsPane = "B";
  localStorage.removeItem("omb-computer-panel-view:B");
  answerTasks(() => offline());
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", openPanel: "computer", computerView: "browser", through: "result", signal: new AbortController().signal }));
  await vi.waitFor(() => expect(state.threadSwitchError).toBeTruthy());
  expect(state.computerOpen).toBe(false);
  expect(readComputerPanelView("B")).toBe("computer");
  requests.mockClear();
  answerTasks(() => Response.json({ bot: { ...profile, threadId: "B-other", messages: [{ ...destinationQuestion, id: "result" }] } }));
  retrySwitch();
  await vi.waitFor(() => expect(state.computerOpen).toBe(true));
  expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other?messages=80&through=result", expect.anything());
  expect(readComputerPanelView("B")).toBe("browser");
  localStorage.removeItem("omb-computer-panel-view:B");
});

it("retries the whole notification page and focuses its waiting question", async () => {
  host.dataset.botThreadsPane = "B";
  const bot: Bot = { ...profile, threadId: "B-other", tasks: profile.tasks?.map(task => ({ ...task, activity: "waiting-on-you" })) };
  answerTasks(path => path === "/api/bots/B/tasks/B-other" ? offline() : Response.json({ bot: { ...bot, hasMore: true } }));
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", focusWait: true }));
  await vi.waitFor(() => expect(state.threadSwitchError).toBeTruthy());
  requests.mockClear();
  answerTasks(() => Response.json({ bot: { ...bot, messages: [destinationQuestion] } }));
  retrySwitch();
  await vi.waitFor(() => expect(state.focusMessage?.messageId).toBe(destinationQuestion.id));
  expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other", expect.anything());
});

it("routes a room sign-in to the responder's active computer without switching the bot to a room thread", () => {
  flushSync(() => dispatch({ type: "groupPatched", group: { id: "room", threadId: "room-thread", memberIds: ["B"] } }));
  flushSync(() => dispatch({ type: "openSignIn", botId: "B", threadId: "room-thread", messageId: "card", site: "", url: "", place: "cloud" }));
  expect(state.signInFocus).toMatchObject({ botId: "B", threadId: "B-old", consumed: false });
  expect(state.computerOpen).toBe(true);
  expect(state.bots[0]?.switchingTo).toBeUndefined();
});

it("delivers the fork sign-in only after a failed switch succeeds on retry", async () => {
  host.dataset.botThreadsPane = "B";
  const signIn = { botId: "B", threadId: "B-other", messageId: "card", site: "Example", url: "https://example.com", place: "browser", expand: true } as const;
  answerTasks(() => offline());
  flushSync(() => dispatch({ type: "openSignIn", ...signIn }));
  expect(state.signInFocus).toBeNull();
  await vi.waitFor(() => expect(state.threadSwitchError).toBeTruthy());
  expect(state.computerOpen).toBe(false);
  answerTasks(() => Response.json({ bot: { ...profile, threadId: "B-other" } }));
  retrySwitch();
  await vi.waitFor(() => expect(state.signInFocus).toMatchObject({ ...signIn, consumed: false }));
  expect(state.bots[0]?.threadId).toBe("B-other");
  expect(state.computerOpen).toBe(true);
});

it.each([
  { name: "a different thread", threadId: "B-other", resolved: false, moved: false, focus: true },
  { name: "an older card in the current thread", threadId: "B-old", resolved: false, moved: false, focus: true },
  { name: "a wait resolved before the response", threadId: "B-other", resolved: true, moved: false, focus: false },
  { name: "a response after navigation away", threadId: "B-other", resolved: false, moved: true, focus: false },
])("handles a waiting row opening $name", async ({ threadId, resolved, moved, focus }) => {
  const current = threadId === profile.threadId;
  const bot: Bot = {
    ...profile,
    messages: current ? [] : [oldHandoff],
    hasMore: current,
    tasks: profile.tasks?.map((task) => task.threadId === threadId ? { ...task, activity: "waiting-on-you" } : task),
  };
  const destination: Bot = {
    ...bot,
    threadId,
    hasMore: false,
    messages: [resolved ? { ...destinationQuestion, card: { ...destinationQuestion.card!, answered: "Weekly" } } : destinationQuestion],
  };
  const url = `/api/bots/B/tasks/${threadId}?messages=80`;
  const response = Promise.withResolvers<Response>();
  requests.mockImplementation((path) => path === url ? response.promise : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, current));
  expect(state.focusMessage).toBeNull();
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith(url, expect.objectContaining({ method: "POST" })));
  if (moved) flushSync(() => dispatch({ type: "showFiles" }));

  response.resolve(Response.json({ bot: destination }));
  await vi.waitFor(() => expect(state.bots[0]).toMatchObject({ threadId, messages: destination.messages, switchingTo: undefined }));
  if (focus) expect(state.focusMessage).toMatchObject({ threadId, messageId: "destination-question" });
  else expect(state.focusMessage).toBeNull();
});

it("loads the newest page first and the whole chat only when that page does not reach the wait", async () => {
  const bot: Bot = { ...profile, tasks: profile.tasks?.map((task) => task.threadId === "B-other" ? { ...task, activity: "waiting-on-you" } : task) };
  const page: Bot = { ...bot, threadId: "B-other", hasMore: true, messages: [{ id: "tail", at: 3, role: "bot", kind: "text", text: "Still checking." }] };
  const whole: Bot = { ...page, hasMore: false, messages: [destinationQuestion, ...page.messages] };
  const answers: Record<string, Bot> = { "/api/bots/B/tasks/B-other?messages=80": page, "/api/bots/B/tasks/B-other": whole };
  requests.mockImplementation((path) => typeof path === "string" && answers[path] ? Promise.resolve(Response.json({ bot: answers[path] })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, false));
  await vi.waitFor(() => expect(state.focusMessage).toMatchObject({ threadId: "B-other", messageId: "destination-question" }));
  expect(requests.mock.calls.map(([path]) => path).filter((path) => typeof path === "string" && path.startsWith("/api/bots/B/tasks/")))
    .toEqual(["/api/bots/B/tasks/B-other?messages=80", "/api/bots/B/tasks/B-other"]);
});

it("reaches back to the selected branch's leaf before choosing a wait when the newest page lacks it", async () => {
  const bot: Bot = { ...profile, tasks: profile.tasks?.map((task) => task.threadId === "B-other" ? { ...task, activity: "waiting-on-you" } : task) };
  const ask: Message = { id: "ask", at: 1, role: "user", kind: "text", text: "Make a report." };
  const branchQuestion: Message = { ...destinationQuestion, id: "branch-question", at: 2, parentId: "ask" };
  const otherBranch: Message = { ...destinationQuestion, at: 3, parentId: "ask" };
  const page: Bot = { ...bot, threadId: "B-other", hasMore: true, activeLeafId: "branch-question", messages: [otherBranch] };
  const answers: Record<string, unknown> = {
    "/api/bots/B/tasks/B-other?messages=80": { bot: page },
    "/api/threads/B-other/messages?limit=200&before=destination-question&through=branch-question": { messages: [ask, branchQuestion], hasMore: false, activeLeafId: "branch-question" },
  };
  requests.mockImplementation((path) => typeof path === "string" && answers[path] ? Promise.resolve(Response.json(answers[path])) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, false));
  await vi.waitFor(() => expect(state.focusMessage).toMatchObject({ threadId: "B-other", messageId: "branch-question" }));
});

it("reaches back to the selected version's leaf when the newest page holds only the other version", async () => {
  const text = (id: string, at: number, parentId: string | null): Message => ({ id, at, role: "bot", kind: "text", text: id, parentId });
  const ask = text("ask", 1, null), a1 = text("a1", 2, "ask"), a2 = text("a2", 3, "a1"), b1 = text("b1", 4, "ask"), b2 = text("b2", 5, "b1");
  const page: Bot = { ...profile, threadId: "B-other", hasMore: true, activeLeafId: "a2", messages: [b1, b2] };
  const answers: Record<string, unknown> = {
    "/api/bots/B/tasks/B-other?messages=80": { bot: page },
    "/api/threads/B-other/messages?limit=200&before=b1&through=a2": { messages: [ask, a1, a2], hasMore: false, activeLeafId: "a2" },
  };
  requests.mockImplementation((path) => typeof path === "string" && answers[path] ? Promise.resolve(Response.json(answers[path])) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  await vi.waitFor(() => expect(state.bots[0]).toMatchObject({ threadId: "B-other", switchingTo: undefined }));
  expect(visibleMessages(state.bots[0]!).map((message) => message.id)).toEqual(["ask", "a1", "a2"]);
});

it("puts the chat back on the version the server holds when switching versions is refused", async () => {
  const text = (id: string, at: number, parentId: string | null): Message => ({ id, at, role: "bot", kind: "text", text: id, parentId });
  const bot: Bot = { ...profile, messages: [text("ask", 1, null), text("a1", 2, "ask"), text("b1", 3, "ask")], activeLeafId: "a1" };
  requests.mockImplementation((path) => String(path).endsWith("/active-branch") ? Promise.resolve(Response.json({ error: "busy" }, { status: 409 })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => dispatch({ type: "switchBranch", botId: "B", messageId: "b1" }));
  expect(state.bots[0]!.activeLeafId).toBe("b1");
  await vi.waitFor(() => expect(state.bots[0]!.activeLeafId).toBe("a1"));
});

it("edits a waiting room line in place, and puts the words back in the box when the room refuses", async () => {
  flushSync(() => dispatch({ type: "pendingQueued", threadId: "room-thread", queueId: "q1", text: "Ship the repot" }));
  flushSync(() => dispatch({ type: "pendingQueued", threadId: "room-thread", queueId: "q2", text: "Then say hello" }));
  requests.mockImplementation((path) => String(path) === "/api/groups/room/queue/q1" ? Promise.resolve(Response.json({ ok: true })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "editGroupQueued", groupId: "room", threadId: "room-thread", queueId: "q1", text: "Ship the report" }));
  await vi.waitFor(() => expect(state.pendingQueued["room-thread"]).toEqual([{ queueId: "q1", text: "Ship the report" }, { queueId: "q2", text: "Then say hello" }]));
  expect(requests).toHaveBeenCalledWith("/api/groups/room/queue/q1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ text: "Ship the report" }) }));

  const refused = vi.fn();
  requests.mockImplementation(() => Promise.resolve(Response.json({ error: "gone" }, { status: 404 })));
  flushSync(() => dispatch({ type: "editGroupQueued", groupId: "room", threadId: "room-thread", queueId: "q2", text: "Then say goodbye", onError: refused }));
  await vi.waitFor(() => expect(refused).toHaveBeenCalled());
  expect(state.pendingQueued["room-thread"]?.[1]?.text).toBe("Then say hello");
});

it("tells a send's caller when it is settled, answered or refused, and not while it is still being retried", async () => {
  const settled = vi.fn(), failed = vi.fn();
  requests.mockImplementation((path) => String(path) === "/api/bots/B/messages" ? Promise.resolve(Response.json({ ok: true, queued: true, queueId: "q", threadId: "B-old" }, { status: 202 })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "send", botId: "B", text: "Draft the plan", sendId: "answered", onError: failed, onSettled: settled }));
  await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
  expect(failed).not.toHaveBeenCalled();

  requests.mockImplementation((path) => String(path) === "/api/bots/B/messages" ? Promise.resolve(Response.json({ error: "no" }, { status: 400 })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "send", botId: "B", text: "Draft the plan", sendId: "refused", onError: failed, onSettled: settled }));
  await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(2));
  expect(failed).toHaveBeenCalledTimes(1);

  const retried = vi.fn();
  requests.mockImplementation(() => Promise.reject(new TypeError("offline")));
  flushSync(() => dispatch({ type: "send", botId: "B", text: "Draft the plan", sendId: "retrying", onSettled: retried }));
  await vi.waitFor(() => expect(requests.mock.calls.filter(([path]) => path === "/api/bots/B/messages").length).toBeGreaterThanOrEqual(3));
  expect(retried).not.toHaveBeenCalled();
});

it.each(["found", "deleted", "other branch", "unavailable"])("restores a previous reading row across a normal switch when %s", async (outcome) => {
  flushSync(() => setAdvancedMode(true));
  rememberTranscriptPosition("B:B-other", { atEnd: false, rowId: "saved", offsetWithinRow: 13 });
  const tail: Message = { id: "tail", parentId: outcome === "other branch" ? "root" : "saved", at: 3, role: "bot", kind: "text" };
  const saved: Message = { ...tail, id: "saved", at: 2, parentId: "root" };
  const page = { ...profile, threadId: "B-other", messages: [tail], activeLeafId: "tail", hasMore: true };
  requests.mockImplementation(async path => {
    if (path === "/api/bots/B/tasks/B-other?messages=80&through=saved") return Response.json({ bot: page });
    if (path === "/api/threads/B-other/messages?limit=200&before=tail&through=saved") {
      if (outcome === "unavailable") throw new Error("offline");
      return Response.json({ messages: outcome === "deleted" ? [] : [saved], hasMore: false });
    }
    return new Promise(() => {});
  });
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  await vi.waitFor(() => expect(state.bots[0]).toMatchObject({ threadId: "B-other", switchingTo: undefined }));
  expect(visibleMessages(state.bots[0]!).map(m => m.id)).toEqual(outcome === "found" ? ["saved", "tail"] : ["tail"]);
  expect(state.error).toBeNull();
});

it.each(["end", "search", "wait", "simple"])("does not request an old reading row for %s", async (kind) => {
  flushSync(() => setAdvancedMode(kind !== "simple"));
  rememberTranscriptPosition("B:B-other", { atEnd: kind === "end", rowId: "saved" });
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", through: kind === "search" ? "hit" : undefined, focusWait: kind === "wait" ? true : undefined }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other?messages=80" + (kind === "search" ? "&through=hit" : ""), expect.objectContaining({ method: "POST" })));
});

it.each(["computer", "inspector"] as const)("opens the %s panel on the loaded target and removes an existing fork", async (panel) => {
  const response = Promise.withResolvers<Response>();
  requests.mockImplementation(path => String(path).includes("/tasks/B-other") ? response.promise : new Promise(() => {}));
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", openPanel: panel }));
  expect(state.computerOpen || state.inspectorOpen).toBe(false);
  response.resolve(Response.json({ bot: { ...profile, threadId: "B-other" } }));
  await vi.waitFor(() => expect(panel === "computer" ? state.computerOpen : state.inspectorOpen).toBe(true));
  flushSync(() => dispatch({ type: "openForkPanel", ownerId: "B", kind: "bot", threadId: "B-old" }));
  expect(state.forkPanel?.threadId).toBe("B-old");
  flushSync(() => dispatch({ type: panel === "computer" ? "toggleComputer" : "toggleInspector", open: true }));
  expect(state.forkPanel).toBeNull();
});

it.each(["failed", "navigated", "fork"])("does not open the requested panel after the switch is %s", async kind => {
  const response = Promise.withResolvers<Response>();
  requests.mockImplementation(path => String(path).includes("/tasks/B-other") ? response.promise : new Promise(() => {}));
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", openPanel: "inspector" }));
  if (kind === "navigated") flushSync(() => dispatch({ type: "showFiles" }));
  if (kind === "fork") flushSync(() => dispatch({ type: "openForkPanel", ownerId: "B", kind: "bot", threadId: "fork" }));
  response.resolve(kind === "failed" ? Response.json({ error: "busy" }, { status: 409 }) : Response.json({ bot: { ...profile, threadId: "B-other" } }));
  await vi.waitFor(() => expect(state.bots[0]?.switchingTo).toBeUndefined());
  expect(state.inspectorOpen).toBe(false);
  if (kind === "fork") expect(state.forkPanel?.threadId).toBe("fork");
});

it("finds a notification's waiting question beyond the initial page", async () => {
  const bot: Bot = { ...profile, tasks: profile.tasks?.map(task => ({ ...task, activity: "waiting-on-you" })) };
  const destination = { ...bot, threadId: "B-other" };
  const tail: Message = { id: "tail", at: 3, role: "bot", kind: "text", text: "Still checking." };
  requests.mockImplementation(async path => {
    if (path === "/api/bots/B/tasks/B-other?messages=80") return Response.json({ bot: { ...destination, messages: [tail], hasMore: true } });
    if (path === "/api/bots/B/tasks/B-other") return Response.json({ bot: { ...destination, messages: [destinationQuestion, tail] } });
    return new Promise(() => {});
  });
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => { openThread(dispatch, { botId: "B", threadId: "B-other", kind: "question" }, state, true); });
  await vi.waitFor(() => expect(state.focusMessage).toMatchObject({ threadId: "B-other", messageId: destinationQuestion.id }));
});

it("localizes a rejected image model and restores the server selection", async () => {
  requests.mockImplementation(async path => {
    if (path === "/api/bots/B") return Response.json({ error: "This image AI does not support this bot's approval level." }, { status: 400 });
    if (path === "/api/bots/B?messages=200") return Response.json({ bot: { ...profile, imageModelSelection: profile.modelSelection } });
    return new Promise(() => {});
  });
  flushSync(() => dispatch({ type: "updateBot", botId: "B", patch: { imageModelSelection: { instanceId: "fake", model: "unsupported" } } }));
  await vi.waitFor(() => expect(state.error).toBe(t("model.imageRoute.approval")), { timeout: 2000 });
  expect(state.bots[0]?.imageModelSelection).toEqual(profile.modelSelection);
});

it("skips extra history when the reader moved on the prefetched page", async () => {
  flushSync(() => setAdvancedMode(true));
  rememberTranscriptPosition("B:B-other", { atEnd: false, rowId: "saved" });
  const response = Promise.withResolvers<Response>();
  requests.mockImplementation(path => String(path).includes("messages=80&through=saved") ? response.promise : new Promise(() => {}));
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  rememberTranscriptPosition("B:B-other", { atEnd: true });
  response.resolve(Response.json({ bot: { ...profile, threadId: "B-other", messages: [destinationQuestion], hasMore: true } }));
  await vi.waitFor(() => expect(state.bots[0]?.threadId).toBe("B-other"));
  expect(requests.mock.calls.some(([path]) => String(path).includes("&before="))).toBe(false);
});
