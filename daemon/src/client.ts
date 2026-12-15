// How programs on this Mac talk to the daemon with the token (`npm run open`; the app does the same
// in Swift). The token never goes over the wire: first the daemon proves it knows the token, then
// the request goes signed with a nonce that only the running daemon accepts, once.
import { randomBytes } from 'node:crypto';
import { daemonProof, requestSignature } from './auth.ts';

export class NotAtalaia extends Error {}

export async function localRequest(base: string, token: string, method: string, path: string): Promise<Response> {
  const mine = randomBytes(18).toString('base64url');
  const hello = await fetch(`${base}/api/hello?c=${mine}`);
  const body = hello.ok ? ((await hello.json().catch(() => null)) as { nonce?: unknown; proof?: unknown } | null) : null;
  if (!body || typeof body.nonce !== 'string' || body.proof !== daemonProof(token, mine)) {
    throw new NotAtalaia(`Quem respondeu em ${base} não é o Atalaia (não provou conhecer o token). Nada foi enviado.`);
  }
  return fetch(`${base}${path}`, { method, headers: { Authorization: `Atalaia ${body.nonce}.${requestSignature(token, body.nonce, method, path)}` } });
}

/** A login link from this daemon, and nothing else (it is opened or loaded as is). */
export function isLoginLink(url: unknown, base: string): url is string {
  return typeof url === 'string' && url.startsWith(`${base}/auth?code=`) && /^[\w:/.?=&-]+$/.test(url);
}
