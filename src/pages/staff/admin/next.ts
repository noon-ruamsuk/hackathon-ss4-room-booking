/** Only same-origin staff paths may be used as ?next= (no open redirect, no loop back to login). */
export function safeNext(raw: string | null, fallback = '/staff'): string {
  if (!raw) return fallback;
  if (!raw.startsWith('/staff') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  try {
    const u = new URL(raw, window.location.origin);
    if (u.origin !== window.location.origin) return fallback;
    if (u.pathname.startsWith('/staff/login') || u.pathname.startsWith('/staff/password')) return fallback;
    if (u.pathname !== '/staff' && !u.pathname.startsWith('/staff/')) return fallback;
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

/** Readable temporary password: 12 chars without look-alikes (0/O, 1/l/I). */
export function generatePassword(length = 12): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
