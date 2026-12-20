// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TraceList } from "../../../shared/usage-trace";

const fetchTraces = vi.hoisted(() => vi.fn());
vi.mock("@/lib/usage-trace", () => ({ fetchTraces }));
const { useTraceList } = await import("./use-trace-list");

const page = (ids: string[], next?: number) => ({ roots: ids.map((id) => ({ id })), ...(next === undefined ? {} : { next }) }) as unknown as TraceList;
const deferred = () => { let resolve!: (list: TraceList) => void; const promise = new Promise<TraceList>((done) => { resolve = done; }); return { promise, resolve }; };
const settle = () => new Promise((done) => setTimeout(done));

let seen: ReturnType<typeof useTraceList>;
function Probe({ range }: { range: { from: string; to: string } }) { seen = useTraceList(range, 0); return null; }
const mount = (range: { from: string; to: string }) => {
  const root = createRoot(document.createElement("div"));
  const show = (current: { from: string; to: string }) => flushSync(() => root.render(createElement(Probe, { range: current })));
  show(range);
  return show;
};
const ids = () => seen.list?.roots.map((root) => root.id);

describe("a usage period's run pages", () => {
  beforeEach(() => { fetchTraces.mockReset(); });

  it("drops a More page that arrives after another period was chosen", async () => {
    const late = deferred();
    fetchTraces.mockImplementation((range: { from: string }, offset = 0) => range.from === "A" ? (offset ? late.promise : Promise.resolve(page(["a1"], 50))) : Promise.resolve(page(["b1"])));
    const show = mount({ from: "A", to: "A" });
    await settle();
    flushSync(() => seen.more());
    show({ from: "B", to: "B" });
    await settle();
    expect(ids()).toEqual(["b1"]);
    late.resolve(page(["a2"], 100));
    await settle();
    expect(ids()).toEqual(["b1"]);
  });

  it("asks for a page once however often More is pressed before it arrives", async () => {
    const next = deferred();
    fetchTraces.mockImplementation((_range: unknown, offset = 0) => offset ? next.promise : Promise.resolve(page(["a1"], 50)));
    mount({ from: "A", to: "A" });
    await settle();
    flushSync(() => { seen.more(); seen.more(); });
    expect(fetchTraces.mock.calls.filter(([, offset]) => offset === 50)).toHaveLength(1);
    next.resolve(page(["a2"]));
    await settle();
    expect(ids()).toEqual(["a1", "a2"]);
  });
});
