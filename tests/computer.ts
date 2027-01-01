// A computer with the runner on it, for the tests: the program from its commands, and a stand-in for KoFEM OS.

import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "./stand-in.ts";

const open: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});

export async function until(isSo: () => unknown, seconds = 8): Promise<void> {
  for (const end = Date.now() + seconds * 1000; !(await isSo()); await Bun.sleep(20)) if (Date.now() > end) throw new Error(`Waited in vain for ${isSo}`);
}

export function computer(options?: Parameters<typeof standIn>[0], more: Record<string, string> = {}) {
  const os = standIn(options);
  const home = mkdtempSync(join(tmpdir(), "runner-test-"));
  const env = { ...process.env, KOFEM_RUNNER_HOME: home, KOFEM_HEADLESS: join(import.meta.dir, "kofem.ts"), TMPDIR: home, SECRET_OF_THE_USER: "x", KOFEM_RUNNER_KCL: "/nowhere", ...more };
  const start = (...args: string[]) => {
    const program = Bun.spawn([process.execPath, join(import.meta.dir, "../src/main.ts"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    const said = { text: "" };
    for (const from of [program.stdout, program.stderr])
      void (async () => {
        for await (const bytes of from) said.text += new TextDecoder().decode(bytes);
      })();
    return { program, said };
  };
  const cli = async (...args: string[]) => {
    const { program, said } = start(...args);
    if (args[0] === "login") {
      // The browser: it follows where the sign-in sends it.
      const page = () => /^ {2}(http\S+)$/m.exec(said.text)?.[1];
      await Promise.race([program.exited, until(page)]);
      if (page()) await fetch(page()!);
    }
    const code = await program.exited;
    await Bun.sleep(20);
    return { code, text: said.text.trim() };
  };
  const run = () => {
    const { program, said } = start("run");
    open.push(async () => {
      program.kill();
      await program.exited;
    });
    return { program, said };
  };
  open.push(os.stop, async () => {
    await cli("logout");
    rmSync(home, { recursive: true, force: true });
  });
  return { ...os, home, cli, run };
}
export async function inside(options?: Parameters<typeof standIn>[0], more?: Record<string, string>) {
  const it = computer(options, more);
  const { code, text } = await it.cli("login", it.address, it.at.code);
  if (code !== 0) throw new Error(text);
  return it;
}
