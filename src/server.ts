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
  limits: { seconds: number; bytes: number };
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
async function sign({ address, id, key }: Pick<Kept, "address" | "key"> & { id: string | null }, path: string, body: string): Promise<string> {
  const said = { aud: address, ...(id !== null && { iss: id }), iat: Math.floor(Date.now() / 1000), jti: crypto.randomUUID(), path, sha256: hashOf(body) };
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
  const signed = async (path: string, said: object, signal?: AbortSignal) => {
    const body = JSON.stringify(said);
    return send(path, { method: "POST", body, headers: { "kofem-runner": await sign(me, path, body) }, ...(signal && { signal }) });
  };

  return {
    async join(code: string, version: string): Promise<string> {
      const answer = await signed("/join", { code, name: me.name, version, key: publicHalf(me.key) });
      if (!answer.ok) throw await refusal(answer);
      return ((await answer.json()) as { id: string }).id;
    },
    /** The next job, or null after a while without one. */
    async work(version: string, signal: AbortSignal): Promise<{ job: Job; token: string } | null> {
      const answer = await signed("/work", { version }, signal);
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
        piece: (from: number, bytes: Blob) => ask(`result?from=${from}`, { method: "PUT", body: bytes }, BRINGS),
        end: (how: object) => ask("end", { method: "POST", body: JSON.stringify(how) }),
      };
    },
  };
}
export type Server = ReturnType<typeof serverOf>;
