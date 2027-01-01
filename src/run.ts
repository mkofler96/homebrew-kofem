// Waits for work and does it, one job after the other, until it is told to end.

import { existsSync } from "node:fs";
import { isHere, KCL_VERSION } from "./build.ts";
import { Over, Removed, SignedOut } from "./errors.ts";
import { doJob } from "./job.ts";
import { cannotBuild, doing, isPaused, keep, kept, notRunning } from "./kept.ts";
import { limits, restsUntil } from "./limits.ts";
import { whyOpen } from "./lock.ts";
import { serverOf, type Server } from "./server.ts";
import { VERSION } from "./version.ts";

/** In milliseconds. */
const LOOKS = 1000;
const LONGEST = 60_000;

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

export async function run(): Promise<void> {
  const ends = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => ends.abort());
  let now = "";
  const say = (what: string) => {
    if (what === now) return;
    now = what;
    doing(what);
    log(what);
  };
  /** Until `isOver`, or this program ends. */
  const until = async (isOver: () => boolean | Promise<boolean>) => {
    while (!ends.signal.aborted && !(await isOver())) await Bun.sleep(LOOKS);
  };

  // Once: a new macOS, which could change that, starts this program anew.
  const open = KCL_VERSION === null ? "it has no KCL" : await whyOpen();
  cannotBuild(open);
  log(open === null ? `Builds parts too, with KCL ${KCL_VERSION}` : `Builds no parts, only simulates: ${open}`);

  let mine: string | null = null;
  let server: Server | null = null;
  let wait = LOOKS;
  while (!ends.signal.aborted) {
    // launchd starts the version that took its place.
    if (!isHere() || !existsSync(process.execPath)) {
      log("This version is no longer installed, so it ends");
      break;
    }
    if (isPaused()) {
      say("Paused");
      await until(() => !isPaused());
      continue;
    }
    const from = restsUntil(limits());
    if (from !== null) {
      say(`Rests until ${from}`);
      await until(() => isPaused() || restsUntil(limits()) !== from);
      continue;
    }
    // Somebody may have signed in again, or to another KoFEM OS.
    const me = await kept();
    if (me === null) {
      say("Not signed in. Run: kofem-runner login");
      await until(async () => (await kept()) !== null);
      continue;
    }
    if (server === null || mine !== JSON.stringify(me)) {
      server = serverOf(me, async (access) => {
        // Not over a sign-in that was made meanwhile.
        if (JSON.stringify(await kept()) === mine) await keep({ ...me, access });
        mine = JSON.stringify({ ...me, access });
      });
      mine = JSON.stringify(me);
    }
    // Pausing and the hours count at once, not after the next job.
    const paused = new AbortController();
    const looks = setInterval(() => (isPaused() || restsUntil(limits()) !== null) && paused.abort(), LOOKS);
    try {
      if (wait === LOOKS) say("Waiting for work");
      const next = await server.work(VERSION.kofem, open === null ? KCL_VERSION : null, AbortSignal.any([ends.signal, paused.signal])).finally(() => clearInterval(looks));
      wait = LOOKS;
      say("Waiting for work");
      if (next === null) continue;
      const { job, token } = next;
      const name = `${job.kind} ${job.item.name}`;
      say(name);
      log(`${name}: ${await doJob(job, token, server, (stage) => say(`${name}: ${stage}`), ends.signal, open)}`);
    } catch (error) {
      if (ends.signal.aborted) break;
      if (paused.signal.aborted) continue;
      if (error instanceof Over) {
        log(error.message);
        continue;
      }
      if (error instanceof SignedOut || error instanceof Removed) {
        say(error instanceof Removed ? error.message : `${error.message}. Run: kofem-runner login`);
        const old = mine;
        await until(async () => JSON.stringify(await kept()) !== old);
        continue;
      }
      // The network is gone, the Mac slept, or KoFEM OS starts anew.
      say(`KoFEM OS does not answer: ${error instanceof Error ? error.message : String(error)}`);
      const again = Date.now() + wait;
      await until(() => Date.now() > again);
      wait = Math.min(2 * wait, LONGEST);
    }
  }
  notRunning();
}
