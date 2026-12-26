import { chmodSync, mkdtempSync, statSync, symlinkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readDirectHostFileContent, parseFileReferenceInput, resolveWorkspaceFileReference, revealHostPathInExplorer, stageClipboardPasteImage, writeDirectHostFileContent } from "./herdr-fs-resolve.ts";

describe("parseFileReferenceInput", () => {
  it("reads the file out of a line range and a pytest node id", () => {
    expect(parseFileReferenceInput("src/a.tsx:90-92")).toEqual({ cleanPath: "src/a.tsx", line: 90, endLine: 92 });
    expect(parseFileReferenceInput("tests/test_a.py::TestB::test_c")).toEqual({ cleanPath: "tests/test_a.py" });
    expect(parseFileReferenceInput("C:\\Users\\a.md")).toEqual({ cleanPath: "C:\\Users\\a.md" });
  });
});

describe("stageClipboardPasteImage", () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-stage-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (mimeType: string, fileName?: string) => ({ mimeType, dataBase64: Buffer.from("bytes").toString("base64"), ...(fileName ? { fileName } : {}) });

  it.each(["wsl", "win32"] as const)("gives a %s terminal a picture and a document under their own type, the document under its name", async (machine) => {
    const picture = await stageClipboardPasteImage(machine, file("image/jpeg", "Photo.jpg"), { clipboardTempDir: dir });
    expect(picture.path).toMatch(/\/paste-\d+-[0-9a-f]{8}\.jpg$/);
    const pdf = await stageClipboardPasteImage(machine, file("application/pdf", "报告 v2 (终).pdf"), { clipboardTempDir: dir });
    expect(pdf.path).toMatch(/\/paste-\d+-[0-9a-f]{8}-报告_v2_终_\.pdf$/);
    const code = await stageClipboardPasteImage(machine, file("application/octet-stream", "Main.kt"), { clipboardTempDir: dir });
    expect(code.path).toMatch(/-Main\.kt$/);
    for (const { path } of [picture, pdf, code]) expect(readFileSync(path, "utf8")).toBe("bytes");
  });

  it("refuses a file without a name, a path for a name and an empty file", async () => {
    await expect(stageClipboardPasteImage("wsl", file("application/pdf"), { clipboardTempDir: dir })).rejects.toMatchObject({ status: 400 });
    await expect(stageClipboardPasteImage("wsl", file("application/pdf", "a/b.pdf"), { clipboardTempDir: dir })).rejects.toMatchObject({ status: 400 });
    await expect(stageClipboardPasteImage("wsl", { ...file("application/pdf", "a.pdf"), dataBase64: "" }, { clipboardTempDir: dir })).rejects.toMatchObject({ status: 400 });
  });
});

describe("writeDirectHostFileContent", () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-write-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("serializes saves through aliases and preserves permissions", async () => {
    const file = join(dir, "a.txt"), alias = join(dir, "link.txt");
    writeFileSync(file, "same", { mode: 0o600 });
    symlinkSync(file, alias);
    const results = await Promise.allSettled([writeDirectHostFileContent(file, "desktop", "same"), writeDirectHostFileContent(alias, "phone", "same")]);
    expect(results.filter((r) => r.status === "rejected")).toMatchObject([{ reason: { status: 409 } }]);
    expect(["desktop", "phone"]).toContain(readFileSync(alias, "utf8"));
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === "win32")("keeps shared write permissions when replacing a file", async () => {
    const path = join(dir, "shared.txt");
    writeFileSync(path, "old");
    chmodSync(path, 0o666);
    await writeDirectHostFileContent(path, "new", "old");
    expect(statSync(path).mode & 0o777).toBe(0o666);
  });

  it("round trips Chinese text and byte order marks", async () => {
    const path = join(dir, "cn.txt");
    for (const [before, after] of [["d6d0cec4", "d6d0cec431"], ["efbbbfE4B8ADE69687", "efbbbfE4B8ADE6968731"], ["feff4e2d6587", "feff4e2d65870031"]]) {
      writeFileSync(path, Buffer.from(before!, "hex"));
      const doc = await readDirectHostFileContent(path, { path, absolutePath: path, relativePath: path, maxBytes: 100 });
      expect(doc?.content).toBe("中文");
      await writeDirectHostFileContent(path, "中文1", "中文");
      expect(readFileSync(path)).toEqual(Buffer.from(after!, "hex"));
    }
  });

  it("previews a long UTF-8 Chinese file cut inside a character as UTF-8", async () => {
    const path = join(dir, "long-cn.txt");
    writeFileSync(path, "中文中文");
    const doc = await readDirectHostFileContent(path, { path, absolutePath: path, relativePath: path, maxBytes: 10 });
    expect(doc).toMatchObject({ content: "中文中", truncated: true });
  });

  it("previews malformed text without allowing a lossy save", async () => {
    const path = join(dir, "bad.txt");
    writeFileSync(path, Buffer.from([0xff]));
    const doc = await readDirectHostFileContent(path, { path, absolutePath: path, relativePath: path, maxBytes: 100 });
    expect(doc).toMatchObject({ readOnly: true });
    await expect(writeDirectHostFileContent(path, "x", doc!.content)).rejects.toMatchObject({ status: 403 });
    expect(readFileSync(path)).toEqual(Buffer.from([0xff]));
  });

  it("saves over the text the editor opened, and leaves a file someone else changed since", async () => {
    const file = join(dir, ".env");
    writeFileSync(file, "KEY=\n");
    await expect(writeDirectHostFileContent(file, "KEY=abc\n", "KEY=\n")).resolves.toEqual({ ok: true, size: 8 });
    expect(readFileSync(file, "utf8")).toBe("KEY=abc\n");

    await expect(writeDirectHostFileContent(file, "KEY=mine\n", "KEY=\n")).rejects.toMatchObject({ status: 409 });
    expect(readFileSync(file, "utf8")).toBe("KEY=abc\n");
    await expect(writeDirectHostFileContent(join(dir, "gone.md"), "x", "")).rejects.toMatchObject({ status: 404 });
  });
});

describe("resolveWorkspaceFileReference", () => {
  it("expands ~/ on the given machine, not on the one a /mnt/c cwd names", async () => {
    const resolved = await resolveWorkspaceFileReference(
      { rawRef: "~/p/a.md", machine: "wsl", cwd: "/mnt/c/Users/x" },
      { resolveMachineCwd: async (machine, raw) => (machine === "wsl" && raw === "~/p/a.md" ? "/home/u/p/a.md" : raw ?? "") },
    );
    expect(resolved).toMatchObject({ machine: "wsl", absolutePath: "/home/u/p/a.md", cwd: "/home/u/p" });
  });
});

describe("revealHostPathInExplorer", () => {
  const explorer = async (path: string, open?: boolean) => {
    const calls: string[][] = [];
    const spawnImpl = ((_cmd: string, args: string[]) => { calls.push(args); return { unref: () => {} }; }) as unknown as typeof import("node:child_process").spawn;
    const res = await revealHostPathInExplorer(path, { spawnImpl, open, platform: "win32" });
    return { arg: calls[0]?.[0], opened: res.opened };
  };

  it("opens a file in its default program when asked to open it", async () => {
    await expect(explorer("\\\\wsl.localhost\\Ubuntu\\home\\a\\film.mp4", true))
      .resolves.toEqual({ arg: '"\\\\wsl.localhost\\Ubuntu\\home\\a\\film.mp4"', opened: true });
  });

  it("only selects a file its default program would run", async () => {
    await expect(explorer("C:\\tools\\setup.EXE", true)).resolves.toEqual({ arg: '/select,"C:\\tools\\setup.EXE"', opened: false });
    await expect(explorer("C:\\tools\\run.bat", true)).resolves.toEqual({ arg: '/select,"C:\\tools\\run.bat"', opened: false });
  });

  it("selects the file when not asked to open it", async () => {
    await expect(explorer("C:\\docs\\a.md")).resolves.toEqual({ arg: '/select,"C:\\docs\\a.md"', opened: undefined });
  });
});
