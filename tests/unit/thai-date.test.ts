import { describe, expect, it } from 'vitest';
import { formatThaiDate, parseThaiDate } from '../../src/ui/thai-date.ts';

describe('Thai date text (พ.ศ.)', () => {
  it('formats ISO as dd/mm/พ.ศ.', () => {
    expect(formatThaiDate('2026-12-16')).toBe('16/12/2569');
    expect(formatThaiDate('2027-01-05')).toBe('05/01/2570');
    expect(formatThaiDate('')).toBe('');
  });
  it('reads พ.ศ., short พ.ศ., ค.ศ. and ISO', () => {
    expect(parseThaiDate('16/12/2569')).toBe('2026-12-16');
    expect(parseThaiDate('5/1/70')).toBe('2027-01-05');
    expect(parseThaiDate('16-12-2026')).toBe('2026-12-16');
    expect(parseThaiDate(' 16.12.2569 ')).toBe('2026-12-16');
    expect(parseThaiDate('2026-12-16')).toBe('2026-12-16');
  });
  it('rejects incomplete or impossible dates', () => {
    for (const t of ['', '16/12', '16/12/256', '31/02/2569', '29/02/2569', '00/12/2569', '16/13/2569', 'abc']) {
      expect(parseThaiDate(t)).toBeNull();
    }
    expect(parseThaiDate('29/02/2571')).toBe('2028-02-29');
  });
});
