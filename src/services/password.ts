// Password hashing: WebCrypto PBKDF2-SHA256, 100,000 iterations, random 16-byte salt (docs/domain-contract.md
// membership section). Runs in the Durable Object, not the Worker (10 ms CPU). Format:
// 'pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>'. The iteration count is stored, so it can change later.
// Cloudflare's production runtime rejects PBKDF2 above 100,000 iterations ("iteration counts above 100000 are not
// supported"), although local workerd accepted 600,000 (found on the first deploy, 16 Dec 2569). OWASP suggests
// 600,000 for PBKDF2-SHA256, so the gap is covered by: 12+ character passwords with a common-password blocklist,
// 5 failed logins per 5 minutes per IP+username, and owner-only account creation (docs/domain-contract.md R-DO2).
export const PBKDF2_MAX_ITERATIONS = 100_000;
export const PBKDF2_ITERATIONS = PBKDF2_MAX_ITERATIONS;
const HASH_BITS = 256;

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, HASH_BITS);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, random: (n: number) => Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = random(16);
  const hash = await derive(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(hash)}`;
}

/** Constant-time comparison of two byte arrays of the same length. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_MAX_ITERATIONS) return false;
  const expected = unb64(parts[3] as string);
  const actual = await derive(password, unb64(parts[2] as string), iterations);
  return timingSafeEqual(actual, expected);
}

/**
 * A fixed hash to verify against when the username does not exist, so a wrong username takes as long as a
 * wrong password (no account enumeration by timing). Built once per Durable Object instance.
 */
let dummyHash: Promise<string> | null = null;
export function dummyPasswordHash(random: (n: number) => Uint8Array): Promise<string> {
  dummyHash ??= hashPassword('dummy-password-for-timing', random);
  return dummyHash;
}
