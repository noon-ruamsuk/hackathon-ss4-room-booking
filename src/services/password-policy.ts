// Password policy (ID-04): at least 12 characters, at most 128, not on a small blocklist of common
// passwords, and not containing the username. Rejection reasons are contract codes (PasswordRejectReason).
import type { PasswordRejectReason } from '../contracts/api-types.ts';
import { SECURITY_RULES } from '../domain/config.ts';

/** minLength comes from the domain so the web form and the server cannot drift apart. */
export const PASSWORD_POLICY = { minLength: SECURITY_RULES.passwordMinLength, maxLength: 128 } as const;

/** Lower-case. Only entries of 12+ chars matter; shorter ones already fail the length rule. */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password1234', 'password123!', 'passw0rd1234', 'p@ssw0rd1234', 'p@ssword1234', 'password12345', 'passwordpassword',
  '123456789012', '1234567890ab', '1234567890123', '12345678910111', '111111111111', '000000000000', '123123123123',
  'qwertyuiop12', 'qwerty123456', 'qwertyuiopas', 'qwerty123456789', '1q2w3e4r5t6y', 'zaq12wsxcde3', 'asdfghjkl123',
  'abcdefghijkl', 'abc123456789', 'aaaaaaaaaaaa', 'iloveyou1234', 'admin1234567', 'administrator', 'letmein12345',
  'welcome12345', 'changeme1234', 'changeme123!', 'football1234', 'sunshine1234', 'princess1234', 'monkey123456',
  'dragon123456', 'trustno11234', 'superman1234', 'baseball1234', 'starwars1234', 'whatever1234', 'computer1234',
]);

function isSingleCharRepeat(pw: string): boolean {
  return pw.length > 0 && [...pw].every((ch) => ch === pw[0]);
}

export function checkPasswordPolicy(password: string, username: string | null): PasswordRejectReason | null {
  const len = [...password].length;
  if (len < PASSWORD_POLICY.minLength) return 'TOO_SHORT';
  if (len > PASSWORD_POLICY.maxLength) return 'TOO_LONG';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || isSingleCharRepeat(password)) return 'TOO_COMMON';
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) return 'CONTAINS_USERNAME';
  return null;
}
