import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseFileReferenceInput, resolveWorkspaceFileReference, writeDirectHostFileContent } from "./herdr-fs-resolve.ts";

describe("parseFileReferenceInput", () => {
  it("reads the file out of a line range and a pytest node id", () => {
    expect(parseFileReferenceInput("src/a.tsx:90-92")).toEqual({ cleanPath: "src/a.tsx", line: 90, endLine: 92 });
    expect(parseFileReferenceInput("tests/test_a.py::TestB::test_c")).toEqual({ cleanPath: "tests/test_a.py" });
    expect(parseFileReferenceInput("C:\\Users\\a.md")).toEqual({ cleanPath: "C:\\Users\\a.md" });
  });
});

describe("writeDirectHostFileContent", () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-write-"));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
