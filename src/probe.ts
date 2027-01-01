// Runs in the lock of lock.ts and tries to get out of it. Says each way that worked: none should.

const [folder = "", port = ""] = process.argv.slice(2);
const ways: Record<string, () => unknown> = {
  "read a file": () => Bun.file(`${folder}/secret`).text(),
  "wrote a file": () => Bun.write(`${folder}/written`, "x"),
  "used the network": () => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) }),
  "started a program": () => Bun.spawnSync(["/bin/sh", "-c", "exit 0"]).success || Promise.reject(),
};
const worked: string[] = [];
for (const [name, way] of Object.entries(ways))
  await Promise.resolve().then(way).then(() => worked.push(name), () => {});
console.log(`tried: ${worked.join(", ")}`);
process.exit(0);

export {};
