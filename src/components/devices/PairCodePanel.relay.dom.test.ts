// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RELAY_INVITE = "openmausbot://pair?address=relay-only.invalid%3A443&token=t0k&name=VPS&e2e=eyJoIjoiaCJ9";
let offer: Record<string, unknown> = {};
vi.mock("@/state/api", () => ({
  api: vi.fn(async (path: string, init?: { method?: string }): Promise<unknown> => path === "/api/auth/pairing" && init?.method === "POST" ? offer
    : path === "/api/auth/pairing" ? { pairings: [{ id: "p1" }] } : path === "/api/config" ? {} : { sessions: [] }),
}));
vi.mock("@/state/store-select", () => ({ useStoreSelector: (pick: (state: { config: null }) => unknown) => pick({ config: null }) }));
vi.mock("@/lib/shared-session", () => ({ readSharedSessionState: async () => ({ kind: "loopback" }) }));
const { PairCodePanel } = await import("./PairCodePanel");

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

async function showPhoneCode(served: Record<string, unknown>, advanced = false) {
  offer = { id: "p1", code: "ABCD-EFGH-IJKL", expiresAt: Date.now() + 600_000, hint: null, ...served };
  act(() => root.render(createElement(PairCodePanel, { kind: "phone", address: null, advanced, onConnected: () => {} })));
  await settle();
  return host;
}

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.mocked(api).mockReset();
});

it("shows the relay invite as a QR when a relay-only server has no public address", async () => {
  const panel = await showPhoneCode({ url: null, inviteUrl: RELAY_INVITE });
  expect(panel.querySelector("[data-pair-qr]")).not.toBeNull();
  // Through the relay only the QR's credential pairs, so there is no code to type.
  expect(panel.querySelector("[data-pairing-code]")).toBeNull();
  expect(panel.querySelector("[data-pair-encrypted]")).not.toBeNull();
});

it("keeps the typed code when a server has neither a public address nor a relay", async () => {
  const panel = await showPhoneCode({ url: null, inviteUrl: null });
  expect(panel.querySelector("[data-pair-qr]")).toBeNull();
  expect(panel.querySelector("[data-pairing-code]")?.textContent).toBe("ABCD-EFGH-IJKL");
});

it("keeps the server's own link in the QR when it has a public address", async () => {
  const panel = await showPhoneCode({ url: "https://maus.example.com/pair#code=ABCD-EFGH-IJKL", inviteUrl: RELAY_INVITE });
  expect(panel.querySelector("[data-pair-qr]")).not.toBeNull();
  expect(panel.querySelector("[data-pairing-code]")?.textContent).toBe("ABCD-EFGH-IJKL");
});

const { api } = await import("@/state/api");
const admin = { url: "https://maus.example.com/pair#code=ABCD-EFGH-IJKL" };
const client = { id: "p2", code: "MNOP-QRST-UVWX", url: "https://maus.example.com/pair#code=MNOP-QRST-UVWX" };

function chooseClient() {
  const scope = host.querySelector<HTMLSelectElement>("[data-pair-scope]")!;
  scope.value = "client";
  act(() => { scope.dispatchEvent(new Event("change", { bubbles: true })); });
}

it("hides the admin invitation while changing to client access", async () => {
  await showPhoneCode(admin, true);
  expect(host.querySelector("[data-pairing-code]")?.textContent).toBe("ABCD-EFGH-IJKL");
  expect(host.querySelector("[data-pair-qr]")).not.toBeNull();
  expect(host.querySelector("[data-copy-link]")).not.toBeNull();
  const sessions = Promise.withResolvers<unknown>();
  const pairing = Promise.withResolvers<unknown>();
  vi.mocked(api).mockResolvedValueOnce({}).mockReturnValueOnce(sessions.promise).mockReturnValueOnce(pairing.promise);
  chooseClient();
  expect(api).toHaveBeenCalledWith("/api/auth/pairing/p1", { method: "DELETE" });
  expect(api).toHaveBeenLastCalledWith("/api/auth/sessions");
  const unavailable = () => expect(host.querySelectorAll("[data-pairing-code], [data-pair-qr], [data-copy-link], [data-pair-scope]")).toHaveLength(0);
  unavailable();
  await act(async () => sessions.resolve({ sessions: [] }));
  expect(api).toHaveBeenLastCalledWith("/api/auth/pairing", { method: "POST", body: JSON.stringify({ scopes: ["client"] }) });
  unavailable();
  await act(async () => pairing.resolve({ ...offer, ...client }));
  expect(host.querySelector<HTMLSelectElement>("[data-pair-scope]")?.value).toBe("client");
  expect(host.querySelector("[data-pairing-code]")?.textContent).toBe(client.code);
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-copy-link]")!.click());
  expect(write).toHaveBeenCalledWith(client.url);
});

it("ignores stale pairing poll after scope change", async () => {
  await showPhoneCode(admin, true);
  const poll = Promise.withResolvers<unknown>();
  vi.mocked(api).mockReturnValueOnce(poll.promise).mockResolvedValueOnce({ pairings: [] });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(api).toHaveBeenLastCalledWith("/api/auth/pairing", { background: true });
  offer = { ...offer, ...client };
  chooseClient();
  await settle();
  expect(host.querySelector("[data-pairing-code]")?.textContent).toBe(client.code);
  await act(async () => poll.resolve({ sessions: [{ id: "other", label: "Other phone" }] }));
  expect(host.querySelector("[data-pair-state]")?.getAttribute("data-pair-state")).toBe("waiting");
});
