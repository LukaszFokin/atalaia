import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Store } from './store.ts';

/** How long a login link works, and how long a browser stays logged in. */
export const CODE_TTL_MS = 10 * 60_000;
export const LOGIN_TTL_MS = 30 * 24 * 3600_000;
/** How long a nonce from /api/hello can be used to sign one request. */
export const NONCE_TTL_MS = 60_000;

/**
 * The two sides of the signed handshake that local programs use (see Auth.hello and Auth.signedOk).
 * The token itself never goes over the wire, so a program that grabs the port while the daemon is
 * down learns nothing it can use, and a signature only works with a nonce from the daemon that is
 * running now (nonces live in memory, so a restart voids them).
 */
export const daemonProof = (token: string, clientNonce: string) => createHmac('sha256', token).update(`atalaia-daemon\n${clientNonce}`).digest('hex');
export const requestSignature = (token: string, nonce: string, method: string, path: string) =>
  createHmac('sha256', token).update(`atalaia-client\n${nonce}\n${method.toUpperCase()}\n${path}`).digest('hex');

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const hex = (s: string) => sha256(s).toString('hex');

/**
 * Who may use Torre.
 * - The token (~/.torre/token) never goes to the browser: only programs on this Mac that can read
 *   the file use it, in an Authorization header, to ask for a login link.
 * - A login link carries a one-time code: it works once, for 10 minutes.
 * - Using it gives the browser its own random login (a cookie), kept 30 days; only its hash is stored.
 */
export class Auth {
  private readonly tokenHash: Buffer;
  private readonly token: string;
  /** nonce -> expiry, for signed requests. In memory only. */
  private readonly nonces = new Map<string, number>();
  private readonly store: Store | null;
  /** hash of code -> expiry. In memory only: a restart voids unused links. */
  private readonly codes = new Map<string, number>();
  /** Logins when there is no store (tests). */
  private readonly memory = new Map<string, number>();

  constructor(token: string, store: Store | null = null) {
    this.tokenHash = sha256(token);
    this.token = token;
    this.store = store;
  }

  tokenOk(value: string | null | undefined): boolean {
    return !!value && timingSafeEqual(sha256(value), this.tokenHash);
  }

  /**
   * First half of the handshake: proves this daemon knows the token (answering the client's own
   * nonce) and hands out a nonce for the client to sign one request with.
   */
  hello(clientNonce: string, now = Date.now()): { nonce: string; proof: string } {
    for (const [n, exp] of this.nonces) if (exp <= now) this.nonces.delete(n);
    if (this.nonces.size >= 1000) this.nonces.delete(this.nonces.keys().next().value!);
    const nonce = randomBytes(18).toString('base64url');
    this.nonces.set(nonce, now + NONCE_TTL_MS);
    return { nonce, proof: daemonProof(this.token, clientNonce) };
  }

  /** Second half: `Authorization: Atalaia <nonce>.<signature>` for this method and path. Spends the nonce. */
  signedOk(header: string | null | undefined, method: string, path: string, now = Date.now()): boolean {
    const m = /^Atalaia ([A-Za-z0-9_-]{16,64})\.([0-9a-f]{64})$/.exec(header ?? '');
    if (!m) return false;
    const exp = this.nonces.get(m[1]!);
    this.nonces.delete(m[1]!);
    if (exp === undefined || exp <= now) return false;
    const want = Buffer.from(requestSignature(this.token, m[1]!, method, path), 'hex');
    return timingSafeEqual(want, Buffer.from(m[2]!, 'hex'));
  }

  /** A new one-time login code. */
  newCode(now = Date.now()): string {
    for (const [h, exp] of this.codes) if (exp <= now) this.codes.delete(h);
    const code = randomBytes(18).toString('base64url');
    this.codes.set(hex(code), now + CODE_TTL_MS);
    return code;
  }

  /** Spends a code: true once, if it exists and has not expired. */
  useCode(code: string | null | undefined, now = Date.now()): boolean {
    if (!code) return false;
    const h = hex(code);
    const exp = this.codes.get(h);
    this.codes.delete(h);
    return exp !== undefined && exp > now;
  }

  /** A new browser login; returns the cookie value. */
  newLogin(now = Date.now()): string {
    const id = randomBytes(32).toString('base64url');
    if (this.store) {
      this.store.pruneLogins(now);
      this.store.addLogin(hex(id), now, now + LOGIN_TTL_MS);
    } else this.memory.set(hex(id), now + LOGIN_TTL_MS);
    return id;
  }

  loginOk(id: string | null | undefined, now = Date.now()): boolean {
    if (!id) return false;
    const exp = this.store ? this.store.loginExpiry(hex(id)) : this.memory.get(hex(id));
    return exp !== undefined && exp !== null && exp > now;
  }

  logout(id: string | null | undefined): void {
    if (!id) return;
    if (this.store) this.store.removeLogin(hex(id));
    else this.memory.delete(hex(id));
  }
}
