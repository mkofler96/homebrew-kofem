// bun tests/solves.ts <kofem-runner> <part.step>: an installed runner, with the real KoFEM, solves
// a cantilever of 1000 mm for the stand-in: held at x = 0, 10 kN down at the other end. Then it builds
// a part from KCL.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { job, part as partOf, standIn, volumeOf } from "./stand-in.ts";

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
  return how.answer ?? how.built;
}
try {
  const steel = { name: "Steel", young: 210_000, poisson: 0.3, density: 7.85e-9 };
  const more = { step: { sha256: new Bun.CryptoHasher("sha256").update(step).digest("hex") }, materials: [steel], limits: { seconds: 80, bytes: 1e9 } };
  const { study } = await answerTo(job("Cantilever", more));
  // As an agent does: what the begun study has, and after it where it is held and loaded.
  const id = () => crypto.randomUUID();
  const on = (x: number) => `[{ at: { value: [${x}, 50, 50], unit: mm } }]`;
  const zero = "{ value: 0, unit: mm }";
  const added = `
regions:
  - { id: ${id()}, name: Wall, faces: ${on(0)} }
  - { id: ${id()}, name: End, faces: ${on(1000)} }
supports:
  - { id: ${id()}, name: Clamp, region: Wall, displacement: { x: ${zero}, y: ${zero}, z: ${zero} } }
loads:
  - { id: ${id()}, name: Tip, region: End, force: { value: [0, -10000, 0], unit: N } }
`;
  const sized = study.replace(/maxSize: .*/, "maxSize: { value: 25, unit: mm }");
  const { mesh, results } = await answerTo(job("Cantilever", { ...more, version: 2, kind: "solve", materials: undefined, bolts: undefined, faces: undefined, study: sized + added }));
  const down = results.movement.loads[0].moved[1];
  console.log(`${mesh.elements} elements, ${at.brought.length} bytes, the end moved ${down} mm`);
  // F l³ / 3 E I for its section of 100 × 100 mm, and what shear adds.
  if (Math.abs(down + 1.92) > 0.03) throw new Error("That is not what a cantilever does");

  const began = Date.now();
  const block = `@settings(defaultLengthUnit = mm)
block = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [10, 0])
  |> line(end = [0, 20])
  |> line(end = [-10, 0])
  |> close()
  |> extrude(length = 30)
`;
  await answerTo(partOf(block));
  console.log(`A block of 10 × 20 × 30 mm is ${volumeOf(at.shape.model)} mm³, ${at.shape.step.length} bytes of STEP, built in ${Date.now() - began} ms`);
  if (Math.abs(volumeOf(at.shape.model) - 6000) > 0.001) throw new Error("That is not its volume");
} finally {
  runner.kill();
  await runner.exited;
  await start("logout").exited;
  await stop();
}
process.exit(0);
