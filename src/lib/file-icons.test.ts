import { describe, expect, it } from "vitest";
import manifest from "material-icon-theme/dist/material-icons.json";
import { resolveMaterialIconName, type MaterialIconManifest } from "./file-icons";

const m = manifest as MaterialIconManifest;
const icon = (name: string, isDir = false, expanded = false, scheme: "light" | "dark" = "dark") =>
  resolveMaterialIconName(m, { name, isDir, expanded }, scheme);

describe("resolveMaterialIconName", () => {
  it("picks the folder icons VS Code shows with Material Icon Theme", () => {
    expect(icon("src", true)).toBe("folder-src");
    expect(icon("src", true, true)).toBe("folder-src-open");
    expect(icon("agents", true)).toBe("folder-robot");
    expect(icon("skills", true)).toBe("folder-skills");
    expect(icon("some-random-dir", true)).toBe("folder");
    expect(icon("some-random-dir", true, true)).toBe("folder-open");
  });

  it("matches file names, then the longest extension, then the default", () => {
    expect(icon("package.json")).toBe("nodejs");
    expect(icon("index.d.ts")).toBe(m.fileExtensions!["d.ts"]);
    expect(icon("App.TSX")).toBe("react_ts");
    expect(icon("p1.png")).toBe("image");
    expect(icon("LICENSE.unknownext")).toBe("file");
    expect(icon("noext")).toBe("file");
  });

  it("uses the light variants on a light skin", () => {
    const [name, lightIcon] = Object.entries(m.light!.fileNames!)[0]!;
    expect(icon(name, false, false, "light")).toBe(lightIcon);
  });
});
