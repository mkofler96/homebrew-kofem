// What stays on this computer: one entry in the keychain with all that lets this runner in, and a
// folder with what it is doing, for `status` and `pause`.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Kept {
  /** Where KoFEM OS answers runners. */
  address: string;
  /** Its name for this one, from joining. */
  id: string;
  name: string;
  /** The private key, which never leaves this computer. */
  key: JsonWebKey;
  /** The sign-in in front of KoFEM OS, if there is one. */
  access: Access | null;
}
export interface Access {
  client: string;
  tokens: string;
  refresh: string;
}

const isMac = process.platform === "darwin";
/** Set by the tests, so that they touch nobody's runner. */
const elsewhere = process.env.KOFEM_RUNNER_HOME;
export const isTried = elsewhere !== undefined;
const folder = elsewhere ?? join(homedir(), isMac ? "Library/Application Support/kofem-runner" : ".config/kofem-runner");
const entry = { service: elsewhere === undefined ? "kofem-runner" : `kofem-runner ${elsewhere}`, name: "runner" };
const at = (file: string) => join(folder, file);

export function write(file: string, text: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Whole or not at all, also when the power goes.
  writeFileSync(at(`${file}.new`), text, { mode: 0o600 });
  renameSync(at(`${file}.new`), at(file));
}
export const read = (file: string): string | null => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : null);

// Elsewhere than on a Mac there may be no keychain: a file only its owner can read.
export async function kept(): Promise<Kept | null> {
  const text = isMac ? await Bun.secrets.get(entry) : read("runner.json");
  return text === null ? null : (JSON.parse(text) as Kept);
}
export async function keep(what: Kept): Promise<void> {
  const text = JSON.stringify(what);
  if (isMac) await Bun.secrets.set({ ...entry, value: text });
  else write("runner.json", text);
}
export async function forget(): Promise<void> {
  if (isMac) await Bun.secrets.delete(entry);
  else rmSync(at("runner.json"), { force: true });
}

export const isPaused = (): boolean => existsSync(at("paused"));
export const pause = (): void => write("paused", "");
export const resume = (): void => rmSync(at("paused"), { force: true });

/** Why it builds no parts, for `status`; null if it does. */
export const cannotBuild = (why: string | null): void => (why === null ? rmSync(at("no-builds"), { force: true }) : write("no-builds", why));
export const whyNoBuilds = (): string | null => read("no-builds");

/** Says what this program does, for `status` in another. */
export const doing = (what: string): void => write("doing.json", JSON.stringify({ pid: process.pid, what }));
export const notRunning = (): void => rmSync(at("doing.json"), { force: true });
/** Null if it is not running. */
export function isDoing(): string | null {
  const text = read("doing.json");
  if (text === null) return null;
  const { pid, what } = JSON.parse(text) as { pid: number; what: string };
  try {
    process.kill(pid, 0);
    return what;
  } catch {
    return null;
  }
}
