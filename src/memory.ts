// How much memory a program takes, with all it started, in bytes. Seen from outside, as nothing on a
// Mac ends a program that takes too much.

import { dlopen } from "bun:ffi";
import { readFileSync } from "node:fs";

/** Of proc_pid_rusage's `rusage_info_v0`, in <sys/resource.h>: what Activity Monitor shows, with what the Mac has compressed or moved to the disk. */
const SIZE = 96;
const FOOTPRINT = 72;

const mac = process.platform === "darwin" ? dlopen("/usr/lib/libproc.dylib", { proc_pid_rusage: { args: ["i32", "i32", "ptr"], returns: "i32" } }) : null;

const read = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    // It has ended.
    return "";
  }
};
function onLinux(pid: number): number {
  const pages = Number(read(`/proc/${pid}/statm`).split(" ")[1] ?? 0);
  const started = read(`/proc/${pid}/task/${pid}/children`).split(" ").filter(Boolean).map(Number);
  return started.reduce((sum, each) => sum + onLinux(each), pages * 4096);
}

export function memoryOf(pid: number): number {
  if (!mac) return onLinux(pid);
  const info = new BigUint64Array(SIZE / 8);
  return mac.symbols.proc_pid_rusage(pid, 0, info) === 0 ? Number(info[FOOTPRINT / 8]) : 0;
}
