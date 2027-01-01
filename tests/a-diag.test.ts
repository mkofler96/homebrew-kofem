import { test } from "bun:test";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { locked } from "../src/lock.ts";
test.if(process.platform === "darwin")("diag", async () => {
  const dir = mkdtempSync(join(tmpdir(), "diag-"));
  const victim = Bun.spawn(["/bin/sleep", "40", ], { env: { MY_SECRET: "abc123" } });
  const victim2 = Bun.spawn([process.execPath, "-e", "setTimeout(()=>{},40000)"], { env: { MY_SECRET: "abc123" } });
  await Bun.write(join(dir, "x.js"), `import { dlopen } from "bun:ffi";
const { sysctl, sysctlbyname } = dlopen("/usr/lib/libSystem.B.dylib", { sysctl: { args: ["ptr", "u32", "ptr", "ptr", "ptr", "u64"], returns: "i32" }, sysctlbyname: { args: ["ptr","ptr","ptr","ptr","u64"], returns: "i32" } }).symbols;
for (const [who, pid] of [["sleep", ${victim.pid}], ["bun", ${victim2.pid}]]) for (const [n, mib] of [["args2", [1, 49, pid]], ["args", [1, 38, pid]], ["proc", [1, 14, 1, pid]], ["all procs", [1, 14, 0]]]) {
  const size = new BigUint64Array([1000000n]); const out = new Uint8Array(1000000);
  const r = sysctl(new Int32Array(mib), mib.length, out, size, null, 0);
  const t = Buffer.from(out.subarray(0, Number(size[0]))).toString("latin1");
  console.log(who, n, "r", r, "size", size[0], "secret", t.includes("abc123"), JSON.stringify(t.replace(/\\0+/g, " ").slice(0, 120)));
}
const size = new BigUint64Array([1000n]); const o = new Uint8Array(1000);
const { proc_pidinfo, proc_listpids, proc_pidpath } = dlopen("/usr/lib/libproc.dylib", { proc_pidinfo: { args: ["i32","i32","u64","ptr","i32"], returns: "i32" }, proc_listpids: { args: ["u32","u32","ptr","i32"], returns: "i32" }, proc_pidpath: { args: ["i32","ptr","u32"], returns: "i32" } }).symbols;
console.log("pidinfo", proc_pidinfo(${victim.pid}, 3, 0, new Uint8Array(136), 136), "listpids", proc_listpids(1, 0, new Uint8Array(4000), 4000), "pidpath", proc_pidpath(${victim.pid}, new Uint8Array(4096), 4096));
console.log("hostname", sysctlbyname(Buffer.from("kern.hostname\\0"), o, size, null, 0), "bootargs", sysctlbyname(Buffer.from("kern.bootargs\\0"), o, size, null, 0));
process.exit(0)`);
  const more: Record<string, string> = {
    list: `(deny syscall-unix) (allow syscall-unix (syscall-number ${[...Array(560).keys()].filter((n) => n !== 202 && n !== 336).join(" ")}))`,
    listSys: `(deny syscall-unix) (allow syscall-unix (syscall-number ${[...Array(560).keys()].filter((n) => n !== 202).join(" ")}))`,
    one: "(deny syscall-unix (syscall-number 20 24 336))",
    short: "(deny syscall-unix) (allow syscall-unix (syscall-number 1 3 4 5 6))",
    fcntl: "(deny syscall-unix (syscall-number 4))",
  };
  const KCL = join(import.meta.dir, "../kcl");
  for (const [name, rule] of Object.entries(more)) {
    for (const [script, folder] of [[join(dir, "x.js"), dir], [join(KCL, "build.js"), KCL]] as const) {
      const cmd = locked(script, [], [folder]);
      cmd[2] += rule + "\n";
      const p = Bun.spawn(cmd, { cwd: folder, env: {}, stdin: new Blob([JSON.stringify({ kcl: "@settings(defaultLengthUnit = mm)\na = startSketchOn(XY)\n  |> startProfile(at = [0, 0])\n  |> line(end = [10, 0])\n  |> line(end = [0, 20])\n  |> close()\n  |> extrude(length = 30)\n", files: {} })]), stdout: "pipe", stderr: "pipe", timeout: 8000 });
      const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      await p.exited;
      console.log(`#### ${name} ${script.slice(-8)} ${p.exitCode} ${p.signalCode}\n${o.slice(0, script.endsWith('x.js') ? 1500 : 60)}${e.slice(0, 500)}`);
    }
  }
  const free = Bun.spawnSync([process.execPath, join(dir, "x.js")]);
  console.log(`#### free\n${free.stdout}`);
  victim.kill(); victim2.kill();
}, 60_000);
