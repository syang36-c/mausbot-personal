import { describe, expect, it } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { groupSessionsIntoProjects } from "./ExternalSessionsSideDock";

const agent = (id: string, fields: Partial<ExternalAgentRecord>): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle",
  updatedAt: "2026-12-07T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true, ...fields,
});

describe("the sessions tab's projects", () => {
  it("makes each folder a conversation works in a project, newest first, Antigravity's empty projects after by name", () => {
    const { projects, loose } = groupSessionsIntoProjects([
      agent("terminal", { cwd: "/home/u/project/OpenMausBot", updatedAt: "2026-12-07T10:00:00Z" }),
      agent("agy-old", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-ai", cwd: "C:\\Users\\a\\AI4science", updatedAt: "2026-12-06T10:00:00Z" }),
      agent("agy-new", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-ai", cwd: "C:\\Users\\a\\AI4science", updatedAt: "2026-12-07T09:00:00Z" }),
      agent("codex", { source: "codex-standalone", cwd: "/home/u/project/openmausbot", updatedAt: "2026-12-05T10:00:00Z" }),
    ], [{ id: "p-ai", name: "AI4science", cwd: "C:\\Users\\a\\AI4science" }, { id: "p-fate", name: "算命" }, { id: "p-b", name: "Beta" }]);
    expect(projects.map((p) => [p.folderName, p.agents.map((a) => a.id)])).toEqual([
      ["OpenMausBot", ["terminal", "codex"]],
      ["AI4science", ["agy-new", "agy-old"]],
      ["Beta", []],
      ["算命", []],
    ]);
    expect(projects[0]).toMatchObject({ cwd: "/home/u/project/OpenMausBot", machine: "wsl" });
    expect(projects[1]).toMatchObject({ cwd: "C:\\Users\\a\\AI4science", machine: "win32" });
    expect(loose).toEqual([]);
  });

  it("lists a conversation in no folder, and an Antigravity one in no project, apart, newest first", () => {
    const { projects, loose } = groupSessionsIntoProjects([
      agent("bare", { updatedAt: "2026-12-06T00:00:00Z" }),
      agent("agy-loose", { source: "agy-desktop", machine: "win32", program: "agy", cwd: "C:\\Users\\a\\.gemini\\scratch", updatedAt: "2026-12-07T00:00:00Z" }),
      agent("agy-gone", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-removed", updatedAt: "2026-12-05T00:00:00Z" }),
    ], []);
    expect(projects).toEqual([]);
    expect(loose.map((a) => a.id)).toEqual(["agy-loose", "bare", "agy-gone"]);
  });

  it("groups a terminal by the folder it works in, not by the space it sits in", () => {
    const { projects } = groupSessionsIntoProjects([
      agent("claude", { cwd: "/home/u/project/OpenMausBot", space: "wiki" }),
      agent("shell", { program: "shell", cwd: "/home/u/project/agy/libTV", space: "libtv和autolab" }),
    ], []);
    expect(projects.map((p) => p.folderName).sort()).toEqual(["OpenMausBot", "libTV"]);
  });

  it("lists a folder the person added, and not one they removed, whose conversations go apart", () => {
    const { projects, loose } = groupSessionsIntoProjects([
      agent("kept", { cwd: "/home/u/project/OpenMausBot" }),
      agent("removed", { cwd: "/home/u/project/wiki" }),
    ], [], { added: [{ name: "notes", cwd: "/home/u/notes", machine: "wsl" }, { name: "wiki", cwd: "/home/u/project/wiki", machine: "wsl" }], hidden: ["wiki"] });
    expect(projects.map((p) => [p.folderName, p.cwd, p.agents.map((a) => a.id)])).toEqual([
      ["OpenMausBot", "/home/u/project/OpenMausBot", ["kept"]],
      ["notes", "/home/u/notes", []],
    ]);
    expect(loose.map((a) => a.id)).toEqual(["removed"]);
  });
});
