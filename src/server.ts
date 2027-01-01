// What this runner says to KoFEM OS. The protocol is in KoFEM OS's pdm/README.md, under Runners.

import { isAsked, renew } from "./access.ts";
import { Over, Refused, Removed, SignedOut } from "./errors.ts";
import type { Kept } from "./kept.ts";

/** In milliseconds. KoFEM OS answers a request for work after 25 seconds at the latest. */
const ANSWERS = 60_000;
/** For one piece of a result, of at most 8 MB. */
const BRINGS = 5 * 60_000;

export interface Job {
  version: number;
  id: string;
  solver: string;
  kind: string;
  item: { name: string };
  step: { sha256: string };
  analysis?: { sha256: string };
  materials?: unknown;
  bolts?: unknown;
  faces?: unknown;
  /** Of a solve: the one of version 1, and the other since. */
  setup?: unknown;
  study?: string;
  /** Of a build: the version of KCL it is for, and what its parts share, by the assembly. */
  kcl?: string;
  engine?: string;
  dimensions?: Record<string, Record<string, { value: number; unit: string | null }>>;
  limits: { seconds: number; bytes: number };
}

/** How long the network may be gone before what was made is given up. */
const GONE = 10 * 60_000;

/** Tries again while the network is gone, or KoFEM OS starts anew. */
export async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  const until = Date.now() + GONE;
  for (let wait = 1000; ; wait = Math.min(2 * wait, 30_000)) {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof Over || error instanceof Refused || Date.now() > until) throw error;
      await Bun.sleep(wait);
    }
  }
}

/** KoFEM OS takes 8 MB at once. */
const PIECE = 8 * 1024 ** 2;

/** What KoFEM OS compares with what arrived there. */
export interface Brought {
  sha256: string;
  bytes: number;
}
/** Brings a file piece by piece. */
export async function bring(file: Blob, send: (from: number, piece: Blob) => Promise<unknown>): Promise<Brought> {
  const hash = new Bun.CryptoHasher("sha256");
  for (let from = 0; from < file.size; from += PIECE) {
    const piece = file.slice(from, from + PIECE);
    hash.update(await piece.bytes());
    await patiently(() => send(from, piece));
  }
  return { sha256: hash.digest("hex"), bytes: file.size };
}

const encoder = new TextEncoder();
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const hashOf = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

export const newKey = async (): Promise<JsonWebKey> => {
  const { privateKey } = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  return crypto.subtle.exportKey("jwk", privateKey);
};
export const publicHalf = ({ kty, crv, x }: JsonWebKey) => ({ kty, crv, x });

/** Proves that this request comes from who has the key: for it alone, once, for a minute. */
async function sign({ address, id, key }: Pick<Kept, "address" | "key"> & { id: string | null }, path: string, body: string, more: object): Promise<string> {
  const said = { ...more, aud: address, ...(id !== null && { iss: id }), iat: Math.floor(Date.now() / 1000), jti: crypto.randomUUID(), path, sha256: hashOf(body) };
  const text = `${part({ alg: "EdDSA", typ: "kofem-runner+jwt" })}.${part(said)}`;
  const { kty, crv, x, d } = key;
  const signer = await crypto.subtle.importKey("jwk", { kty, crv, x, d } as JsonWebKey, "Ed25519", false, ["sign"]);
  return `${text}.${Buffer.from(await crypto.subtle.sign("Ed25519", signer, encoder.encode(text))).toString("base64url")}`;
}

const why = async (answer: Response): Promise<string> => {
  const text = await answer.text();
  try {
    return String((JSON.parse(text) as { error?: unknown }).error ?? answer.status);
  } catch {
    return `${answer.status} from ${new URL(answer.url).host}, which does not look like KoFEM OS`;
  }
};

/** Refused for good; or, from a server that starts anew or the network in front of it, only for now. */
const refusal = async (answer: Response) => (answer.status >= 500 || answer.status === 429 ? new Error(await why(answer)) : new Refused(await why(answer)));

/** `save` keeps the runner when its sign-in was renewed. */
export function serverOf(me: Omit<Kept, "id"> & { id: string | null }, save: (access: Kept["access"]) => Promise<void>, token: string | null = null) {
  let renewing: Promise<void> | null = null;
  async function again(): Promise<void> {
    if (me.access === null) throw new SignedOut("KoFEM OS asks for a sign-in");
    const next = await renew(me.access, me.address);
    token = next.token;
    if (next.refresh === me.access.refresh) return;
    me.access = { ...me.access, refresh: next.refresh };
    await save(me.access);
  }

  async function send(path: string, init: RequestInit, patience = ANSWERS): Promise<Response> {
    for (let isSecond = false; ; isSecond = true) {
      const headers = new Headers(init.headers);
      if (token !== null) headers.set("authorization", `Bearer ${token}`);
      const late = AbortSignal.timeout(patience);
      const answer = await fetch(me.address + path, { ...init, headers, redirect: "manual", signal: init.signal ? AbortSignal.any([init.signal, late]) : late });
      if (!isAsked(answer)) return answer;
      if (isSecond) throw new SignedOut("The sign-in is not accepted");
      // Several may find out at once; the refresh token may count once.
      await (renewing ??= again().finally(() => (renewing = null)));
    }
  }
  const signed = async (path: string, said: object, signal?: AbortSignal, more: object = {}) => {
    const body = JSON.stringify(said);
    return send(path, { method: "POST", body, headers: { "kofem-runner": await sign(me, path, body, more) }, ...(signal && { signal }) });
  };

  return {
    async join(code: string, version: string): Promise<string> {
      const answer = await signed("/join", { code, name: me.name, version, key: publicHalf(me.key) });
      if (!answer.ok) throw await refusal(answer);
      return ((await answer.json()) as { id: string }).id;
    },
    /** The next job, or null after a while without one. `kcl` is the version it builds parts with, null if it
     *  builds none. That goes with the signature: a KoFEM OS from before runners built refuses a field it does not know. */
    async work(version: string, kcl: string | null, signal: AbortSignal): Promise<{ job: Job; token: string } | null> {
      const answer = await signed("/work", { version }, signal, kcl === null ? {} : { kcl });
      if (answer.status === 204) return null;
      if (answer.status === 401) throw new Removed(await why(answer));
      if (!answer.ok) throw await refusal(answer);
      return (await answer.json()) as { job: Job; token: string };
    },
    /** One job, for as long as its token counts. */
    job(id: string, opens: string) {
      const ask = async (what: string, init: RequestInit = {}, patience?: number): Promise<Response> => {
        const answer = await send(`/jobs/${id}/${what}`, { ...init, headers: { "kofem-job": opens } }, patience);
        if (answer.status === 403) throw new Over(await why(answer));
        if (!answer.ok) throw await refusal(answer);
        return answer;
      };
      return {
        file: async (what: "step" | "analysis"): Promise<Uint8Array> => (await ask(what, {}, BRINGS)).bytes(),
        stage: (stage?: string) => ask("stage", { method: "POST", body: JSON.stringify({ stage: stage?.slice(0, 200) }) }),
        piece: (what: "result" | "step" | "model", from: number, bytes: Blob) => ask(`${what}?from=${from}`, { method: "PUT", body: bytes }, BRINGS),
        end: (how: object) => ask("end", { method: "POST", body: JSON.stringify(how) }),
      };
    },
  };
}
export type Server = ReturnType<typeof serverOf>;
export type AtJob = ReturnType<Server["job"]>;
