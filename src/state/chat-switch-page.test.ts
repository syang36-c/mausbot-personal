// @vitest-environment happy-dom
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, StoreProvider, useStore, type Action, type AppState, type Bot, type Message } from "./store";
import { visibleMessages } from "./snapshot-navigation";
import { openBotRow } from "./thread-navigation";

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
