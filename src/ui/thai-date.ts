// Thai date text: dd/mm/yyyy with the year in พ.ศ. (Buddhist era). Pure helpers for ThaiDateInput.
const BE_OFFSET = 543;

export const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function realDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? isoOf(y, m, d) : null;
}

/** Text → ISO date (ค.ศ.), or null. */
export function parseThaiDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return realDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const m = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  let y = Number(m[3]);
  if (m[3]!.length === 2) y += 2500;
  if (y >= 2400) y -= BE_OFFSET;
  return realDate(y, Number(m[2]), Number(m[1]));
}

/** ISO → "16/12/2569". */
export function formatThaiDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + BE_OFFSET}` : '';
}

