// Temporary: is the App Sandbox an other lock?
import { test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
test.skipIf(process.platform !== "darwin")("app sandbox", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "app-")));
  const sh = (...cmd: string[]) => { const r = Bun.spawnSync(cmd, { timeout: 20000 }); return `${r.exitCode ?? r.signalCode} ${(r.stdout.toString() + r.stderr.toString()).trim().slice(0, 500)}`; };
  await Bun.write(join(dir, "secret"), "x");
  await Bun.write(join(homedir(), "secret-of-home"), "x");
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("in") });
  const other = Bun.spawn(["/bin/sleep", "60"], { env: { MY_SECRET: "abc123" } });
  const make = async (name: string, sandboxed: boolean) => {
    const app = join(dir, `${name}.app/Contents`);
    mkdirSync(join(app, "MacOS"), { recursive: true });
    cpSync(process.execPath, join(app, "MacOS/builder"));
    cpSync(join(import.meta.dir, "../kcl"), join(app, "Resources/kcl"), { recursive: true });
    await Bun.write(join(app, "Info.plist"), `<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.kofem.tried.${name}</string><key>CFBundleExecutable</key><string>builder</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>`);
    await Bun.write(join(app, "Resources/x.js"), `
const { dlopen } = require("bun:ffi"); const fs = require("fs");
const t = (n, f) => { let r; try { r = f(); } catch (e) { r = "no: " + String(e.message ?? e).slice(0, 90); } console.log("  " + n + ": " + r); };
const { sysctl, proc_pidpath, proc_listpids } = dlopen("libSystem.B.dylib", { sysctl: { args: ["ptr","u32","ptr","ptr","ptr","u64"], returns: "i32" }, proc_pidpath: { args: ["i32","ptr","u32"], returns: "i32" }, proc_listpids: { args: ["u32","u32","ptr","i32"], returns: "i32" } }).symbols;
t("PROCARGS2 of another", () => { const o = new Uint8Array(262144), s = new BigUint64Array([262144n]); const r = sysctl(new Int32Array([1, 49, ${other.pid}]), 3, o, s, null, 0); return r + " secret " + Buffer.from(o).includes("abc123"); });
t("list of programs", () => proc_listpids(1, 0, new Uint8Array(65536), 65536));
t("file of the user", () => fs.readFileSync(${JSON.stringify(join(homedir(), "secret-of-home"))}, "utf8"));
t("file in tmp", () => fs.readFileSync(${JSON.stringify(join(dir, "secret"))}, "utf8"));
t("home folder", () => fs.readdirSync(${JSON.stringify(homedir())}).length);
t("/etc/passwd", () => fs.readFileSync("/etc/passwd", "utf8").length);
t("/Applications", () => fs.readdirSync("/Applications").length);
t("write /tmp", () => fs.writeFileSync("/tmp/out-${name}", "x"));
t("write own home", () => { fs.writeFileSync(require("os").homedir() + "/x", "x"); return require("os").homedir(); });
t("a shell", () => { const r = Bun.spawnSync(["/bin/sh", "-c", "echo ran; cat /etc/passwd | wc -l"]); return r.exitCode + " " + r.stdout; });
t("kill", () => process.kill(${other.pid}, 0));
try { console.log("  this computer: " + await (await fetch("http://127.0.0.1:${server.port}")).text()); } catch (e) { console.log("  this computer: no: " + e.message); }
process.exit(0);`);
    const ent = join(dir, `${name}.plist`);
    await Bun.write(ent, `<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>${sandboxed ? "<key>com.apple.security.app-sandbox</key><true/>" : ""}<key>com.apple.security.cs.allow-jit</key><true/></dict></plist>`);
    console.log(`#### ${name} sign`, sh("/usr/bin/codesign", "-f", "-s", "-", "--entitlements", ent, join(dir, `${name}.app`)));
    return join(app, "MacOS/builder");
  };
  const input = JSON.stringify({ kcl: "@settings(defaultLengthUnit = mm)\nb = startSketchOn(XY)\n  |> startProfile(at = [0, 0])\n  |> line(end = [10, 0])\n  |> line(end = [0, 20])\n  |> line(end = [-10, 0])\n  |> close()\n  |> extrude(length = 30)\n", files: {} });
  for (const [name, on] of [["free", false], ["boxed", true]] as const) {
    const program = await make(name, on);
    for (const script of ["x.js", "kcl/build.js"]) {
      const began = Date.now();
      const p = Bun.spawn([program, "--no-install", join(program, "../../Resources", script)], { cwd: join(program, "../../Resources"), env: {}, stdio: [new Blob([input]), "pipe", "pipe"], timeout: 25000 });
      const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); await p.exited;
      console.log(`#### ${name} ${script} ${p.exitCode} ${p.signalCode} ${Date.now() - began} ms\n${o.slice(0, script === "x.js" ? 2500 : 60)}\n${e.slice(0, 600)}`);
    }
  }
  console.log("#### container", existsSync(join(homedir(), "Library/Containers/org.kofem.tried.boxed")));
  console.log("#### log", sh("/bin/sh", "-c", "log show --last 1m --style compact --predicate 'process == \"secinitd\" OR eventMessage CONTAINS \"org.kofem.tried\"' | tail -15 | cut -c1-300"));
  other.kill(); await server.stop(true);
}, 120_000);
