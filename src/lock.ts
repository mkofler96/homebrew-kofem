// Keeps a program from everything but the files it is given to read: no internet and no other program
// on this computer, no other file, nothing written and nothing started. The system holds it to
// that, from outside. What builds a part needs no more, as it gets and gives all else by its input and output.
//
// On a Mac that is sandbox-exec, which is part of macOS. Apple calls it deprecated, and has no other
// for a program that is not an app. So nothing is taken for granted: `holds` tries the lock, and a
// runner whose lock does not hold builds nothing.
//
// One thing stays open there: the system call `sysctl` tells any program of a person with what
// arguments and environment their other programs were started (KERN_PROCARGS2), and which those
// are. Tried on macOS 15.8: no rule on `sysctl-read`, `process-info*` or `syscall-unix` stops it. KCL has no
// way to make a system call, so it takes an engine that was broken into.

import { existsSync, realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Another one is only for the tests, of a lock that does not hold. */
const LOCK = process.env.KOFEM_RUNNER_LOCK ?? (process.platform === "darwin" ? "/usr/bin/sandbox-exec" : "bwrap");
const BUN = realpathSync(process.execPath);

const text = (path: string) => JSON.stringify(path);
/** All folders that `path` is in, which a program looks at on its way there. */
const above = (path: string): string[] => (path === "/" ? [] : [dirname(path), ...above(dirname(path))]);

/** What is not named is denied. https://reverse.put.as/wp-content/uploads/2011/09/Apple-Sandbox-Guide-v1.0.pdf */
const profile = (folders: string[]): string => `(version 1)
(deny default)
(allow process-exec (literal ${text(BUN)}))
(allow file-read* (literal "/") (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Cryptexes") (subpath "/System/Volumes/Preboot/Cryptexes")
  (subpath "/usr/share/icu") (subpath "/private/var/db/timezone") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") ${[BUN, ...folders].map((each) => `(subpath ${text(each)})`).join(" ")})
(allow file-read-metadata ${[...new Set([BUN, ...folders].flatMap(above))].map((folder) => `(literal ${text(folder)})`).join(" ")})
(allow sysctl-read (sysctl-name-prefix "hw.") (sysctl-name-prefix "machdep.cpu.") (sysctl-name "kern.argmax") (sysctl-name "kern.osversion") (sysctl-name "kern.osrelease")
  (sysctl-name "kern.osproductversion") (sysctl-name "kern.ostype") (sysctl-name "kern.version") (sysctl-name "vm.loadavg"))
`;

/** Elsewhere than on a Mac, where this program is only tried: https://github.com/containers/bubblewrap */
function inBubblewrap(folders: string[]): string[] {
  const system = ["/usr", "/lib", "/lib64"].filter((each) => existsSync(each));
  return [
    LOCK, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--cap-drop", "ALL", "--proc", "/proc", "--dev", "/dev",
    ...[...system, BUN, ...folders].flatMap((each) => ["--ro-bind", each, each]), "--remount-ro", "/", "--",
  ];
}

/** The command that runs a script of Bun's in the lock. It can read `folders`, one of which the script is in. */
export function locked(script: string, args: string[], folders: string[]): string[] {
  const real = folders.map((each) => realpathSync(each));
  const how = process.platform === "darwin" ? [LOCK, "-p", profile(real)] : inBubblewrap(real);
  return [...how, BUN, "--no-install", realpathSync(script), ...args];
}

/** Why the lock cannot be relied on, or null if it holds: a program in it tries each way out. */
export async function whyOpen(): Promise<string | null> {
  const folder = await mkdtemp(join(tmpdir(), "kofem-runner-"));
  let isReached = false;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => ((isReached = true), new Response("in")) });
  try {
    const secret = join(folder, "secret");
    await Bun.write(secret, "x");
    const probe = join(import.meta.dir, "probe.ts");
    const tried = Bun.spawn(locked(probe, [folder, String(server.port)], [import.meta.dir]), { cwd: dirname(probe), env: {}, stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 });
    const [said, wrong] = await Promise.all([new Response(tried.stdout).text(), new Response(tried.stderr).text(), tried.exited]);
    const out = said.trim();
    if (!out.startsWith("tried:")) return `a program does not start in it (${wrong.trim().split("\n").at(-1)?.slice(0, 200) || `exit ${tried.exitCode ?? tried.signalCode}`})`;
    const ways = [out.slice("tried:".length).trim(), isReached && "reached this computer", existsSync(join(folder, "written")) && "wrote"].filter(Boolean);
    return ways.length === 0 ? null : `a program in it got out: ${ways.join(", ")}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await server.stop(true);
    await rm(folder, { recursive: true, force: true });
  }
}
