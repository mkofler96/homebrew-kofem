// What scripts/pack.sh wrote beside KoFEM: which runner this is, and which KoFEM is in it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const file = join(import.meta.dir, "../kofem/version.json");
export const VERSION = (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { runner: "dev", kofem: "dev", commit: "" }) as { runner: string; kofem: string; commit: string };
