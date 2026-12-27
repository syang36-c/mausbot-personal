import { appendFileSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { removeTempDir } from "../../testing/cleanup.ts";
import { appendedJsonl } from "./appended-jsonl.ts";

vi.mock("node:fs/promises", { spy: true });

const dir = mkdtempSync(join(tmpdir(), "omb-appended-jsonl-"));
afterAll(() => removeTempDir(dir));

interface Lines { lines: string[]; startedAt: number[] }
const parsed: string[] = [];
const parse = (text: string, previous?: { value: Lines; lines: number }): Lines => {
  parsed.push(text);
  const lines = text.split(/\r?\n/).filter(Boolean);
  return { lines: [...(previous?.value.lines ?? []), ...lines], startedAt: [...(previous?.value.startedAt ?? []), previous?.lines ?? 0] };
};

describe("appendedJsonl", () => {
  it("reads the last reply even when the first read returns just one line", async () => {
    const file = join(dir, "short.jsonl");
    writeFileSync(file, "one\ntwo\n");
    const handle = await open(file, "r");
    vi.mocked(open).mockResolvedValueOnce(handle);
    const read = handle.read.bind(handle);
    vi.spyOn(handle, "read").mockImplementationOnce((buffer) => {
      if (!Buffer.isBuffer(buffer)) throw new Error("expected a buffer");
      return read(buffer, 0, 4, 0);
    });
    const reader = appendedJsonl(parse);
    expect((await reader.read(file)).lines).toEqual(["one", "two"]);
    expect((await reader.read(file)).lines).toEqual(["one", "two"]);
  });

  it("rechecks the file after an early EOF without caching a partial read", async () => {
    const file = join(dir, "eof.jsonl");
    writeFileSync(file, "one\ntwo\n");
    const handle = await open(file, "r");
    vi.mocked(open).mockResolvedValueOnce(handle);
    vi.spyOn(handle, "read").mockImplementationOnce(async () => {
      writeFileSync(file, "new\n");
      return { bytesRead: 0, buffer: Buffer.alloc(0) };
    });
    const reader = appendedJsonl(parse);
    expect((await reader.read(file)).lines).toEqual(["new"]);
    expect(reader.peek(file)?.size).toBe(4);
  });

  it("parses only what was appended since the last read, continuing from where the last parse stopped", async () => {
    const file = join(dir, "grow.jsonl");
    writeFileSync(file, "a\nb\n");
    const reader = appendedJsonl(parse);
    parsed.length = 0;
    expect((await reader.read(file)).lines).toEqual(["a", "b"]);
    appendFileSync(file, "c\n");
    const grown = await reader.read(file);
    expect(grown.lines).toEqual(["a", "b", "c"]);
    expect(grown.startedAt).toEqual([0, 2]);
    expect(parsed).toEqual(["a\nb\n", "c\n"]);
    expect((await reader.read(file)).lines).toEqual(["a", "b", "c"]);
    expect(parsed).toHaveLength(2);
  });

  it("shows a last line still being written, and parses it again once it ends", async () => {
    const file = join(dir, "partial.jsonl");
    writeFileSync(file, "a\nb");
    const reader = appendedJsonl(parse);
    expect((await reader.read(file)).lines).toEqual(["a", "b"]);
    appendFileSync(file, "c\n");
    expect((await reader.read(file)).lines).toEqual(["a", "bc"]);
  });

  it.each(["old\n", "old\npartial"])("discards the prefix after rewriting %j without growth", async (text) => {
    const file = join(dir, "rewrite.jsonl");
    writeFileSync(file, text);
    const reader = appendedJsonl(parse);
    await reader.read(file);
    writeFileSync(file, "new\n");
    utimesSync(file, 1, 1);
    await reader.read(file);
    appendFileSync(file, "two\n");
    expect((await reader.read(file)).lines).toEqual(["new", "two"]);
  });

  it("parses a file again from its start once it shrank", async () => {
    const file = join(dir, "replaced.jsonl");
    writeFileSync(file, "a\nb\nc\n");
    const reader = appendedJsonl(parse);
    await reader.read(file);
    writeFileSync(file, "x\n");
    expect((await reader.read(file)).lines).toEqual(["x"]);
  });

  it("reads the end of a long file at the places a whole read gives, and leaves a file already read to that", async () => {
    const file = join(dir, "end.jsonl");
    writeFileSync(file, "one\ntwo\nthree\nfour\n");
    const reader = appendedJsonl((text: string, previous?: { value: { at: Record<string, number> }; offset: number }) => {
      let offset = previous?.offset ?? 0;
      const at = { ...previous?.value.at };
      for (const line of text.split("\n").filter(Boolean)) { at[line] = offset; offset += line.length + 1; }
      return { at };
    });
    expect(await reader.readEnd(file, 10, { at: {} })).toEqual({ at: { four: 14 } });
    expect(await reader.readEnd(file, 100, { at: {} })).toBeUndefined();
    expect((await reader.read(file)).at).toEqual({ one: 0, two: 4, three: 8, four: 14 });
    appendFileSync(file, "five\n");
    const growing = reader.read(file);
    expect(await reader.readEnd(file, 10, { at: {} })).toBeUndefined();
    expect((await growing).at.five).toBe(19);
  });

  it("parses a file once for readers that come together", async () => {
    const file = join(dir, "together.jsonl");
    writeFileSync(file, "a\nb\n");
    const reader = appendedJsonl(parse);
    parsed.length = 0;
    const all = await Promise.all([reader.read(file), reader.read(file), reader.read(file)]);
    expect(all.map((each) => each.lines)).toEqual([["a", "b"], ["a", "b"], ["a", "b"]]);
    expect(parsed).toEqual(["a\nb\n"]);
  });

  it("keeps only the files read most recently", async () => {
    const reader = appendedJsonl(parse, 2);
    for (const name of ["one", "two", "three"]) writeFileSync(join(dir, `${name}.jsonl`), `${name}\n`);
    for (const name of ["one", "two", "three"]) await reader.read(join(dir, `${name}.jsonl`));
    expect(reader.peek(join(dir, "one.jsonl"))).toBeUndefined();
    expect(reader.peek(join(dir, "three.jsonl"))?.value.lines).toEqual(["three"]);
  });
});
