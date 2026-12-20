import { describe, expect, it } from "vitest";

import { ReplayBuffer, type ReplayFrame } from "./sse-replay.ts";

const frame = (seq: number, chars = 10, kind = "message"): ReplayFrame => {
  const text = `${seq}:`.padEnd(chars, "x");
  return { seq, kind, json: text, clientJson: text, payload: { kind } };
};
const seqs = (buffer: ReplayBuffer) => [...buffer].map((entry) => entry.seq);

describe("ReplayBuffer", () => {
  it("keeps the newest frames up to its count", () => {
    const buffer = new ReplayBuffer(3, 1_000_000);
    for (let seq = 1; seq <= 5; seq++) buffer.push(frame(seq));
    expect(seqs(buffer)).toEqual([3, 4, 5]);
  });

  it("drops the oldest frames once they hold more than its size, payloads counted", () => {
    const buffer = new ReplayBuffer(500, 1_000);
    for (let seq = 1; seq <= 10; seq++) buffer.push(frame(seq, 200));
    expect(seqs(buffer)).toEqual([9, 10]);
  });

  it("counts a member frame that differs from the admin frame", () => {
    const buffer = new ReplayBuffer(500, 1_000);
    for (let seq = 1; seq <= 4; seq++) buffer.push({ ...frame(seq, 200), clientJson: "y".repeat(200) });
    expect(seqs(buffer)).toEqual([4]);
  });

  it("keeps the newest frame even when it alone is over the size", () => {
    const buffer = new ReplayBuffer(500, 1_000);
    buffer.push(frame(1));
    buffer.push(frame(2, 5_000));
    expect(seqs(buffer)).toEqual([2]);
    expect(buffer.covers(1)).toBe(true);
    expect(buffer.covers(0)).toBe(false);
  });

  it("covers a cursor only when no frame after it was dropped", () => {
    const empty = new ReplayBuffer();
    expect(empty.covers(4)).toBe(true);
    const buffer = new ReplayBuffer(2, 1_000_000);
    for (let seq = 1; seq <= 4; seq++) buffer.push(frame(seq));
    expect(buffer.covers(2)).toBe(true);
    expect(buffer.covers(4)).toBe(true);
    expect(buffer.covers(1)).toBe(false);
  });

  it("never keeps a screen frame, so screens cannot push the frames a resuming stream needs out", () => {
    const buffer = new ReplayBuffer(3, 1_000);
    buffer.push(frame(1, 400));
    for (let seq = 2; seq <= 50; seq++) buffer.push(frame(seq, 100, "screen"));
    buffer.push(frame(51));
    expect(seqs(buffer)).toEqual([1, 51]);
    expect(buffer.covers(0)).toBe(true);
    expect(buffer.covers(30)).toBe(true);
  });

  it("never keeps a power frame: a stream resuming from before it gets the rest, with no gap", () => {
    const buffer = new ReplayBuffer();
    buffer.push(frame(1));
    buffer.push(frame(2, 10, "power"));
    buffer.push(frame(3));
    expect(seqs(buffer)).toEqual([1, 3]);
    expect(buffer.covers(1)).toBe(true);
  });

  it("covers a cursor from the last frame it dropped on, live-only frames in between", () => {
    const buffer = new ReplayBuffer(2, 1_000_000);
    buffer.push(frame(1));
    buffer.push(frame(2, 10, "screen"));
    buffer.push(frame(3));
    buffer.push(frame(4));
    expect(seqs(buffer)).toEqual([3, 4]);
    expect(buffer.covers(0)).toBe(false);
    expect(buffer.covers(1)).toBe(true);
    expect(buffer.covers(2)).toBe(true);
  });
});
