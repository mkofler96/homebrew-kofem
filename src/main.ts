// kofem-runner: KoFEM on this computer, for the simulations and parts of a KoFEM OS.

import { hostname } from "node:os";
import { isAsked, signIn } from "./access.ts";
import { Refused, SignedOut } from "./errors.ts";
import { forget, isDoing, isPaused, isTried, keep, kept, pause, resume, whyNoBuilds } from "./kept.ts";
import { limit, limits, told } from "./limits.ts";
import { run } from "./run.ts";
import { newKey, serverOf } from "./server.ts";
import { VERSION } from "./version.ts";

const HELP = `kofem-runner ${VERSION.runner}, with KoFEM ${VERSION.kofem}

  login <address> <code>  let this computer in; both are under People and agents in KoFEM OS
  login                   sign in again
  status                  what it is doing
  pause, resume           take no new work, or again
  limit                   what it may take of this computer: limit memory 6, limit hours 20-7
  logout                  forget KoFEM OS here
  run                     do what there is to do, until it is stopped

To have it run always: brew services start kofem-runner`;

function show(url: string): void {
  console.log(`Sign in in the browser. If it does not open:\n\n  ${url}\n`);
  if (isTried) return;
  try {
    Bun.spawn([process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
  } catch {
    // There is none; the address is above.
  }
}

function addressOf(text: string): string {
  const url = URL.parse(text);
  if (!url || (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname))) throw new Refused("The address begins with https://");
  return url.origin;
}

async function login(to: string | undefined, code: string | undefined): Promise<void> {
  const before = await kept();
  if (to === undefined ? before === null : code === undefined) throw new Refused("Give the address and the code that KoFEM OS shows under People and agents, Add a runner:\n\n  kofem-runner login <address> <code>");
  const address = to === undefined ? before!.address : addressOf(to);
  const name = before?.name ?? hostname().replace(/\.local$/, "");
  const isIn = isAsked(await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(30_000) })) ? await signIn(address, name, show) : null;
  const access = isIn && { client: isIn.client, tokens: isIn.tokens, refresh: isIn.refresh };
  if (to === undefined) {
    await keep({ ...before!, access });
    console.log("Signed in again.");
    return;
  }
  // A new one each time: KoFEM OS wants a key of its own for each runner.
  const me = { address, name, key: await newKey(), access };
  let now = access;
  const id = await serverOf({ ...me, id: null }, async (renewed) => void (now = renewed), isIn?.token).join(code!, VERSION.kofem);
  await keep({ ...me, access: now, id });
  console.log(`${name} may now work for you.${isDoing() === null ? " Start it with: brew services start kofem-runner" : ""}`);
}

async function status(): Promise<void> {
  const me = await kept();
  console.log(me === null ? "Not signed in." : `${me.name}, for ${me.address}`);
  console.log(isDoing() ?? `Not running${isPaused() ? ", and paused" : ""}. Start it with: brew services start kofem-runner`);
  const why = whyNoBuilds();
  if (isDoing() !== null && why !== null) console.log(`It builds no parts, only simulates: ${why}`);
  console.log(told(limits()));
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, () => unknown> = {
  login: () => login(rest[0], rest[1]),
  logout: async () => {
    await forget();
    console.log("Forgotten here. Remove it in KoFEM OS too, under People and agents.");
  },
  status,
  pause: () => (pause(), console.log("Paused. What it is doing now is still finished.")),
  resume: () => (resume(), console.log("Takes work again.")),
  limit: () => (limit(rest[0], rest[1]), console.log(told(limits()))),
  run,
  "--version": () => console.log(`${VERSION.runner} (KoFEM ${VERSION.kofem})`),
};
const known = command !== undefined && Object.hasOwn(commands, command) ? commands[command] : undefined;
if (!known) {
  console.log(HELP);
  process.exit(command === undefined || command === "help" || command === "--help" ? 0 : 1);
}
try {
  await known();
  process.exit(0);
} catch (error) {
  console.error(error instanceof Refused || error instanceof SignedOut ? error.message : error);
  process.exit(1);
}
