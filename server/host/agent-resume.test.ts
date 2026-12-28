import { expect, it } from "vitest";

import { argsModel, keptArgs, resumeLine, withModel } from "./agent-resume.ts";

const ID = "fe55fecb-d77e-4a3d-8e41-d6d09dd2c1c2";

it.each([
  ["claude", ["claude", "--dangerously-skip-permissions", "--resume", "old"], ["--dangerously-skip-permissions"]],
  ["claude", ["claude", "--dangerously-skip-permissions", "--dangerously-skip-permissions", "-c"], ["--dangerously-skip-permissions"]],
  ["claude", ["claude", "--permission-mode", "plan", "--allowedTools", "Bash(git *)", "Read", "--model=opus", "fix the --model flag"], ["--permission-mode", "plan", "--allowedTools", "Bash(git *)", "Read", "--model=opus"]],
  ["claude", ["claude", "say hi"], []],
  ["claude", ["claude", "-p", "say hi"], null],
  ["codex", ["/x/bin/codex", "--no-daemon", "--yolo", "--yolo", "say hi"], ["--no-daemon", "--yolo"]],
  ["codex", ["codex", "resume", "-s", "read-only", "-a", "never", "-c", "a=1", "-c", "b=2", "old"], ["-s", "read-only", "-a", "never", "-c", "a=1", "-c", "b=2"]],
  ["codex", ["codex", "--", "--yolo"], []],
  ["codex", ["codex", "exec", "--yolo", "say hi"], null],
  ["antigravity", ["agy", "--dangerously-skip-permissions", "--mode", "plan", "-i", "say hi"], ["--dangerously-skip-permissions", "--mode", "plan"]],
  ["antigravity", ["agy", "-c"], []],
  ["antigravity", ["agy", "--print", "say hi"], null],
] as const)("keeps the options %s was started with: %j", (program, argv, kept) => {
  expect(keptArgs(program, argv)).toEqual(kept);
});

it("resumes in the conversation's folder, past the shell's aliases", () => {
  const at = { id: ID, cwd: "/home/me/repo" };
  expect(resumeLine({ ...at, program: "claude", args: ["--dangerously-skip-permissions"] })).toBe(`cd /home/me/repo && command claude --dangerously-skip-permissions --resume ${ID}`);
  expect(resumeLine({ ...at, program: "codex", args: ["--no-daemon", "--yolo"] })).toBe(`cd /home/me/repo && command codex resume --no-daemon --yolo ${ID}`);
  expect(resumeLine({ ...at, program: "antigravity", args: [] })).toBe(`cd /home/me/repo && command agy --conversation ${ID}`);
});

it("quotes what a shell would read, and types nothing it cannot quote", () => {
  const talk = { program: "claude" as const, id: ID, cwd: "/home/me/it's $HOME", args: ["--allowedTools", "Bash(git *)"] };
  expect(resumeLine(talk)).toBe(`cd '/home/me/it'\\''s $HOME' && command claude --allowedTools 'Bash(git *)' --resume ${ID}`);
  expect(resumeLine({ ...talk, cwd: "/home/me/a\nrm -rf b" })).toBeNull();
  expect(resumeLine({ ...talk, args: ["--model", "a\u001bb"] })).toBeNull();
  expect(resumeLine({ ...talk, id: "x; rm -rf ~" })).toBeNull();
  expect(resumeLine({ ...talk, cwd: "repo" })).toBeNull();
});

it.each([
  ["claude", ["--model", "claude-fable-5-2", "--effort=high", "--add-dir", "/x"], ["--add-dir", "/x", "--model", "claude-opus-5-6", "--effort", "low"]],
  ["claude", [], ["--model", "claude-opus-5-6", "--effort", "low"]],
  ["codex", ["-m", "a", "-c", 'model_reasoning_effort="high"', "-c", 'service_tier="default"'], ["-c", 'service_tier="default"', "--model", "claude-opus-5-6", "-c", 'model_reasoning_effort="low"']],
  ["antigravity", ["--mode", "plan", "--model=a", "--effort", "high"], ["--mode", "plan", "--model", "claude-opus-5-6", "--effort", "low"]],
] as const)("takes %s up again on the model it was changed to, not the one it was started with: %j", (program, args, resumed) => {
  expect(withModel(program, args, { model: "claude-opus-5-6", effort: "low" })).toEqual(resumed);
  expect(argsModel(program, resumed)).toEqual({ model: "claude-opus-5-6", effort: "low" });
  expect(argsModel(program, withModel(program, args, {}))).toEqual({});
});

it.each([`model='gpt-6-luna'`, `model = "gpt-6-luna"`, "model=gpt-6-luna"])("reads what Codex was set to as Codex does: %s", (setting) => {
  expect(argsModel("codex", ["-c", setting, "-c", "model_reasoning_effort='low'"])).toEqual({ model: "gpt-6-luna", effort: "low" });
});
