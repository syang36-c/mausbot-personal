import { describe, expect, it } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { groupSessionsIntoProjects } from "@/lib/session-projects";

const agent = (id: string, fields: Partial<ExternalAgentRecord>): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle",
  updatedAt: "2026-12-07T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true, ...fields,
});

describe("the new conversation dialog's projects", () => {
  it("makes each folder a conversation works in a project, newest first, Antigravity's empty projects after by name", () => {
    const projects = groupSessionsIntoProjects([
      agent("terminal", { cwd: "/home/u/project/OpenMausBot", updatedAt: "2026-12-07T10:00:00Z" }),
      agent("agy-old", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-ai", cwd: "C:\\Users\\a\\AI4science", updatedAt: "2026-12-06T10:00:00Z" }),
      agent("agy-new", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-ai", cwd: "C:\\Users\\a\\AI4science", updatedAt: "2026-12-07T09:00:00Z" }),
      agent("codex", { source: "codex-standalone", cwd: "/home/u/project/OpenMausBot/", updatedAt: "2026-12-05T10:00:00Z" }),
    ], [{ id: "p-ai", name: "AI4science", cwd: "C:\\Users\\a\\AI4science" }, { id: "p-fate", name: "算命" }, { id: "p-b", name: "Beta" }]);
    expect(projects.map((p) => [p.folderName, p.agents.map((a) => a.id)])).toEqual([
      ["OpenMausBot", ["terminal", "codex"]],
      ["AI4science", ["agy-new", "agy-old"]],
      ["Beta", []],
      ["算命", []],
    ]);
    expect(projects[0]).toMatchObject({ cwd: "/home/u/project/OpenMausBot", machine: "wsl" });
    expect(projects[1]).toMatchObject({ cwd: "C:\\Users\\a\\AI4science", machine: "win32" });
  });

  it("lists no conversation in no folder, nor an Antigravity one in no project", () => {
    expect(groupSessionsIntoProjects([
      agent("bare", { updatedAt: "2026-12-06T00:00:00Z" }),
      agent("agy-loose", { source: "agy-desktop", machine: "win32", program: "agy", cwd: "C:\\Users\\a\\.gemini\\scratch", updatedAt: "2026-12-07T00:00:00Z" }),
      agent("agy-gone", { source: "agy-desktop", machine: "win32", program: "agy", projectId: "p-removed", updatedAt: "2026-12-05T00:00:00Z" }),
    ], [])).toEqual([]);
  });

  it("groups a terminal by the folder it works in, not by the space it sits in", () => {
    const projects = groupSessionsIntoProjects([
      agent("claude", { cwd: "/home/u/project/OpenMausBot", space: "wiki" }),
      agent("shell", { program: "shell", cwd: "/home/u/project/agy/libTV", space: "libtv和autolab" }),
    ], []);
    expect(projects.map((p) => p.folderName).sort()).toEqual(["OpenMausBot", "libTV"]);
  });

  it("lists a folder the person added, and neither one they removed nor its conversations", () => {
    const projects = groupSessionsIntoProjects([
      agent("kept", { cwd: "/home/u/project/OpenMausBot" }),
      agent("removed", { cwd: "/home/u/project/wiki" }),
    ], [], { added: [{ name: "notes", cwd: "/home/u/notes", machine: "wsl" }, { name: "wiki", cwd: "/home/u/project/wiki", machine: "wsl" }], hidden: ["wsl:/home/u/project/wiki"] });
    expect(projects.map((p) => [p.folderName, p.cwd, p.agents.map((a) => a.id)])).toEqual([
      ["OpenMausBot", "/home/u/project/OpenMausBot", ["kept"]],
      ["notes", "/home/u/notes", []],
    ]);
  });

  it("keeps two folders of the same name apart, and a Windows folder whatever its case", () => {
    const projects = groupSessionsIntoProjects([
      agent("work-web", { cwd: "/home/u/work/web", updatedAt: "2026-12-07T03:00:00Z" }),
      agent("own-web", { cwd: "/home/u/personal/web", updatedAt: "2026-12-07T02:00:00Z" }),
      agent("win-a", { machine: "win32", cwd: "D:\\Web", updatedAt: "2026-12-07T01:00:00Z" }),
      agent("win-b", { machine: "win32", cwd: "d:\\web", updatedAt: "2026-12-07T00:00:00Z" }),
    ], []);
    expect(projects.map((p) => [p.key, p.agents.map((a) => a.id)])).toEqual([
      ["wsl:/home/u/work/web", ["work-web"]],
      ["wsl:/home/u/personal/web", ["own-web"]],
      ["win32:d:\\web", ["win-a", "win-b"]],
    ]);
  });
});
