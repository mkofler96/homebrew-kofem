// Stands in for KoFEM OS as runners see it, and for Cloudflare Access in front of it.

import { randomUUID } from "node:crypto";

const hashOf = (what: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(what).digest("hex");
const json = (value: object, status = 200, headers = {}) => Response.json(value, { status, headers });
export const STEP = "ISO-10303-21;";

export function standIn({ hasAccess = true, step = STEP } = {}) {
  const at = {
    code: "ABCDE-FGHJK",
    /** What was joined with. */
    joined: [] as { name: string; key: JsonWebKey }[],
    waiting: [] as object[],
    stages: [] as string[],
    ends: [] as Record<string, any>[],
    brought: new Uint8Array(),
    /** The same of a build: its STEP and its STL. */
    shape: { step: new Uint8Array(), model: new Uint8Array() },
    /** The KCL it says it builds with, in each request for work. */
    builds: [] as unknown[],
    /** The shape of an optimization. */
    optimized: new Uint8Array(),
    isOver: false,
    isRemoved: false,
    /** Answers with 502, as Cloudflare does while a server starts anew. */
    isGone: false,
    asked: 0,
    /** Access tokens that count now, and the one refresh token that does. */
    tokens: new Set<string>(),
    refresh: "",
    renewed: 0,
  };
  let challenge = "";
  const seen = new Set<string>();

  async function isSigned(request: Request, body: string, key: JsonWebKey): Promise<Record<string, any> | null> {
    const [head = "", said = "", signature = ""] = (request.headers.get("kofem-runner") ?? "").split(".");
    const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    const { path, sha256, aud, iat, jti, ...rest } = read(said);
    const isRight = await crypto.subtle.verify("Ed25519", await crypto.subtle.importKey("jwk", key, "Ed25519", false, ["verify"]), Buffer.from(signature, "base64url"), new TextEncoder().encode(`${head}.${said}`));
    const isGood = isRight && read(head).typ === "kofem-runner+jwt" && path === new URL(request.url).pathname && sha256 === hashOf(body) && aud === address && Math.abs(Date.now() / 1000 - iat) < 60 && !seen.has(jti);
    seen.add(jti);
    return isGood ? rest : null;
  }

  async function access(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname === "/.well-known/oauth-authorization-server") return json({ authorization_endpoint: `${address}/authorize`, token_endpoint: `${address}/token`, registration_endpoint: `${address}/register` });
    if (url.pathname === "/register") return json({ client_id: "client-1", ...((await request.json()) as object) }, 201);
    if (url.pathname === "/authorize") {
      const { state, redirect_uri, code_challenge, resource } = Object.fromEntries(url.searchParams);
      if (resource !== address) return json({ error: "invalid_target" }, 400);
      challenge = code_challenge!;
      return Response.redirect(`${redirect_uri}?code=once&state=${state}`);
    }
    if (url.pathname === "/token") {
      const said = Object.fromEntries((await request.formData()) as unknown as Iterable<[string, string]>);
      const isFirst = said.grant_type === "authorization_code" && said.code === "once" && new Bun.CryptoHasher("sha256").update(said.code_verifier!).digest("base64url") === challenge;
      if (!isFirst && !(said.grant_type === "refresh_token" && said.refresh_token === at.refresh)) return json({ error: "invalid_grant", error_description: "The grant ended" }, 400);
      if (!isFirst) at.renewed++;
      const token = randomUUID();
      at.tokens.add(token);
      at.refresh = randomUUID();
      return json({ access_token: token, refresh_token: at.refresh, token_type: "bearer" });
    }
    if (at.tokens.has(request.headers.get("authorization")?.replace("Bearer ", "") ?? "")) return null;
    return json({}, 401, { "www-authenticate": `Bearer realm="OAuth", error="invalid_token", resource_metadata="${address}/.well-known/x"` });
  }

  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 60, maxRequestBodySize: 8 * 1024 ** 2,
    async fetch(request) {
      const url = new URL(request.url);
      if (at.isGone) return new Response("Bad gateway", { status: 502 });
      const stopped = hasAccess ? await access(request, url) : null;
      if (stopped) return stopped;
      const [, first, , what] = url.pathname.split("/");
      if (first === "join") {
        const body = await request.text();
        const said = JSON.parse(body);
        if (!(await isSigned(request, body, said.key))) return json({ error: "Not signed" }, 401);
        if (said.code !== at.code) return json({ error: "This code was used" }, 403);
        at.joined.push(said);
        return json({ id: "runner-1", name: said.name });
      }
      if (first === "work") {
        const said = await isSigned(request, await request.text(), at.joined.at(-1)?.key ?? {});
        if (at.isRemoved || said?.iss !== "runner-1") return json({ error: "This runner was removed" }, 401);
        at.asked++;
        at.builds.push(said.kcl);
        for (let i = 0; i < 10 && at.waiting.length === 0; i++) await Bun.sleep(20);
        const job = request.signal.aborted ? undefined : at.waiting.shift();
        return job ? json({ job, token: "opens-it" }) : new Response(null, { status: 204 });
      }
      if (first !== "jobs") return json({ error: "Not found" }, 404);
      if (at.isOver || request.headers.get("kofem-job") !== "opens-it") return json({ error: "This job is over" }, 403);
      if (what === "step" && request.method === "GET") return new Response(step);
      if (what === "stage") at.stages.push(((await request.json()) as { stage: string }).stage);
      if (what === "result" || what === "shape" || what === "step" || what === "model") {
        const from = Number(url.searchParams.get("from"));
        const piece = await request.bytes();
        const all = new Uint8Array(from + piece.length);
        all.set((what === "result" ? at.brought : what === "shape" ? at.optimized : at.shape[what]).subarray(0, from));
        all.set(piece, from);
        if (what === "result") at.brought = all;
        else if (what === "shape") at.optimized = all;
        else at.shape[what] = all;
      }
      if (what === "end") at.ends.push((await request.json()) as Record<string, unknown>);
      return new Response(null, { status: 204 });
    },
  });
  const address = `http://127.0.0.1:${server.port}`;
  return { at, address, stop: () => server.stop(true) };
}

export const job = (name: string, more: object = {}) => ({
  version: 1, id: "0a1b2c3d", solver: "kofem", kind: "describe", item: { id: 7, name }, step: { sha256: hashOf(STEP), bytes: STEP.length }, materials: [], bolts: [], faces: [1],
  limits: { seconds: 60, bytes: 15_000_000 }, by: "ada", asked: "Ada", ...more,
});
/** With a study file, as KoFEM OS asks since it has them. */
export const solve = (name: string, more: object = {}) => job(name, { version: 2, kind: "solve", materials: undefined, bolts: undefined, faces: undefined, study: "format: kofem-study", ...more });
/** Of a part that KCL is to build. */
export const part = (kcl: string, more: object = {}) => ({
  version: 1, id: "0a1b2c3e", solver: "kcl", kind: "build", item: { id: 7, revision: "A", parts: null, name: "Lid" }, kcl, engine: "0.1.192", dimensions: {},
  limits: { seconds: 60, bytes: 15_000_000 }, by: "ada", asked: "Ada", ...more,
});
/** Of a binary STL. */
export function volumeOf(model: Uint8Array): number {
  const view = new DataView(model.buffer, model.byteOffset);
  let sum = 0;
  for (let at = 84; at < model.length; at += 50) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from({ length: 9 }, (_, each) => view.getFloat32(at + 12 + 4 * each, true)) as [number, number, number, number, number, number, number, number, number];
    sum += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return sum / 6;
}
