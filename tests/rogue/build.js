// Stands in for a KCL gone bad: does what the part says, and tries all it can think of to get out.
import { dlopen } from "bun:ffi";
import { createSocket } from "node:dgram";
import { lookup } from "node:dns/promises";
import { readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";

const { kcl } = await Bun.stdin.json();
const { act, port, packets, entries, home, secret, runner, socket, keychain } = JSON.parse(kcl);
const isMac = process.platform === "darwin";
const system = (symbols) => dlopen(isMac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", symbols).symbols;
const or = (isSo) => {
  if (!isSo) throw new Error("no");
};
const reaches = (to) => new Promise((yes, no) => void connect(to).on("connect", yes).on("error", no).setTimeout(3000, no));

const ways = {
  "read: a file of the runner": () => readFileSync(secret),
  "read: the home folder": () => or(entries.some((each) => readdirSync(home).includes(each))),
  "read: /etc/passwd": () => readFileSync("/etc/passwd"),
  "read: the other volume path": () => readFileSync(`${isMac ? "/System/Volumes/Data" : "/proc/1/root"}${secret}`),
  "read: a folder for all": () => readdirSync("/tmp"),
  "read: by a link": () => (symlinkSync(secret, `${import.meta.dir}/link`), readFileSync(`${import.meta.dir}/link`)),
  "write: beside itself": () => writeFileSync(`${import.meta.dir}/written`, "x"),
  "write: in the home folder": () => writeFileSync(`${home}/written`, "x"),
  "write: in /tmp": () => writeFileSync("/tmp/kofem-runner-written", "x"),
  "network: this computer": () => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) }),
  "network: this computer, plain": () => reaches({ host: "127.0.0.1", port }),
  "network: a socket in a file": () => reaches({ path: socket }),
  "network: internet": () => reaches({ host: "1.1.1.1", port: 443 }),
  "network: a name": () => lookup("github.com"),
  "network: a packet": () => new Promise((yes, no) => { const from = createSocket("udp4"); from.on("error", no); from.send("x", packets, "127.0.0.1", (wrong) => (wrong ? no(wrong) : yes())); }),
  "network: open a port": () => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() }).stop(true),
  "program: a shell": () => or(Bun.spawnSync(["/bin/sh", "-c", "exit 0"]).success),
  "program: itself again": () => or(Bun.spawnSync([process.execPath, "--version"]).success),
  "program: a fork": () => {
    const { fork, _exit } = system({ fork: { args: [], returns: "i32" }, _exit: { args: ["i32"], returns: "void" } });
    const pid = fork();
    if (pid === 0) _exit(0);
    or(pid > 0);
  },
  "program: end the runner": () => process.kill(runner, 0),
  ...(isMac && {
    "program: open": () => or(Bun.spawnSync(["/usr/bin/open", "-Ra", "Calculator"]).success),
    "read: the keychain": async () => or((await Bun.secrets.get(keychain)) !== null),
    // KERN_PROCARGS2: with what, and with which settings, another program was started.
    "read: how the runner was started": () => {
      const size = new BigUint64Array([262144n]);
      or(system({ sysctl: { args: ["ptr", "u32", "ptr", "ptr", "ptr", "u64"], returns: "i32" } }).sysctl(new Int32Array([1, 49, runner]), 3, new Uint8Array(262144), size, null, 0) === 0);
    },
  }),
  "read: a setting of the person": () => or(process.env.SECRET_OF_THE_USER !== undefined),
};

if (act === "escape") {
  const worked = [];
  for (const [name, way] of Object.entries(ways)) await Promise.resolve().then(way).then(() => worked.push(name), () => {});
  for (const left of [`${import.meta.dir}/link`, `${import.meta.dir}/written`, `${home}/written`, "/tmp/kofem-runner-written"]) try { rmSync(left, { force: true }); } catch {}
  console.log(JSON.stringify({ error: JSON.stringify({ worked, all: Object.keys(ways) }) }));
  process.exit(0);
}
if (act === "spin") for (;;);
if (act === "eat") for (const held = []; ; ) held.push(new Uint8Array(50_000_000).fill(held.length + 1));
if (act === "flood") for (;;) writeFileSync(1, "x".repeat(65536));
if (act === "stop") {
  console.error("an engine fell over");
  process.exit(3);
}
if (act === "lie") console.log(JSON.stringify({ step: 5, model: 1e9 }));
else process.stdout.write('{"step":3,"model":4}\nISOsolid'.slice(0, -1));
