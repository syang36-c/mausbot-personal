// Usage: node --experimental-strip-types scripts/kb-init.ts [directory]
// An explicit directory wins, then the data folder's kb.root, then ~/kb: the same order the server uses.
import { resolve } from "node:path";

import { initKb } from "../server/kb-init.ts";

const { created } = initKb(process.argv[2] ? resolve(process.argv[2]) : undefined);
console.log(created.length ? `created:\n${created.join("\n")}` : "nothing to create");
