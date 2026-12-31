// The sign-in in front of KoFEM OS, in the browser: Cloudflare Access with Managed OAuth, which is
// OAuth 2.1 with PKCE (S256), for a client that registers itself and is answered on 127.0.0.1.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/

import type { Access } from "./kept.ts";
import { Refused, SignedOut } from "./errors.ts";

/** In milliseconds: for the person in the browser, and for a server. */
const PATIENCE = 5 * 60_000;
const ANSWERS = 30_000;

/** Whether this is Access asking for a sign-in, and not KoFEM OS refusing something. */
export const isAsked = (answer: Response): boolean => answer.status === 401 && /^bearer\b.*resource_metadata=/i.test(answer.headers.get("www-authenticate") ?? "");

const base64url = (bytes: Uint8Array | ArrayBuffer) => Buffer.from(bytes as ArrayBuffer).toString("base64url");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

function safe(value: unknown): string {
  const url = new URL(String(value));
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1") throw new Refused(`The sign-in is not at a safe address: ${url.origin}`);
  return url.href;
}

async function post(url: string, body: URLSearchParams | object): Promise<Record<string, unknown>> {
  const isForm = body instanceof URLSearchParams;
  const answer = await fetch(url, {
    method: "POST", body: isForm ? body : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(ANSWERS),
    headers: { accept: "application/json", "content-type": isForm ? "application/x-www-form-urlencoded" : "application/json" },
  });
  const said = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
  if (answer.ok) return said;
  const why = String(said.error_description ?? said.error ?? answer.status);
  // What no longer counts is asked for anew; a server in trouble is asked again later.
  if (said.error === "invalid_grant" || said.error === "invalid_client") throw new SignedOut(why);
  throw new Refused(`The sign-in was refused: ${why}`);
}

/** Has a person sign in. `show` opens the page. */
export async function signIn(address: string, name: string, show: (url: string) => void): Promise<Access & { token: string }> {
  const about = (await (await fetch(`${address}/.well-known/oauth-authorization-server`, { redirect: "error", signal: AbortSignal.timeout(ANSWERS) })).json()) as Record<string, unknown>;
  const [authorize, tokens, register] = [safe(about.authorization_endpoint), safe(about.token_endpoint), safe(about.registration_endpoint)];

  const state = random();
  const verifier = random();
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  // It may come before anybody waits for it.
  promise.catch(() => {});
  using server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname !== "/signed-in" || searchParams.get("state") !== state) return new Response("Not found", { status: 404 });
      const code = searchParams.get("code");
      if (code === null) reject(new Refused(`The sign-in was refused: ${searchParams.get("error_description") ?? searchParams.get("error") ?? "no code"}`));
      else resolve(code);
      return new Response(code === null ? "That did not work. The terminal says why." : "Signed in. You can close this page.", { headers: { "content-type": "text/plain; charset=utf-8" } });
    },
  });
  const back = `http://127.0.0.1:${server.port}/signed-in`;
  const { client_id: client } = await post(register, {
    client_name: `KoFEM runner on ${name}`, redirect_uris: [back], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
  });
  if (typeof client !== "string") throw new Refused("The sign-in did not register this runner");

  const url = new URL(authorize);
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  for (const [key, value] of Object.entries({ response_type: "code", client_id: client, redirect_uri: back, state, code_challenge: challenge, code_challenge_method: "S256", resource: address })) url.searchParams.set(key, value);
  show(url.href);
  const late = setTimeout(() => reject(new Refused("Nobody signed in within 5 minutes")), PATIENCE);
  try {
    const code = await promise;
    const { access_token: token, refresh_token: refresh } = await post(tokens, new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: back, client_id: client, code_verifier: verifier, resource: address }));
    if (typeof token !== "string" || typeof refresh !== "string") throw new Refused("The sign-in gave nothing that lasts");
    return { client, tokens, refresh, token };
  } finally {
    clearTimeout(late);
  }
}

/** A new token without a person. The refresh token may be a new one too. */
export async function renew({ client, tokens, refresh }: Access, address: string): Promise<{ token: string; refresh: string }> {
  const said = await post(tokens, new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: client, resource: address }));
  if (typeof said.access_token !== "string") throw new Refused("The sign-in gave no token");
  return { token: said.access_token, refresh: typeof said.refresh_token === "string" ? said.refresh_token : refresh };
}
