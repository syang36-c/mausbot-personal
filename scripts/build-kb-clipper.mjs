import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../extensions/kb-clipper/", import.meta.url));
await build({
  entryPoints: ["background", "options", "content"].map((name) => `${root}src/${name}.ts`),
  outdir: `${root}dist`,
  bundle: true,
  format: "iife",
  target: "chrome120",
});
copyFileSync(`${root}options.html`, `${root}dist/options.html`);
