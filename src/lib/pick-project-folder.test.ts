import { describe, expect, it } from "vitest";
import { projectFolderFromPickedPath } from "./pick-project-folder";

describe("a folder the native picker returned", () => {
  it("opens a WSL folder in WSL by its Linux path, whichever machine was chosen", () => {
    expect(projectFolderFromPickedPath("\\\\wsl.localhost\\Ubuntu-24.04\\home\\u\\project\\libTV", "win32")).toEqual({ machine: "wsl", cwd: "/home/u/project/libTV" });
    expect(projectFolderFromPickedPath("\\\\wsl$\\Ubuntu\\home\\u\\", "wsl")).toEqual({ machine: "wsl", cwd: "/home/u" });
    expect(projectFolderFromPickedPath("\\\\wsl.localhost\\Ubuntu", "wsl")).toEqual({ machine: "wsl", cwd: "/" });
  });

  it("opens a Windows folder from WSL through /mnt, and on Windows as it is", () => {
    expect(projectFolderFromPickedPath("C:\\Users\\admin\\wiki", "wsl")).toEqual({ machine: "wsl", cwd: "/mnt/c/Users/admin/wiki" });
    expect(projectFolderFromPickedPath("D:\\", "wsl")).toEqual({ machine: "wsl", cwd: "/mnt/d" });
    expect(projectFolderFromPickedPath("C:\\Users\\admin\\wiki", "win32")).toEqual({ machine: "win32", cwd: "C:\\Users\\admin\\wiki" });
  });

  it("keeps a path it does not recognise on the chosen machine", () => {
    expect(projectFolderFromPickedPath("/home/u/project", "wsl")).toEqual({ machine: "wsl", cwd: "/home/u/project" });
  });
});
