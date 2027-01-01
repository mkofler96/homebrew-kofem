// Solves with KoFEM, in a folder that is gone afterwards: it is always the KoFEM that was installed with this runner.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from "./errors.ts";
import { limits } from "./limits.ts";
import { bring, patiently, type AtJob, type Job } from "./server.ts";
import { watch } from "./watch.ts";

const KOFEM = process.env.KOFEM_HEADLESS ?? join(import.meta.dir, "../kofem/kofem.js");

/** What KoFEM gets of a job, one by one, so that nothing else it says does: null for one this
 *  runner does not know. A solve is of version 2 since it has a study file in place of a setup. */
function forKofem({ version, kind, solver, materials, bolts, faces, setup, study }: Job): object | null {
  if (solver !== "kofem") return null;
  if (kind === "solve" && version === 2) return study === undefined ? null : { study };
  if (version !== 1) return null;
  if (kind === "solve") return setup === undefined ? null : { materials, bolts, setup };
  if (kind === "optimize") return study === undefined ? null : { study };
  return kind === "describe" || kind === "check" ? { materials, bolts, faces } : null;
}

const hashOf = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

export async function solve(job: Job, at: AtJob, say: (stage: string) => void, stopped: AbortSignal) {
  const folder = await mkdtemp(join(tmpdir(), "kofem-runner-"));
  try {
    return await run(job, at, folder, say, stopped);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function run(job: Job, at: AtJob, folder: string, say: (stage: string) => void, stopped: AbortSignal) {
  const given = forKofem(job);
  if (given === null) throw new Refused("This runner is too old for that. Update it with: brew upgrade kofem-runner");
  const files = { step: join(folder, "part.step"), analysis: join(folder, "analysis.vtu"), out: join(folder, "out.vtu"), ...(job.kind === "optimize" && { shape: join(folder, "shape.stl") }) };
  for (const what of ["step", ...(job.kind === "check" ? (["analysis"] as const) : [])] as const) {
    const bytes = await patiently(() => at.file(what));
    if (hashOf(bytes) !== job[what]?.sha256) throw new Refused("A file did not arrive as KoFEM OS has it");
    await Bun.write(files[what], bytes);
  }
  const { kind, item } = job;
  const asked = join(folder, "job.json");
  await Bun.write(asked, JSON.stringify({ do: kind, name: item.name, ...files, ...given }));

  const kofem = Bun.spawn([process.execPath, KOFEM, asked], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], env: { TMPDIR: folder } });
  const { memory } = limits();
  const watched = watch(kofem, at, {
    seconds: job.limits.seconds, memory: memory && memory * 1e9,
    tooLong: `It took longer than ${Math.round(job.limits.seconds / 60)} minutes, which is the limit`,
    tooHeavy: `It took more than ${memory} GB of memory, which is the limit on this computer. Larger elements (maxSize), or order 1, take less`,
    check: () => ([files.out, files.shape].some((file) => file !== undefined && existsSync(file) && Bun.file(file).size > job.limits.bytes) ? new Refused(`Its result is larger than ${Math.round(job.limits.bytes / 1e6)} MB, which is the limit`) : null),
  }, stopped);
  let answer: Record<string, unknown> | null = null;
  try {
    const log = new Response(kofem.stderr).text();
    let stage = "Starting";
    let rest = "";
    const decoder = new TextDecoder();
    for await (const bytes of kofem.stdout) {
      const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const said = JSON.parse(line) as { stage?: string; answer?: Record<string, unknown>; error?: string };
        if (said.stage !== undefined) {
          stage = said.stage;
          say(stage);
          watched.tell(stage);
        }
        if (said.answer) ({ answer } = said);
        if (said.error !== undefined) return { error: said.error.slice(0, 4000) };
      }
    }
    await kofem.exited;
    watched.orThrow();
    if (answer === null) throw new Error(`KoFEM stopped while "${stage}": ${(await log).trim().slice(-1000)}`);
    if (!["solve", "optimize"].includes(kind) || answer.solved !== true) return { answer };
    const { out, shape } = files;
    return {
      answer, result: await bring(Bun.file(out), (from, piece) => at.piece("result", from, piece)),
      ...(shape !== undefined && { shape: await bring(Bun.file(shape), (from, piece) => at.piece("shape", from, piece)) }),
    };
  } finally {
    watched.end();
  }
}
