// Stands in for KoFEM: does what the part's name says, and leaves what it was given.
export {};
const job = await Bun.file(process.argv[2]!).json();
const say = (what: object) => console.log(JSON.stringify(what));
say({ stage: "Meshing" });
if (job.name === "slow") for (let i = 0; i < 300; i++, await Bun.sleep(200)) say({ stage: `Solving ${i}` });
if (job.name === "heavy") {
  const held = new Uint8Array(1_300_000_000).fill(7);
  await Bun.sleep(6000);
  say({ stage: `Holds ${held.length}` });
}
if (job.name === "crash") {
  console.error("out of memory");
  process.exit(3);
}
if (job.name === "refuse") {
  say({ error: "there is no body 4" });
  process.exit(1);
}
if (job.do !== "solve" && job.do !== "optimize") say({ answer: { given: Object.keys(job), step: await Bun.file(job.step).text(), env: Object.keys(process.env) } });
else {
  await Bun.write(job.out, new Uint8Array(job.name === "large" ? 20_000_000 : 9_000_000).fill(7));
  if (job.name === "large") await Bun.sleep(3000);
  if (job.do === "optimize") await Bun.write(job.shape, "solid of the part");
  say({ answer: { solved: true, given: Object.keys(job), study: job.study } });
}
