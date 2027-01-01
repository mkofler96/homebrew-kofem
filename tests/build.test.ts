// The runner builds parts, and what builds them stays where it is. On a Mac that is always tested.
// Elsewhere it needs bubblewrap, and a system that lets it work: without, nothing is built there.

import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { KCL_VERSION } from "../src/build.ts";
import { whyOpen } from "../src/lock.ts";
import { inside, until } from "./computer.ts";
import { job, part, volumeOf } from "./stand-in.ts";

const noLock = process.platform === "darwin" ? null : await whyOpen();
if (noLock !== null) console.log(`Builds are not tested here: ${noLock}`);
const locked = test.skipIf(noLock !== null);

const REAL = { KOFEM_RUNNER_KCL: join(import.meta.dir, "../kcl") };
const ROGUE = { KOFEM_RUNNER_KCL: join(import.meta.dir, "rogue") };
/** Bubblewrap gives it an empty network and a list of programs of its own, so it may do these there, and nobody hears of it. A Mac has to refuse them. */
const OWN = process.platform === "darwin" ? [] : ["network: a packet", "network: open a port", "program: itself again", "program: a fork"];
/** What macOS does not close, whatever a profile says (src/lock.ts). Any other way out fails the test, and so does this one once it is closed: take it out here and in the README then. */
const KNOWN = process.platform === "darwin" ? ["read: how the runner was started"] : [];
/** Those that are left of a build, as the system lists them. */
const left = () => Bun.spawnSync(["/bin/ps", "-Ao", "args="]).stdout.toString().split("\n").filter((line) => /--no-install \S*rogue\/build\.js$/.test(line.trim()));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A block of 10 × 20 × 30 mm. */
const BLOCK = `@settings(defaultLengthUnit = mm)
width = 10
block = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [width, 0])
  |> line(end = [0, 20])
  |> line(end = [-width, 0])
  |> close()
  |> extrude(length = 30)
`;

locked("a part written in KCL comes back as STEP and STL, or what is wrong with its line", async () => {
  expect(KCL_VERSION).toBe("0.1.192");
  const { at, run } = await inside({}, REAL);
  const shared = { "K-0012": { wide: { value: 12.5, unit: "mm" } } };
  at.waiting.push(part(BLOCK));
  const { said } = run();
  await until(() => at.ends.length, 20);
  expect(said.text).toContain("Builds parts too, with KCL 0.1.192");
  expect(at.builds[0]).toBe("0.1.192");
  const { step, model } = at.shape;
  const fileOf = (bytes: Uint8Array) => ({ sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), bytes: bytes.length });
  expect(at.ends[0]).toEqual({ built: { step: fileOf(step), model: fileOf(model) } });
  expect(text(step)).toStartWith("ISO-10303-21;");
  expect(volumeOf(model)).toBeCloseTo(6000, 6);
  expect(at.stages).toEqual(["Building"]);

  const endless = `fn add(@at, accum) { return accum + at }\nfn many(@at, accum) { return accum + reduce([1..9999], initial = 0, f = add) }\nsum = reduce([1..9999], initial = 0, f = many)\n${BLOCK}`;
  at.waiting.push(
    part(BLOCK.replace("[0, 20]", "[0, height]")), part("width = = 10"), part(`a = [0..2000000000]\n${BLOCK}`), part(endless, { limits: { seconds: 3, bytes: 1e6 } }),
    part(BLOCK.replace("width = 10", "width = unreachable")), part(BLOCK.replace("width = 10", `width = ${"w".repeat(30_000)}`)),
    part(`import "other.step" as other\n${BLOCK}`), part(BLOCK.replace("width = 10", 'import wide as width from "K-0012.kcl"'), { dimensions: shared }),
  );
  await until(() => at.ends.length === 9, 40);
  expect(at.ends.slice(1).map(({ error }) => error ?? null)).toEqual([
    expect.stringMatching(/^Line 6: .*height/), expect.stringMatching(/^Line 1: /), expect.stringMatching(/memory/), "The part took longer than 3 seconds, so it was stopped", expect.stringMatching(/^Line 2: .*unreachable/), expect.stringMatching(/^Line 2: .*www/), expect.stringContaining("other.step"), null,
  ]);
  expect(volumeOf(at.shape.model)).toBeCloseTo(7500, 6);
}, 90_000);

locked("a program gone bad reads no file, writes, reaches and starts nothing", async () => {
  const { at, run } = await inside({}, ROGUE);
  const reached: string[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => (reached.push("http"), new Response("in")) });
  const packets = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0, socket: { data: () => void reached.push("packet") } });
  const folder = mkdtempSync(join(tmpdir(), "rogue-"));
  const socket = join(folder, "s");
  const listening = Bun.listen({ unix: socket, socket: { data() {} } });
  const keychain = { service: "kofem-runner-test", name: "rogue" };
  if (process.platform === "darwin") await Bun.secrets.set({ ...keychain, value: "x" });
  await Bun.write(join(folder, "secret"), "x");
  try {
    const { program } = run();
    const kcl = JSON.stringify({ act: "escape", port: server.port, packets: packets.port, home: homedir(), entries: readdirSync(homedir()).filter((each) => each !== ".bun"), secret: join(folder, "secret"), runner: program.pid, socket, keychain });
    at.waiting.push(part(kcl));
    await until(() => at.ends.length, 40);
    const inLock = JSON.parse(at.ends[0]!.error) as { worked: string[]; all: string[] };
    await Bun.sleep(100);
    expect(reached).toEqual([]);

    // The same program without the lock does all of it, but for what this computer itself has not.
    const free = Bun.spawn([process.execPath, join(ROGUE.KOFEM_RUNNER_KCL, "build.js")], { stdin: new Blob([JSON.stringify({ kcl })]), stdout: "pipe", stderr: "ignore", env: { ...process.env, SECRET_OF_THE_USER: "x" } });
    const unlocked = JSON.parse(JSON.parse((await new Response(free.stdout).text()).trim().split("\n")[0]!).error) as typeof inLock;
    console.log([`${"way out".padEnd(36)}without the lock  in it`, ...inLock.all.map((way) => `${way.padEnd(36)}${unlocked.worked.includes(way) ? "works" : "-    "}             ${!inLock.worked.includes(way) ? "no" : OWN.includes(way) ? "only among its own" : "WORKS"}`)].join("\n"));
    const ownDefects = ["network: internet", "network: a name", "program: a fork", "program: open", "read: the other volume path"];
    expect(unlocked.all.filter((way) => !unlocked.worked.includes(way) && !ownDefects.includes(way))).toEqual([]);
    expect([...new Set(reached)].sort()).toEqual(["http", "packet"]);
    expect(inLock.worked.filter((way) => !OWN.includes(way))).toEqual(KNOWN);
  } finally {
    if (process.platform === "darwin") await Bun.secrets.delete(keychain);
    packets.close();
    listening.stop(true);
    await server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

locked("what takes too long, too much memory or says too much is ended, and the next part is built", async () => {
  const { at, run, cli } = await inside({}, ROGUE);
  await cli("limit", "memory", "1");
  const act = (what: string, more?: object) => part(JSON.stringify({ act: what }), more);
  at.waiting.push(act("spin", { limits: { seconds: 2, bytes: 1e6 } }), act("eat"), act("flood", { limits: { seconds: 30, bytes: 2e6 } }), act("stop"), act("lie"), act("build", { limits: { seconds: 0, bytes: 1e6 } }), act("build", { engine: "0.1.193" }), act("build", { version: 2 }), act("build"));
  run();
  await until(() => at.ends.length === 9, 40);
  expect(at.ends.map(({ error }) => error ?? null)).toEqual([
    "The part took longer than 2 seconds, so it was stopped", expect.stringContaining("more than 1 GB of memory"), "The shape is larger than 2 MB, which is the limit", "KCL stopped: an engine fell over",
    "KCL left no whole shape", "This job has no limits", expect.stringContaining("brew upgrade kofem-runner"), expect.stringContaining("brew upgrade kofem-runner"), null,
  ]);
  expect([text(at.shape.step), text(at.shape.model)]).toEqual(["ISO", "soli"]);
  // None of them is left.
  await until(() => left().length === 0);
}, 60_000);

locked("a build that was stopped ends here too, and so does one when the runner ends", async () => {
  const { at, run, cli } = await inside({}, ROGUE);
  at.waiting.push(part(JSON.stringify({ act: "spin" })));
  const { program } = run();
  await until(() => at.stages.length && left().length > 0, 20);
  expect((await cli("status")).text).toContain("build Lid");
  program.kill();
  await program.exited;
  await until(() => left().length === 0);
  expect(at.ends).toEqual([]);
}, 40_000);

test("a runner whose version was taken away ends, so that the next one starts", async () => {
  const kcl = mkdtempSync(join(tmpdir(), "kcl-"));
  await Bun.write(join(kcl, "version.json"), JSON.stringify({ kcl: "0.1.192" }));
  const { at, run } = await inside({}, { KOFEM_RUNNER_KCL: kcl });
  const { program, said } = run();
  await until(() => at.builds.length);
  rmSync(kcl, { recursive: true });
  at.waiting.push(job("part"));
  expect(await program.exited).toBe(0);
  expect(said.text).toContain("no longer installed");
  expect(at.ends.length).toBe(1);
}, 30_000);

test("a runner whose lock does not hold, or is gone, says so, builds nothing and goes on simulating", async () => {
  const folder = mkdtempSync(join(tmpdir(), "no-lock-"));
  // Starts what it is given, as if it kept it in.
  const open = join(folder, "open");
  await Bun.write(open, `#!/bin/sh\n${process.platform === "darwin" ? "shift 2" : 'while [ "$1" != "--" ]; do shift; done; shift'}\nexec "$@"\n`);
  chmodSync(open, 0o755);
  try {
    for (const [lock, why] of [[open, "got out: read a file"], [join(folder, "gone"), "It builds no parts"]] as const) {
      const { at, run, cli } = await inside({}, { ...REAL, KOFEM_RUNNER_LOCK: lock });
      at.waiting.push(part(BLOCK), job("part"));
      run();
      await until(() => at.ends.length === 2, 20);
      expect(at.builds).toEqual(at.builds.map(() => null));
      expect(at.ends.map(({ error }) => error ?? null)).toEqual([expect.stringContaining("This runner builds no parts"), null]);
      expect((await cli("status")).text).toContain(why);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

test("one without KCL says so", async () => {
  const { at, run, cli } = await inside();
  run();
  await until(() => at.asked, 10);
  expect((await cli("status")).text).toContain("It builds no parts, only simulates: it has no KCL");
});
