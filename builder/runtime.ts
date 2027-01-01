// What @taucad/zoo takes from Tau's app, in place of that app.

/** The engine that reads KCL, which build.ts compiles. */
export const given: { kcl: WebAssembly.Module | null } = { kcl: null };

export async function compileWasmStreaming(): Promise<WebAssembly.Module> {
  if (!given.kcl) throw new Error("KCL did not get its engine");
  return given.kcl;
}

/** Its log. */
export class Topic {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}
}

/** For pictures of a part, of which none are made here. */
export const kittyCadBoundaryRepresentationExtension = "KITTYCAD_boundary_representation";
export const cadEdgeOverlayMaterialDefaults = {};
