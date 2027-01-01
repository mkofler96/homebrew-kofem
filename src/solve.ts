// Does one job with KoFEM, in a folder that is gone afterwards. A job is data: this is the one
// place that starts a program, and it is always the KoFEM that was installed with this runner.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { constants, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { Over, Refused } from "./errors.ts";
import { limits } from "./limits.ts";
import type { Job, Server } from "./server.ts";

const KOFEM = process.env.KOFEM_HEADLESS ?? join(import.meta.dir, "../kofem/kofem.js");
/** In milliseconds: how often it says that it is still there. After two minutes KoFEM OS gives it up. */
const ALIVE = 30_000;
/** How often it is seen how much it takes, of the disk and of memory. */
const SIZE = 1000;
/** How long the network may be gone before what was solved is given up. */
const GONE = 10 * 60_000;
/** KoFEM OS takes 8 MB at once. */
const PIECE = 8 * 1024 ** 2;

/** What KoFEM gets of a job, one by one, so that nothing else it says does: null for one this
 *  runner does not know. A solve is of version 2 since it has a study file in place of a setup. */
function forKofem({ version, kind, solver, materials, bolts, faces, setup, study }: Job): object | null {
  if (solver !== "kofem") return null;
  if (kind === "solve" && version === 2) return study === undefined ? null : { study };
  if (version !== 1) return null;
  if (kind === "solve") return setup === undefined ? null : { materials, bolts, setup };
  return kind === "describe" || kind === "check" ? { materials, bolts, faces } : null;
}

const hashOf = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** Tries again while the network is gone, or KoFEM OS starts anew. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  const until = Date.now() + GONE;
  for (let wait = 1000; ; wait = Math.min(2 * wait, 30_000)) {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof Over || error instanceof Refused || Date.now() > until) throw error;
      await Bun.sleep(wait);
    }
  }
}

/** Ends it at KoFEM OS too, whatever comes of it. Throws only when nobody was told. */
export async function solve(job: Job, token: string, server: Server, say: (stage: string) => void, stopped: AbortSignal): Promise<string> {
  // It becomes part of an address.
  if (!/^[0-9a-f]{8}$/.test(job.id)) throw new Refused("KoFEM OS sent a job without a proper number");
  const at = server.job(job.id, token);
  const folder = await mkdtemp(join(tmpdir(), "kofem-runner-"));
  try {
    let how: { answer: Record<string, unknown>; result?: { sha256: string; bytes: number } } | { error: string };
    try {
      how = await run(job, at, folder, say, stopped);
    } catch (error) {
      if (error instanceof Over || stopped.aborted) throw error;
      how = { error: (error instanceof Error ? error.message : String(error)).slice(0, 4000) };
    }
    try {
      await patiently(() => at.end(how));
    } catch (error) {
      // Such as a result that is not there as a whole. The person who asked learns why.
      if (!(error instanceof Refused)) throw error;
      how = { error: error.message };
      await patiently(() => at.end(how));
    }
    return "error" in how ? how.error : "done";
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function run(job: Job, at: ReturnType<Server["job"]>, folder: string, say: (stage: string) => void, stopped: AbortSignal) {
  const given = forKofem(job);
  if (given === null) throw new Refused("This runner is too old for that. Update it with: brew upgrade kofem-runner");
  const files = { step: join(folder, "part.step"), analysis: join(folder, "analysis.vtu"), out: join(folder, "out.vtu") };
  for (const what of ["step", ...(job.kind === "check" ? (["analysis"] as const) : [])] as const) {
    const bytes = await patiently(() => at.file(what));
    if (hashOf(bytes) !== job[what]?.sha256) throw new Refused("A file did not arrive as KoFEM OS has it");
    await Bun.write(files[what], bytes);
  }
  const { kind, item } = job;
  const asked = join(folder, "job.json");
  await Bun.write(asked, JSON.stringify({ do: kind, name: item.name, ...files, ...given }));

  const kofem = Bun.spawn([process.execPath, KOFEM, asked], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], env: { TMPDIR: folder } });
  // Whoever sits at this computer comes first.
  setPriority(kofem.pid, constants.priority.PRIORITY_LOW);
  // A Mac that falls asleep would lose the job. This ends with KoFEM.
  if (process.platform === "darwin") Bun.spawn(["/usr/bin/caffeinate", "-i", "-w", String(kofem.pid)], { stdio: ["ignore", "ignore", "ignore"] }).unref();

  let end: Error | null = null;
  const kill = (error: Error) => {
    end ??= error;
    kofem.kill("SIGKILL");
  };
  const stop = () => kill(new Error("The runner ends"));
  stopped.addEventListener("abort", stop);
  if (stopped.aborted) stop();
  /** The network may be gone for a while: KoFEM goes on. */
  const tell = (stage?: string) => void at.stage(stage).catch((error: unknown) => error instanceof Over && kill(error));
  const alive = setInterval(tell, ALIVE);
  const late = setTimeout(() => kill(new Refused(`It took longer than ${Math.round(job.limits.seconds / 60)} minutes, which is the limit`)), job.limits.seconds * 1000);
  const isLarge = () => existsSync(files.out) && Bun.file(files.out).size > job.limits.bytes && kill(new Refused(`Its result is larger than ${Math.round(job.limits.bytes / 1e6)} MB, which is the limit`));
  const large = setInterval(isLarge, SIZE);
  const { memory } = limits();
  const heavy = memory === undefined ? undefined : setInterval(() => {
    // Of the process, in kB. Nothing, once it has ended.
    const taken = Number(Bun.spawnSync(["/bin/ps", "-o", "rss=", "-p", String(kofem.pid)]).stdout.toString());
    if (taken * 1024 > memory * 1e9) kill(new Refused(`It took more than ${memory} GB of memory, which is the limit on this computer. Larger elements (maxSize), or order 1, take less`));
  }, SIZE);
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
          tell(stage);
        }
        if (said.answer) ({ answer } = said);
        if (said.error !== undefined) return { error: said.error.slice(0, 4000) };
      }
    }
    await kofem.exited;
    isLarge();
    if (end !== null) throw end;
    if (answer === null) throw new Error(`KoFEM stopped while "${stage}": ${(await log).trim().slice(-1000)}`);
    if (kind !== "solve" || answer.solved !== true) return { answer };
    return { answer, result: await bring(files.out, at) };
  } finally {
    clearInterval(alive);
    clearInterval(large);
    clearInterval(heavy);
    clearTimeout(late);
    stopped.removeEventListener("abort", stop);
    kofem.kill("SIGKILL");
  }
}

async function bring(file: string, at: ReturnType<Server["job"]>): Promise<{ sha256: string; bytes: number }> {
  const result = Bun.file(file);
  const hash = new Bun.CryptoHasher("sha256");
  for (let from = 0; from < result.size; from += PIECE) {
    const piece = result.slice(from, from + PIECE);
    hash.update(await piece.bytes());
    await patiently(() => at.piece(from, piece));
  }
  return { sha256: hash.digest("hex"), bytes: result.size };
}
