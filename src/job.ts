// Does one job, and says at KoFEM OS how it ended. A job is data: KoFEM solves it (solve.ts), or KCL
// builds a part from it (build.ts). Both were installed with this runner.

import { build } from "./build.ts";
import { Over, Refused } from "./errors.ts";
import { patiently, type Job, type Server } from "./server.ts";
import { solve } from "./solve.ts";

/** Ends it at KoFEM OS too, whatever comes of it. Throws only when nobody was told.
 *  `whyOpen`: why nothing may be built here, or null. */
export async function doJob(job: Job, token: string, server: Server, say: (stage: string) => void, stopped: AbortSignal, whyOpen: string | null): Promise<string> {
  // It becomes part of an address.
  if (!/^[0-9a-f]{8}$/.test(job.id)) throw new Refused("KoFEM OS sent a job without a proper number");
  const at = server.job(job.id, token);
  let how: object & { error?: string };
  try {
    // Nobody should have given it one then.
    if (job.kind === "build" && whyOpen !== null) throw new Refused(`This runner builds no parts: ${whyOpen}`);
    how = await (job.kind === "build" ? build(job, at, stopped) : solve(job, at, say, stopped));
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
  return how.error ?? "done";
}
