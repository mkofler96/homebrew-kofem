// Builds one part from KCL, and ends. It runs in the lock of ../src/lock.ts, where it can read only
// the folder it is in: what to build comes on its input, and the shape leaves on its output. That is
// a line that says how many bytes of STEP and of STL follow, or what is wrong.
// KoFEM OS's page builds with the same engines and says the same of a mistake.

import { KclUtilities } from "zoo/kcl";
import startOpenCascade from "zoo/opencascade";
import { given } from "./runtime.ts";

/** The engines say on the output what they do. Only the shape belongs there. */
for (const how of ["log", "info", "warn", "error", "debug"] as const) console[how] = () => {};

const engine = async (name: string) => WebAssembly.compile(await Bun.file(`${import.meta.dir}/${name}.wasm`).bytes());

/** All there is for KCL to read. */
const only = (files: Record<string, string>) => ({
  readFile: async (path: string) => {
    if (!Object.hasOwn(files, path)) throw new Error(`There is no file ${path}`);
    return new TextEncoder().encode(files[path]);
  },
  exists: async (path: string) => Object.hasOwn(files, path),
  getAllFiles: async () => JSON.stringify(Object.keys(files)),
});

/** What KCL could not read comes with where in the engine that was. */
const plain = (message: string): string => message.replace(/^Failed to wait for promise from engine: JsValue\((?:Error: )?(.*)[\s\S]*$/, "$1");
/** All that is left to read of an engine that ended in the middle, as one does that gets no more memory. */
const ENDED = /unreachable|Aborted\(|out of memory|memory access out of bounds/i;
const GAVE_UP = "KCL gave up on this part. It may have needed more memory than the 1 to 2 GB a part gets: make it of fewer or simpler pieces";

/** KCL repeats what the author wrote, however long that is. */
const LONGEST = 4000;

/** `at` counts bytes. */
const lineOf = (kcl: string, at: number): number => new TextEncoder().encode(kcl).subarray(0, at).reduce((line, byte) => line + (byte === 10 ? 1 : 0), 1);

/** What is wrong when nobody said in which line: a name in KCL can have these words too. */
const ended = (failure: unknown): string => {
  const message = failure instanceof Error ? failure.message : String(failure);
  return ENDED.test(message) ? GAVE_UP : message;
};

async function build(kcl: string, files: Record<string, string>): Promise<Uint8Array[] | string> {
  const refused = ({ message, sourceRange: [at] }: { message: string; sourceRange: [number, number, number] }) => `Line ${lineOf(kcl, at)}: ${plain(message)}`;
  try {
    const [reader, opencascade] = await Promise.all([engine("kcl"), engine("opencascade")]);
    given.kcl = reader!;
    const zoo = new KclUtilities({
      mode: "offline", fileSystemManager: only(files),
      loadOcct: () => startOpenCascade({ instantiateWasm: (imports, done) => void WebAssembly.instantiate(opencascade!, imports).then(done) }),
    });
    const { program, errors } = await zoo.parseKcl(kcl);
    if (errors[0]) return refused(errors[0]);
    const { errors: wrong } = await zoo.executeProgram(program, "part.kcl");
    if (wrong[0]) return refused(wrong[0]);
    const [step] = await zoo.exportFromMemory({ type: "step" });
    const [model] = await zoo.exportFromMemory({ type: "stl", storage: "binary" });
    return step && model ? [step.contents, model.contents] : "This KCL makes no shape";
  } catch (failure) {
    const { msg, sourceRange } = failure as { msg?: string; sourceRange?: [number, number, number] };
    if (msg !== undefined && sourceRange && sourceRange[1] > 0) return refused({ message: msg, sourceRange });
    return ended(failure);
  }
}

async function tell(made: Uint8Array[] | string): Promise<never> {
  const said = typeof made === "string" ? { error: made.slice(0, LONGEST) } : { step: made[0]!.length, model: made[1]!.length };
  await Bun.write(Bun.stdout, new Blob([`${JSON.stringify(said)}\n`, ...(typeof made === "string" ? [] : (made as Uint8Array<ArrayBuffer>[]))]));
  process.exit(0);
}
/** An engine can also end where nobody waits for it, and what waits would do so for ever. */
for (const how of ["uncaughtException", "unhandledRejection"] as const) process.on(how, (failure: unknown) => void tell(ended(failure)));

const { kcl, files } = (await Bun.stdin.json()) as { kcl: string; files: Record<string, string> };
await tell(await build(kcl, files));
