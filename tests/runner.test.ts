// The program as it is used, from its commands, against a stand-in for KoFEM OS.

import { expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { restsUntil } from "../src/limits.ts";
import { computer, inside, until } from "./computer.ts";
import { job, solve, STEP } from "./stand-in.ts";

test("the browser lets it in, with a key of its own of which only the public half leaves", async () => {
  const { cli, address, at, home } = computer();
  expect(await cli("status")).toMatchObject({ code: 0, text: expect.stringContaining("Not signed in") });
  expect((await cli("login", address, at.code)).text).toContain("may now work for you");
  expect(at.joined).toHaveLength(1);
  expect(Object.keys(at.joined[0]!.key).sort()).toEqual(["crv", "kty", "x"]);
  expect((await cli("status")).text).toContain(address);
  if (process.platform === "darwin") expect(readdirSync(home).filter((file) => file.startsWith("runner"))).toEqual([]);
  else expect(statSync(join(home, "runner.json")).mode & 0o777).toBe(0o600);
});

test("a wrong code, no code and an unsafe address are refused, and nothing is kept", async () => {
  const { cli, address } = computer();
  expect(await cli("login", address, "WRONG")).toMatchObject({ code: 1, text: expect.stringContaining("This code was used") });
  expect(await cli("login", address)).toMatchObject({ code: 1, text: expect.stringContaining("kofem-runner login <address> <code>") });
  expect(await cli("login")).toMatchObject({ code: 1 });
  expect(await cli("login", "http://os-runner.example.com", "X")).toMatchObject({ code: 1, text: "The address begins with https://" });
  expect((await cli("status")).text).toContain("Not signed in");
});

test("a KoFEM OS without a sign-in in front needs no browser", async () => {
  const { at, run } = await inside({ hasAccess: false });
  at.waiting.push(job("part"));
  run();
  await until(() => at.ends.length);
});

test("it does a job, and KoFEM gets the job's own fields and nothing of this computer", async () => {
  const { at, run, home } = await inside();
  at.waiting.push(job("part", { command: "rm -rf /", out: "/etc/passwd" }));
  run();
  await until(() => at.ends.length);
  const { answer } = at.ends[0]!;
  expect(answer.step).toBe(STEP);
  expect(answer.given.sort()).toEqual(["analysis", "bolts", "do", "faces", "materials", "name", "out", "step"]);
  expect(answer.env).not.toContain("SECRET_OF_THE_USER");
  expect(at.stages).toContain("Meshing");
  await until(() => !readdirSync(home).some((file) => file.startsWith("kofem-runner-")));
});

test("KoFEM gets the study of a solve, or the setup of one from before there were any", async () => {
  const { at, run } = await inside();
  at.waiting.push(solve("part", { springs: [] }), solve("part", { version: 1, study: undefined, materials: [], bolts: [], setup: {} }));
  run();
  await until(() => at.ends.length === 2);
  const files = ["analysis", "do", "name", "out", "step"];
  expect(at.ends.map(({ error }) => error ?? null)).toEqual([null, null]);
  expect(at.ends[0]!.answer.study).toBe("format: kofem-study");
  expect(at.ends[0]!.answer.given.sort()).toEqual([...files, "study"].sort());
  expect(at.ends[1]!.answer.given.sort()).toEqual([...files, "bolts", "materials", "setup"].sort());
});

test("a job of a version or kind it does not know is refused, and KoFEM gets nothing of it", async () => {
  const { at, run } = await inside();
  at.waiting.push(solve("part", { version: 3 }), job("part", { version: 2 }), solve("part", { study: undefined }), solve("part", { version: 1 }));
  run();
  await until(() => at.ends.length === 4);
  for (const { error } of at.ends) expect(error).toContain("brew upgrade kofem-runner");
});

test("a result comes in pieces, whole", async () => {
  const { at, run } = await inside();
  at.waiting.push(solve("part"));
  run();
  await until(() => at.ends.length);
  expect(at.brought.length).toBe(9_000_000);
  expect(at.ends[0]!.result).toEqual({ bytes: 9_000_000, sha256: new Bun.CryptoHasher("sha256").update(at.brought).digest("hex") });
});

test("a topology optimization brings its shape beside the result", async () => {
  const { at, run } = await inside();
  at.waiting.push(solve("part", { version: 1, kind: "optimize" }), solve("part"));
  run();
  await until(() => at.ends.length === 2);
  const [optimized, solved] = at.ends;
  expect(optimized!.answer).toMatchObject({ study: "format: kofem-study" });
  expect(optimized!.answer.given).toContain("shape");
  expect(optimized!.result.bytes).toBe(9_000_000);
  expect(new TextDecoder().decode(at.optimized)).toBe("solid of the part");
  expect(optimized!.shape).toEqual({ bytes: 17, sha256: new Bun.CryptoHasher("sha256").update(at.optimized).digest("hex") });
  expect(solved).not.toHaveProperty("shape");
  expect(solved!.answer.given).not.toContain("shape");
});

test("what goes wrong is said, and the next job is done", async () => {
  const { at, run } = await inside();
  at.waiting.push(job("crash"), job("refuse"), job("part", { step: { sha256: "0".repeat(64) } }), job("part", { kind: "fatigue" }), solve("large"), job("slow", { limits: { seconds: 0.5, bytes: 1e6 } }), job("part"));
  run();
  await until(() => at.ends.length === 7, 15);
  expect(at.ends.map(({ error }) => error ?? null)).toEqual([
    'KoFEM stopped while "Meshing": out of memory', "there is no body 4", "A file did not arrive as KoFEM OS has it", expect.stringContaining("brew upgrade"),
    "Its result is larger than 15 MB, which is the limit", expect.stringContaining("which is the limit"), null,
  ]);
}, 20_000);

test("a job number that is none goes nowhere", async () => {
  const { at, run } = await inside();
  at.waiting.push(job("part", { id: "../../join" }), job("part"));
  run();
  await until(() => at.ends.length);
  expect(at.ends).toHaveLength(1);
});

test("a job that was stopped ends here too", async () => {
  const { at, run, cli } = await inside();
  at.waiting.push(job("slow"));
  run();
  await until(() => at.stages.includes("Solving 1"));
  at.isOver = true;
  await until(async () => (await cli("status")).text.includes("Waiting for work"));
  at.isOver = false;
  at.waiting.push(job("part"));
  await until(() => at.ends.length);
});

test("the network may go, before a job and during one", async () => {
  const { at, run, cli } = await inside();
  at.isGone = true;
  run();
  await until(async () => (await cli("status")).text.includes("does not answer"));
  at.isGone = false;
  at.waiting.push(solve("large", { limits: { seconds: 60, bytes: 30_000_000 } }));
  await until(() => at.stages.includes("Meshing"));
  at.isGone = true;
  await Bun.sleep(4500);
  at.isGone = false;
  await until(() => at.ends.length, 12);
  expect(at.ends[0]!.result.bytes).toBe(20_000_000);
}, 40_000);

test("the sign-in is renewed by itself; when it ended, a person signs in again without a code", async () => {
  const { at, run, cli } = await inside();
  run();
  await until(() => at.asked);
  at.tokens.clear();
  at.waiting.push(job("part"));
  await until(() => at.ends.length);
  expect(at.renewed).toBeGreaterThan(0);

  at.tokens.clear();
  at.refresh = "ended";
  await until(async () => (await cli("status")).text.includes("Run: kofem-runner login"));
  expect((await cli("login")).text).toContain("Signed in again");
  at.waiting.push(job("part"));
  await until(() => at.ends.length === 2);
  expect(at.joined).toHaveLength(1);
}, 20_000);

test("paused, it takes nothing, also after a restart", async () => {
  const { at, run, cli } = await inside();
  const first = run();
  await until(() => at.asked);
  await cli("pause");
  await until(async () => (await cli("status")).text.includes("Paused"));
  first.program.kill();
  await first.program.exited;
  expect((await cli("status")).text).toContain("Not running, and paused");
  run();
  at.waiting.push(job("part"));
  await Bun.sleep(1500);
  expect(at.ends).toEqual([]);
  await cli("resume");
  await until(() => at.ends.length);
}, 20_000);

test("removed in KoFEM OS, it says so and asks no more", async () => {
  const { at, run, cli } = await inside();
  run();
  await until(() => at.asked);
  at.isRemoved = true;
  await until(async () => (await cli("status")).text.includes("was removed"));
  const { asked } = at;
  await Bun.sleep(1500);
  expect(at.asked).toBe(asked);
});

test("a simulation that takes more memory than its owner gives it is ended, and the next is done", async () => {
  const { at, run, cli } = await inside();
  expect((await cli("limit")).text).toBe("No limits.");
  expect((await cli("limit", "memory", "1")).text).toBe("Limits: at most 1 GB of memory.");
  at.waiting.push(job("heavy"), job("part"));
  run();
  await until(() => at.ends.length === 2, 12);
  expect(at.ends.map(({ error }) => error ?? null)).toEqual([expect.stringContaining("more than 1 GB of memory"), null]);
}, 15_000);

test("outside its hours it rests, and begins once they are changed", async () => {
  const { at, run, cli } = await inside();
  const hour = new Date().getHours();
  await cli("limit", "hours", `${(hour + 2) % 24}-${(hour + 3) % 24}`);
  at.waiting.push(job("part"));
  run();
  await until(async () => (await cli("status")).text.includes(`Rests until ${(hour + 2) % 24}:00`));
  expect(at.ends).toHaveLength(0);
  expect((await cli("limit", "hours", "off")).text).toBe("No limits.");
  await until(() => at.ends.length);
});

test("the hours may go past midnight, and what is no limit is refused and changes nothing", async () => {
  const at = (hours: number, minutes = 0) => new Date(2026, 5, 1, hours, minutes);
  const night = { hours: { from: 20 * 60 + 30, to: 7 * 60 } };
  expect([at(20, 29), at(20, 30), at(3), at(6, 59), at(7), at(12)].map((now) => restsUntil(night, now))).toEqual(["20:30", null, null, null, "20:30", "20:30"]);
  const day = { hours: { from: 8 * 60, to: 17 * 60 } };
  expect([at(7, 59), at(8), at(17)].map((now) => restsUntil(day, now))).toEqual(["8:00", null, "8:00"]);
  const { cli } = computer();
  await cli("limit", "hours", "20:30-24");
  for (const wrong of [["memory", "0.5"], ["memory", "much"], ["memory"], ["hours", "25-7"], ["hours", "7-7"], ["hours", "20"], ["disk", "5"]]) expect((await cli("limit", ...wrong)).code).toBe(1);
  expect((await cli("limit")).text).toBe("Limits: begins only between 20:30 and 0:00.");
});
