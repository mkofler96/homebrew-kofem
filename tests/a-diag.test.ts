import { test } from "bun:test";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { locked } from "../src/lock.ts";
const KCL = join(import.meta.dir, "../kcl");
const input = () => new Blob([JSON.stringify({ kcl: "@settings(defaultLengthUnit = mm)\na = startSketchOn(XY)\n  |> startProfile(at = [0, 0])\n  |> line(end = [10, 0])\n  |> line(end = [0, 20])\n  |> close()\n  |> extrude(length = 30)\n", files: {} })]);
test.if(process.platform === "darwin")("diag", async () => {
  const more: Record<string, string> = {
    none: "", jit: "(allow dynamic-code-generation)", sysctl: "(allow sysctl-read)", meta: "(allow file-read-metadata)", mach: "(allow mach-lookup)", iokit: "(allow iokit-open*)", proc: "(allow process-info*)", shm: "(allow ipc-posix-shm*)",
    read: "(allow file-read*)", sys: '(import "system.sb")', all: "(allow default)",
  };
  await Promise.all(Object.entries(more).flatMap(([name, rule]) => [["real", join(KCL, "build.js"), [KCL]], ["probe", join(import.meta.dir, "../src/probe.ts"), [join(import.meta.dir, "../src/probe.ts")]]].map(async ([what, script, files]) => {
    const cmd = locked(script as string, ["/nowhere", "1"], files as string[]);
    cmd[2] += rule + "\n";
    const p = Bun.spawn(cmd, { cwd: KCL, env: {}, stdin: input(), stdout: "pipe", stderr: "pipe", timeout: 15000 });
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    console.log(`#### ${what} ${name}: exit ${p.exitCode} ${p.signalCode} ${Math.round(p.resourceUsage()!.maxRSS / 1e6)}MB out=${JSON.stringify(o.slice(0, 120))}\n${e.split("\n").map((l) => l.slice(0, 220)).filter((l) => !/^(CPU|Args|Features|Elapsed|User|RSS)/.test(l)).slice(0, name === "none" ? 30 : 8).join("\n")}`);
  })));
  const log = Bun.spawnSync(["sudo", "-n", "/usr/bin/log", "show", "--last", "40s", "--style", "compact", "--predicate", 'sender == "Sandbox" AND eventMessage CONTAINS "bun"'], { timeout: 40000 });
  const lines = [...new Set(log.stdout.toString().split("\n").map((l) => l.replace(/^.*deny\(\d+\)/, "deny")))].slice(0, 80);
  console.log(`#### log\n${lines.join("\n")}\n${log.stderr.toString().slice(0, 300)}`);
  void realpathSync;
}, 110_000);
test.if(process.platform === "darwin")("diag ways", async () => {
  const dir = join(import.meta.dir, "rogue");
  const keychain = { service: "kofem-runner-test2", name: "rogue" };
  await Promise.race([Bun.secrets.set({ ...keychain, value: "x" }), Bun.sleep(5000)]);
  for (const inLock of [true, false]) {
    const code = join(dir, "kc.js");
    await Bun.write(code, `const t=Date.now(); console.log("start"); try { const v = await Bun.secrets.get(${JSON.stringify(keychain)}); console.log("got", v === null ? "null" : "value", Date.now()-t) } catch (e) { console.log("threw", e.message) } process.exit(0)`);
    const p = Bun.spawn(inLock ? locked(code, [], [dir]) : [process.execPath, code], { env: inLock ? {} : process.env as Record<string, string>, stdout: "pipe", stderr: "pipe", timeout: 15000 });
    console.log(`#### keychain ${inLock ? "locked" : "free"}: ${await new Response(p.stdout).text()} ${(await new Response(p.stderr).text()).slice(0, 300)} ${p.signalCode}`);
  }
}, 60_000);
