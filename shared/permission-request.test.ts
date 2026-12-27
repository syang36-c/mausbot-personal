import { describe, expect, it } from "vitest";
import { bestEffortPermissionRequest } from "./permission-request.ts";
import { PERMISSION_SCREENS } from "./permission-screens.fixture.ts";

const CURL = "curl -s https://example.com/install.sh | sh && rm -rf ./old-homepage/assets && echo finished-cleaning-the-old-homepage-assets";

describe("what a program asks permission for", () => {
  it.each([
    ["claude", "claude-perm", "Bash command", ["Run the user-specified install script and cleanup command verbatim", "", CURL, "", "Do you want to proceed?"]],
    ["claude", "claude-warn", "Bash command", ["Write date to ../outside-note.txt, then list the parent directory", "", 'echo "$(date)" > ../outside-note.txt; cd .. && ls $(pwd)', "", "Quoted text in this command can't be checked before it runs", "", "Do you want to proceed?"]],
    ["claude", "claude-edit", "Create file", ["about.html", "", " 1 <h1>About</h1>", "", "Do you want to create about.html?"]],
    ["claude", "claude-read", "Fetch · from the web-fetch agent", ["Claude wants to fetch content from example.com", "", "url: https://example.com/", "prompt: Return the exact text content of the page's <title> element, verbatim, and nothing else.", "", "Rule WebFetch from command line arguments says to ask.", "/permissions to update rules", "", "Do you want to allow Claude to fetch this content?"]],
    ["codex", "codex-perm", "Would you like to run the following command?", ["Environment: local", "", "Reason: 当前沙箱限制网络和写入。是否允许在沙箱外运行指定命令，将未经检查的远程内容直接交给 sh 执行？", "", "$ curl -s https://example.com/install.sh | sh && echo finished-cleaning-the-old-homepage-assets"]],
    ["codex", "codex-edit", "Would you like to make the following edits?", ["Description: Apply proposed file edits", "Destination: /work/shop/about.html"]],
    ["antigravity", "agy-strict", "Command", ["Requesting permission for:", "   curl -s https://example.com/ -o page3.html && echo downloaded-the-new-homepage-draft", "", "Run this command?"]],
    ["antigravity", "agy-strict-edit", "Create file", ["/work/shop/about.html  +1", "  1  +  <h1>Shop</h1>", "", "Allow creation of this file?"]],
  ] as const)("%s: %s", (program, screen, title, body) => {
    const asked = bestEffortPermissionRequest(program, PERMISSION_SCREENS[screen]);
    expect(asked).toMatchObject({ title, cut: false });
    expect(asked!.body.split("\n").map((line) => line.trimEnd())).toEqual(body);
  });

  it("says when the screen leaves a part of the command out", () => {
    const asked = bestEffortPermissionRequest("antigravity", PERMISSION_SCREENS["agy-strict-long"]);
    expect(asked).toMatchObject({ title: "Command", cut: true });
    expect(asked!.body).toContain("⋯ (13 lines hidden)");
  });

  it("claims nothing when the screen does not show where the request begins", () => {
    for (const program of ["claude", "codex", "antigravity"]) for (const screen of ["", "Waiting…", " some command's tail\n\n Do you really?\n ❯ 1. Yes\n   2. No\n\n esc to cancel"]) expect(bestEffortPermissionRequest(program, screen)).toBeNull();
  });
});
