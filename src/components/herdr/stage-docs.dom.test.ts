// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceDocItem } from "./HerdrDocumentViewer";
import { useStageDocs } from "./stage-docs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doc: WorkspaceDocItem = { id: "file:wsl:/home/u/libTV:01_one_sentence.md", kind: "file", path: "projects/01_one_sentence.md", title: "01_one_sentence.md", cwd: "/home/u/libTV" };
let seen: ReturnType<typeof useStageDocs>;
function Probe({ stage }: { stage: string }) { seen = useStageDocs(stage); return null; }

let root: Root | null = null;
const mount = async (stage: string) => {
  if (root) act(() => root!.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root!.render(createElement(Probe, { stage })); });
};
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; });

describe("files open in a space", () => {
  it("are still open, and the same one shown, after the stage is left for another space and comes back", async () => {
    await mount("space:wsl/libtv");
    await act(async () => { seen.setOpenDocs([doc]); seen.setActiveDocId(doc.id); });
    await mount("space:wsl/wiki");
    expect(seen.activeDocId).toBeNull();
    await mount("space:wsl/libtv");
    expect(seen.openDocs).toEqual([doc]);
    expect(seen.activeDocId).toBe(doc.id);
  });
});
