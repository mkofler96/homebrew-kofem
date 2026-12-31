// bun tests/solves.ts <kofem-runner> <part.step>: an installed runner, with the real KoFEM, solves
// a cantilever of 1000 mm for the stand-in: held at x = 0, 10 kN down at the other end.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { job, standIn } from "./stand-in.ts";

const [program = "", part = ""] = process.argv.slice(2);
const step = await Bun.file(part).text();
const { at, address, stop } = standIn({ hasAccess: false, step });
const env = { ...process.env, KOFEM_RUNNER_HOME: mkdtempSync(join(tmpdir(), "solves-")) };
const start = (...args: string[]) => Bun.spawn([program, ...args], { env, stdio: ["ignore", "inherit", "inherit"] });
if ((await start("login", address, at.code).exited) !== 0) throw new Error("It did not get in");
const runner = start("run");

async function answerTo(asked: object): Promise<any> {
  const before = at.ends.length;
  at.waiting.push(asked);
  for (const end = Date.now() + 90_000; at.ends.length === before; await Bun.sleep(100)) if (Date.now() > end) throw new Error("No answer");
  const how = at.ends.at(-1)!;
  if (how.error) throw new Error(how.error);
  return how.answer;
}
try {
  const steel = { name: "Steel", young: 210_000, poisson: 0.3, density: 7.85e-9 };
  const more = { step: { sha256: new Bun.CryptoHasher("sha256").update(step).digest("hex") }, materials: [steel], limits: { seconds: 80, bytes: 1e9 } };
  const { faces } = await answerTo(job("Cantilever", more));
  const face = (x: number): number => faces.find(({ from, to }: { from: number[]; to: number[] }) => from[0] === x && to[0] === x).face;
  const setup = {
    suppressed: [], apart: [], maxSize: 25, minSize: null, order: 2,
    supports: [{ name: "Clamp", faces: [face(0)], directions: ["x", "y", "z"] }], loads: [{ name: "Tip", faces: [face(1000)], force: [0, -10_000, 0] }],
  };
  const { mesh, results } = await answerTo(job("Cantilever", { ...more, kind: "solve", faces: undefined, setup }));
  const down = results.movement.loads[0].moved[1];
  console.log(`${mesh.elements} elements, ${at.brought.length} bytes, the end moved ${down} mm`);
  // F l³ / 3 E I for its section of 100 × 100 mm, and what shear adds.
  if (Math.abs(down + 1.92) > 0.03) throw new Error("That is not what a cantilever does");
} finally {
  runner.kill();
  await runner.exited;
  await start("logout").exited;
  await stop();
}
process.exit(0);
