// Makes what builds a part from KCL, into ../kcl: bun builder/setup.ts
// From five packages in fixed versions, the ones KoFEM OS's page is made from, so that a part comes
// out the same in both. They are fetched here because @taucad/zoo asks for all of Tau's app.

import { $ } from "bun";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { limited } from "./memory.ts";

const KCL = "0.1.192";
/** What each engine gets at most for one part, in bytes: as in the page. */
const MOST = { kcl: 1024 ** 3, opencascade: 2 * 1024 ** 3 };

/** With the checksums npm has for them. */
const FROM: { name: string; version: string; licence: string; sha512: string; source: string }[] = [
  { name: "@taucad/zoo", version: "0.1.0-beta.10", licence: "Apache-2.0", source: "https://github.com/taucad/tau", sha512: "jzTNvKuBhHZsdreERMx3ynMPLwiCSsPjkWVM14FWYCVDmHYSxzxgUYvoSB5Cf2EmVKWfVRl2i2Ne/DYX3AFc4Q==" },
  { name: "@taucad/kcl-wasm-lib", version: KCL, licence: "MIT", source: "https://github.com/taucad/modeling-app", sha512: "ju18AEQT7m7wfE0b/beBCmQGAiLHJRLvWve4M4URUrCh3bdjcYv5fCcacKTjGm2RyPOqokq2XN7o+/EmYNQ4cA==" },
  { name: "@taucad/geometry-core", version: "0.1.0-beta.10", licence: "Apache-2.0", source: "https://github.com/taucad/tau", sha512: "gxqGY+9FDgUCOIQ9AMrr27mtLIPW1YfgTSpKI67ZVR6g8BAA4i+6P5t1HdTplgadtFNEpSRr65Ky6GpWLwldiQ==" },
  { name: "@msgpack/msgpack", version: "3.1.3", licence: "ISC", source: "https://github.com/msgpack/msgpack-javascript", sha512: "47XIizs9XZXvuJgoaJUIE2lFoID8ugvc0jzSHP+Ptfk8nTbnR8g788wv48N03Kx0UkAv559HWRQ3yzOgzlRNUA==" },
  { name: "deepmerge", version: "4.3.1", licence: "MIT", source: "https://github.com/TehShrike/deepmerge", sha512: "3sUqbMEc77XqpdNO7FRyRog+eW3ph+GYCbj+rK+uYyRMuwsVy0rMiVtPn+QJlKFvWP/1PYpapqYn0Me2knFn+A==" },
];

const root = join(import.meta.dir, "..");
const PACKAGES = join(root, "dist/packages/node_modules");
for (const { name, version, sha512 } of FROM) {
  const folder = join(PACKAGES, name);
  const has = existsSync(folder) && ((await Bun.file(join(folder, "package.json")).json()) as { version: string }).version;
  if (has === version) continue;
  const work = `${folder}.new`;
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const archive = join(work, "package.tgz");
  await $`curl -fsSL --retry 5 --retry-all-errors -o ${archive} ${`https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`}`;
  if (new Bun.CryptoHasher("sha512").update(await Bun.file(archive).bytes()).digest("base64") !== sha512) throw new Error(`This is not the ${name} ${version} expected here`);
  await $`tar -xzf ${archive} -C ${work} --strip-components=1`;
  await rm(archive);
  await rm(folder, { recursive: true, force: true });
  await rename(work, folder);
}

const zoo = join(PACKAGES, "@taucad/zoo/dist");
/** Inner files of the package, so another version can lack them. */
const INNER: Record<string, string> = { "zoo/kcl": join(zoo, "kcl-utils.mjs"), "zoo/opencascade": join(zoo, "offline/wasm/libcascade_kcl.js") };
/** Where the package looks for its engine. build.ts hands it over instead. */
const LOOKS = "new URL(import.meta.resolve(`@taucad/kcl-wasm-lib/kcl.wasm`)).href";

const made = join(root, "kcl");
const work = `${made}.new`;
await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
const { outputs } = await Bun.build({
  entrypoints: [join(import.meta.dir, "build.ts")],
  outdir: work, target: "browser", minify: true,
  plugins: [{
    name: "kcl",
    setup(build) {
      build.onResolve({ filter: /^zoo\// }, ({ path }) => ({ path: INNER[path] ?? path }));
      build.onResolve({ filter: /^@taucad\/runtime\// }, () => ({ path: join(import.meta.dir, "runtime.ts") }));
      build.onLoad({ filter: /\/kcl-utils\.mjs$/ }, async ({ path }) => {
        const text = await Bun.file(path).text();
        if (!text.includes(LOOKS)) throw new Error("@taucad/zoo loads its engine in another way now");
        return { contents: text.replace(LOOKS, '""'), loader: "js" };
      });
    },
  }],
});
if (outputs.length !== 1) throw new Error("The builder has to be one file");
for (const [from, to, most] of [
  [join(PACKAGES, "@taucad/kcl-wasm-lib/kcl_wasm_lib_bg.wasm"), "kcl.wasm", MOST.kcl],
  [join(zoo, "offline/wasm/libcascade_kcl.wasm"), "opencascade.wasm", MOST.opencascade],
] as const)
  await Bun.write(join(work, to), limited(await Bun.file(from).bytes(), most));

const licences = ["What builds a part from KCL is made from these. Their licences follow.\nTwo things were changed: @taucad/zoo no longer looks for its engine by itself, and both engines have a limit to their memory.\n"];
for (const { name, version, licence, source } of FROM) {
  const folder = join(PACKAGES, name);
  const file = (await readdir(folder)).find((each) => /^licen[cs]e/i.test(each));
  if (!file) throw new Error(`${name} has no licence`);
  licences.push(`==== ${name} ${version}, ${licence}, ${source}\n`, await Bun.file(join(folder, file)).text());
}
licences.push(
  "==== Open CASCADE Technology, LGPL-2.1 with an exception, https://github.com/Open-Cascade-SAS/OCCT\nIt is opencascade.wasm, a file of its own that can be replaced. @taucad/zoo has how it was compiled.\n",
  ...(await Promise.all(["LICENSE.OCCT", "LICENSE.OCCT-Exception"].map((file) => Bun.file(join(zoo, "offline/wasm", file)).text()))),
);
await Bun.write(join(work, "licences.txt"), licences.join("\n"));
await Bun.write(join(work, "version.json"), JSON.stringify({ kcl: KCL }));
await rm(made, { recursive: true, force: true });
await rename(work, made);
console.log(`KCL ${KCL} is in ${made}`);
