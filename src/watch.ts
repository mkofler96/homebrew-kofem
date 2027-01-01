// Watches a program that does a job: ends it when it takes too long or too much, when the job is
// over, or when this runner ends, and tells KoFEM OS meanwhile that it is still there.

import { constants, setPriority } from "node:os";
import { Over, Refused } from "./errors.ts";
import { memoryOf } from "./memory.ts";
import type { AtJob } from "./server.ts";

/** In milliseconds: how often it says that it is still there. After two minutes KoFEM OS gives it up. */
const ALIVE = 30_000;
/** How often it is seen how much it takes, of the disk and of memory. */
const SIZE = 250;

export interface Most {
  seconds: number;
  /** In bytes; undefined for as much as it wants. */
  memory: number | undefined;
  tooLong: string;
  tooHeavy: string;
  /** Anything else that is wrong by now. */
  check?: () => Error | null;
}

export function watch(program: Bun.Subprocess, at: AtJob, { seconds, memory, tooLong, tooHeavy, check }: Most, stopped: AbortSignal) {
  // Whoever sits at this computer comes first.
  setPriority(program.pid, constants.priority.PRIORITY_LOW);
  // A Mac that falls asleep would lose the job. This ends with the program.
  if (process.platform === "darwin") Bun.spawn(["/usr/bin/caffeinate", "-i", "-w", String(program.pid)], { stdio: ["ignore", "ignore", "ignore"] }).unref();

  let why: Error | null = null;
  const kill = (error: Error) => {
    why ??= error;
    program.kill("SIGKILL");
  };
  const stop = () => kill(new Error("The runner ends"));
  stopped.addEventListener("abort", stop);
  if (stopped.aborted) stop();
  /** The network may be gone for a while: the program goes on. */
  const tell = (stage?: string) => void at.stage(stage).catch((error: unknown) => error instanceof Over && kill(error));
  const alive = setInterval(tell, ALIVE);
  const late = setTimeout(() => kill(new Refused(tooLong)), seconds * 1000);
  const look = () => {
    if (memory !== undefined && memoryOf(program.pid) > memory) kill(new Refused(tooHeavy));
    const wrong = check?.();
    if (wrong) kill(wrong);
  };
  const size = setInterval(look, SIZE);
  return {
    tell,
    kill,
    /** Once it has ended: throws if it was ended here. */
    orThrow(): void {
      const wrong = check?.();
      if (wrong) why ??= wrong;
      if (why !== null) throw why;
    },
    end(): void {
      clearInterval(alive);
      clearInterval(size);
      clearTimeout(late);
      stopped.removeEventListener("abort", stop);
      program.kill("SIGKILL");
    },
  };
}
