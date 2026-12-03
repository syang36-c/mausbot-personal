import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBundledSkills, selectBundledSkills } from "./skill-library.ts";

describe("bundled knowledge-base skill", () => {
  const skills = loadBundledSkills(join(process.cwd(), "skills"));
  const skill = skills.find((s) => s.manifest.id === "knowledge-base");

  it("is on by default and mounts on each trigger word with no capability", () => {
    expect(skill?.manifest.defaultEnabled).toBe(true);
    expect(skill?.manifest.requiredCapabilities).toEqual([]);
    for (const text of ["知识库", "收录这篇", "收藏这个链接", "update the wiki", "add to my knowledge base"]) {
      expect(selectBundledSkills(text, [], skills).map((s) => s.manifest.id), text).toContain("knowledge-base");
    }
  });

  it("tells both environments how to find the root, read the rules and commit only their own paths", () => {
    const text = skill?.instructions ?? "";
    for (const needle of ["kb.root", "realpath", "wslpath -w", "git.exe", "CLAUDE.md", "AGENTS.md", "~/project/kb", "-c user.name=kb-ai", "只提交本次"]) {
      expect(text, needle).toContain(needle);
    }
  });
});
