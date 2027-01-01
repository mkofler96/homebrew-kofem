// The little that build.ts uses of the packages setup.ts fetches.

declare module "zoo/kcl" {
  interface Issue {
    message: string;
    /** From and to, in bytes, and of which file. */
    sourceRange: [number, number, number];
  }
  export class KclUtilities {
    constructor(options: {
      mode: "offline";
      fileSystemManager: { readFile(path: string): Promise<Uint8Array>; exists(path: string): Promise<boolean>; getAllFiles(path: string): Promise<string> };
      loadOcct(): Promise<unknown>;
    });
    parseKcl(kcl: string): Promise<{ program: unknown; errors: Issue[] }>;
    executeProgram(program: unknown, path: string): Promise<{ errors: Issue[] }>;
    exportFromMemory(as: { type: "step" } | { type: "stl"; storage: "binary" }): Promise<{ contents: Uint8Array<ArrayBuffer> }[]>;
  }
}

declare module "zoo/opencascade" {
  export default function start(options: {
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): void;
  }): Promise<unknown>;
}
