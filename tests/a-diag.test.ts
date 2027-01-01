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
console.log("hostname", sysctlbyname(Buffer.from("kern.hostname\\0"), o, size, null, 0), "bootargs", sysctlbyname(Buffer.from("kern.bootargs\\0"), o, size, null, 0));
process.exit(0)`);
  const more: Record<string, string> = {
    none: "", name: '(deny sysctl-read (sysctl-name "kern.procargs2"))', prefix: '(deny sysctl-read (sysctl-name-prefix "kern.proc"))', regex: '(deny sysctl-read (sysctl-name-regex #"^kern.proc"))', info: "(deny process-info*)", others: "(deny process-info* (target others))", nosysctl: "(deny sysctl-read)", sysctlall: "(deny sysctl*)",
  };
  for (const [name, rule] of Object.entries(more)) {
    const cmd = locked(join(dir, "x.js"), [], [dir]);
    cmd[2] += rule + "\n";
    const p = Bun.spawn(cmd, { cwd: dir, env: {}, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 8000 });
    console.log(`#### ${name}\n${await new Response(p.stdout).text()}${(await new Response(p.stderr).text()).slice(0, 300)}`);
  }
  const free = Bun.spawnSync([process.execPath, join(dir, "x.js")]);
  console.log(`#### free\n${free.stdout}`);
  victim.kill(); victim2.kill();
}, 60_000);
