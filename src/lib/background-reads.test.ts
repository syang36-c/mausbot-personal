import { expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/state/api", () => ({ api: apiMock }));
const { backgroundRead } = await import("./background-reads");

it("asks two things at most at a time, and goes on after one fails", async () => {
  const settle: Array<{ path: string; end(error?: Error): void }> = [];
  apiMock.mockImplementation((path: string) => new Promise<string>((resolve, reject) => { settle.push({ path, end: (error) => (error ? reject(error) : resolve(path)) }); }));
  const reads = Promise.allSettled(["a", "b", "c", "d"].map((path) => backgroundRead(path)));
  await vi.waitFor(() => expect(settle.map(({ path }) => path)).toEqual(["a", "b"]));
  settle[0]!.end(new Error("offline"));
  await vi.waitFor(() => expect(settle.map(({ path }) => path)).toEqual(["a", "b", "c"]));
  settle[1]!.end(); settle[2]!.end();
  await vi.waitFor(() => expect(settle).toHaveLength(4));
  settle[3]!.end();
  expect((await reads).map(({ status }) => status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled"]);
});
