// What this computer gives KoFEM at most, as its owner set it with `kofem-runner limit`.

import { Refused } from "./errors.ts";
import { read, write } from "./kept.ts";

export interface Limits {
  /** In GB. */
  memory?: number;
  /** In minutes after midnight, on this computer's clock. It may go past midnight. */
  hours?: { from: number; to: number };
}

const FILE = "limits.json";
const USE = `  kofem-runner limit memory 6      at most 6 GB for a simulation
  kofem-runner limit hours 20-7    begin simulations only between 20:00 and 7:00
  kofem-runner limit memory off    as much as it needs, and the same for hours`;

export const limits = (): Limits => JSON.parse(read(FILE) ?? "{}") as Limits;

const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
const HOURS = /^(\d{1,2})(?::(\d\d))?-(\d{1,2})(?::(\d\d))?$/;

function hoursOf(text: string): NonNullable<Limits["hours"]> {
  const [, ...said] = HOURS.exec(text) ?? [];
  const [fromHour = NaN, fromMinute = 0, toHour = NaN, toMinute = 0] = said.map((each) => (each === undefined ? undefined : Number(each)));
  const [from, to] = [60 * fromHour + fromMinute, (60 * toHour + toMinute) % (24 * 60)];
  if (!(fromHour < 24 && fromMinute < 60 && toMinute < 60 && 60 * toHour + toMinute <= 24 * 60) || from === to) throw new Refused(`Say the hours as 20-7 or 20:30-7:15:\n\n${USE}`);
  return { from, to };
}

function memoryOf(text: string): number {
  const memory = Number(/^(\d+(?:\.\d+)?)(?:\s?GB)?$/i.exec(text)?.[1]);
  // KoFEM alone, before it has read a part, takes a quarter of that.
  if (!(memory >= 1)) throw new Refused(`Say the memory in GB, at least 1:\n\n${USE}`);
  return memory;
}

/** Without a value it changes nothing. */
export function limit(what: string | undefined, value: string | undefined): void {
  if (what === undefined) return;
  if ((what !== "memory" && what !== "hours") || value === undefined) throw new Refused(USE);
  const { [what]: _, ...others } = limits();
  write(FILE, JSON.stringify(value === "off" ? others : { ...others, [what]: what === "memory" ? memoryOf(value) : hoursOf(value) }));
}

export function told({ memory, hours }: Limits): string {
  const said = [memory !== undefined && `at most ${memory} GB of memory`, hours && `begins only between ${clock(hours.from)} and ${clock(hours.to)}`].filter(Boolean);
  return said.length === 0 ? "No limits." : `Limits: ${said.join(", ")}.`;
}

/** When it may begin again; null if it may now. */
export function restsUntil({ hours }: Limits, now = new Date()): string | null {
  if (!hours) return null;
  const at = 60 * now.getHours() + now.getMinutes();
  const { from, to } = hours;
  const isIn = from < to ? at >= from && at < to : at >= from || at < to;
  return isIn ? null : clock(from);
}
