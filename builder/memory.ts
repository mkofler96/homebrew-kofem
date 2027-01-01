// Gives a WebAssembly module a limit to its memory, which the browser then keeps: a program can ask
// for more, and is refused. https://webassembly.github.io/spec/core/binary/modules.html#memory-section

const PAGE = 65536;
const MEMORY = 5;

function read(bytes: Uint8Array, at: number): [value: number, next: number] {
  let value = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = bytes[at++]!;
    value += (byte & 127) * 2 ** shift;
    if (byte < 128) return [value, at];
  }
}
function written(value: number): number[] {
  const bytes = [];
  for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return [...bytes, value];
}

/** The same module, with at most `most` bytes of memory. */
export function limited(module: Uint8Array, most: number): Uint8Array {
  for (let at = 8; at < module.length; ) {
    const kind = module[at]!;
    const [size, start] = read(module, at + 1);
    if (kind === MEMORY) {
      const [count, first] = read(module, start);
      const [flags, next] = read(module, first);
      const [least] = read(module, next);
      // 0 and 1 are a memory of this thread alone, without and with a limit.
      if (count !== 1 || flags > 1) throw new Error("This module has its memory in another way");
      if (least * PAGE > most) throw new Error(`This module begins with ${least * PAGE} bytes of memory`);
      const section = [1, 1, ...written(least), ...written(Math.floor(most / PAGE))];
      return Buffer.concat([module.subarray(0, at), Uint8Array.from([MEMORY, ...written(section.length), ...section]), module.subarray(start + size)]);
    }
    at = start + size;
  }
  throw new Error("This module has no memory of its own");
}
