// Builds a part from KCL. KCL can only draw, but what runs it is a large program of somebody else's.
// So it runs in the lock of lock.ts, and its time and memory are seen from outside.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "./errors.ts";
import { limits } from "./limits.ts";
import { locked } from "./lock.ts";
import { bring, type AtJob, type Brought, type Job } from "./server.ts";
import { watch } from "./watch.ts";

/** What builder/setup.ts made. */
const KCL = process.env.KOFEM_RUNNER_KCL ?? join(import.meta.dir, "../kcl");
const version = join(KCL, "version.json");
/** Of the KCL in this runner; null without one. */
export const KCL_VERSION = existsSync(version) ? (JSON.parse(readFileSync(version, "utf8")) as { kcl: string }).kcl : null;
/** Is it still there? Homebrew deletes the version that runs when it installs the next. */
export const isHere = (): boolean => KCL_VERSION === null || existsSync(version);
/** What no server can raise: in seconds, and in bytes. */
const MOST = { seconds: 180, bytes: 64 * 1024 ** 2 };
/** In GB. Its two engines get 3 of them at most, and hold themselves to that. */
const MOST_MEMORY = 4;
/** Of its first line, which says what follows, in bytes. */
const MOST_SAID = 20_000;

const dimension = ({ value, unit }: { value: number; unit: string | null }) => `${value}${unit ?? ""}`;
/** What KCL can import: a file for each assembly, as KoFEM OS's page has it. */
const filesOf = (dimensions: NonNullable<Job["dimensions"]>): Record<string, string> =>
  Object.fromEntries(Object.entries(dimensions).map(([assembly, all]) => [`${assembly}.kcl`, Object.entries(all).map(([name, each]) => `export ${name} = ${dimension(each)}\n`).join("")]));

/** What it put out: no more than `most` bytes are ever held. */
async function outputOf(from: ReadableStream<Uint8Array>, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  for await (const piece of from) {
    size += piece.length;
    if (size > most) return null;
    pieces.push(piece);
  }
  return Buffer.concat(pieces);
}

export async function build({ version, solver, kcl, engine, dimensions, limits: asked }: Job, at: AtJob, stopped: AbortSignal): Promise<{ built: { step: Brought; model: Brought } } | { error: string }> {
  if (version !== 1 || solver !== "kcl" || engine !== KCL_VERSION || kcl === undefined || dimensions === undefined) throw new Refused("This runner has another KCL than KoFEM OS. Update it with: brew upgrade kofem-runner");
  const most = { seconds: Math.min(asked.seconds, MOST.seconds), bytes: Math.min(asked.bytes, MOST.bytes) };
  if (!(most.seconds > 0 && most.bytes > 0)) throw new Refused("This job has no limits");
  const memory = Math.min(MOST_MEMORY, limits().memory ?? MOST_MEMORY);
  const input = new Blob([JSON.stringify({ kcl, files: filesOf(dimensions) })]);
  const builder = Bun.spawn(locked(join(KCL, "build.js"), [], [KCL]), { cwd: KCL, env: {}, stdio: [input, "pipe", "pipe"] });
  const watched = watch(builder, at, {
    seconds: most.seconds, memory: memory * 1e9,
    tooLong: `The part took longer than ${Math.round(most.seconds)} seconds, so it was stopped`,
    tooHeavy: `The part took more than ${memory} GB of memory, so it was stopped: make it of fewer or simpler pieces`,
  }, stopped);
  try {
    watched.tell("Building");
    const log = outputOf(builder.stderr, 1e6);
    const output = await outputOf(builder.stdout, most.bytes + MOST_SAID);
    if (output === null) watched.kill(new Refused(`The shape is larger than ${Math.round(most.bytes / 1e6)} MB, which is the limit`));
    await builder.exited;
    watched.orThrow();
    const line = output!.subarray(0, MOST_SAID).indexOf(10);
    if (line < 0) throw new Error(`KCL stopped: ${new TextDecoder().decode((await log) ?? new Uint8Array()).trim().slice(-1000) || `it ended with ${builder.exitCode ?? builder.signalCode}`}`);
    const said = JSON.parse(new TextDecoder().decode(output!.subarray(0, line))) as { error?: unknown; step?: unknown; model?: unknown };
    if (said.error !== undefined) return { error: String(said.error).slice(0, 4000) };
    const shape = output!.subarray(line + 1);
    const step = Number(said.step);
    if (!Number.isSafeInteger(step) || step < 0 || step + Number(said.model) !== shape.length) throw new Error("KCL left no whole shape");
    return {
      built: {
        step: await bring(new Blob([shape.subarray(0, step)]), (from, piece) => at.piece("step", from, piece)),
        model: await bring(new Blob([shape.subarray(step)]), (from, piece) => at.piece("model", from, piece)),
      },
    };
  } finally {
    watched.end();
  }
}
