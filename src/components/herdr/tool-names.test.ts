import { expect, it } from "vitest";
import { toolLabel } from "./tool-names";

it("names what the terminal programs' tools do, and a connected app's tool by the app", () => {
  expect(["Bash", "exec", "exec_command", "REPL", "Read", "Poll", "Agent", "spawn_agent"].map(toolLabel))
    .toEqual(["终端命令", "终端命令", "终端命令", "运行脚本", "读取文件", "等待结果", "子代理", "子代理"]);
  expect(toolLabel("mcp__image-gen__generate_image")).toBe("image-gen · generate image");
  expect(toolLabel("constructor")).toBe("constructor");
});
