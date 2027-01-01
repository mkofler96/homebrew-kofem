// What builds parts is made once, before the tests that need it.

import { $ } from "bun";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
if (!existsSync(join(root, "kcl/version.json"))) await $`${process.execPath} builder/setup.ts`.cwd(root);
