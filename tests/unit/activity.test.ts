// Activity log: filter rules (domain/activity.ts) and CSV helpers (services/activity-csv.ts).
import { describe, expect, it } from 'vitest';
import { activityCursor, parseActivityQuery } from '../../src/domain/activity.ts';
import { fromIso, toIso } from '../../src/domain/time.ts';
import { CSV_EVENT_LABEL, CSV_NOTICE_LABEL, CSV_REASON_LABEL, csvCell, phoneText, thaiDate } from '../../src/services/activity-csv.ts';
import { CANCEL_REASON_LABEL, EVENT_LABEL, NOTICE_LABEL, RELEASE_REASON_LABEL } from '../../src/web/copy/messages.th.ts';

const NOW = fromIso('2026-12-15T02:00:00Z'); // 15 Dec 09:00 Bangkok

describe('parseActivityQuery', () => {
  it('defaults to the last 30 local days and turns the range into Bangkok midnights in UTC', () => {
    const r = parseActivityQuery({}, NOW);
    if (!r.ok) throw new Error('expected ok');
    expect(r.value).toMatchObject({ from: '2026-11-16', to: '2026-12-15', actions: [], room: null, actor: null, q: null, limit: 50, cursor: null });
    expect(toIso(r.value.fromAt)).toBe('2026-11-15T17:00:00Z');
    expect(toIso(r.value.toAt)).toBe('2026-12-15T17:00:00Z');
  });

  it('uses "today" in Bangkok, not UTC, just after local midnight', () => {
    const r = parseActivityQuery({}, fromIso('2026-12-15T17:30:00Z')); // 16 Dec 00:30 Bangkok
    expect(r.ok && r.value.to).toBe('2026-12-16');
  });

  it('accepts a one-day range and up to 366 days', () => {
    expect(parseActivityQuery({ from: '2026-12-15', to: '2026-12-15' }, NOW).ok).toBe(true);
    expect(parseActivityQuery({ from: '2025-12-15', to: '2026-12-15' }, NOW).ok).toBe(true);
    const tooLong = parseActivityQuery({ from: '2025-12-14', to: '2026-12-15' }, NOW);
    expect(!tooLong.ok && tooLong.error).toEqual({ code: 'INVALID_FIELD', details: { field: 'from', maxDays: 366 } });
  });

  it('reads actions, room, actor, text and cursor; phone digits need at least 3', () => {
    const r = parseActivityQuery({ action: 'CONFIRMED,RELEASED_NO_SHOW,CONFIRMED', room: 'B', actor: 'CUSTOMER_WEB', q: ' 081 ', cursor: activityCursor('2026-12-15T02:00:00Z', 12) }, NOW);
    if (!r.ok) throw new Error('expected ok');
    expect(r.value).toMatchObject({ actions: ['CONFIRMED', 'RELEASED_NO_SHOW'], room: 'B', actor: 'CUSTOMER_WEB', q: '081', qDigits: '081', cursor: { recordedAt: '2026-12-15T02:00:00Z', eventId: 12 } });
    const short = parseActivityQuery({ q: 'A1' }, NOW);
    expect(short.ok && short.value.qDigits).toBeNull();
  });

  it.each([
    [{ to: '15/12/2569' }, 'to'], [{ from: '2026-02-30' }, 'from'], [{ from: '2026-12-16', to: '2026-12-15' }, 'from'],
    [{ action: 'CONFIRMED,DELETED' }, 'action'], [{ room: 'a' }, 'room'], [{ actor: 'x y' }, 'actor'],
    [{ q: 'ก'.repeat(61) }, 'q'], [{ limit: '1.5' }, 'limit'], [{ cursor: '2026-12-15|1' }, 'cursor'],
  ])('%o -> INVALID_FIELD %s', (input, field) => {
    const r = parseActivityQuery(input, NOW);
    expect(!r.ok && r.error.code).toBe('INVALID_FIELD');
    expect(!r.ok && r.error.details?.['field']).toBe(field);
  });
});

describe('activity CSV helpers', () => {
  it('quotes every cell, doubles quotes and neutralises formula starters', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    for (const s of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx']) expect(csvCell(s).startsWith(`"'`)).toBe(true);
    expect(csvCell(null)).toBe('""');
  });

  it('formats Buddhist-era dates and phones Excel keeps as text', () => {
    expect(thaiDate('2026-12-16')).toBe('16/12/2569');
    expect(phoneText('0812345678')).toBe('081-234-5678');
    expect(phoneText('021234567')).toBe('02-123-4567');
  });

  it('uses the same Thai labels as the screens', () => {
    expect(CSV_EVENT_LABEL).toEqual(EVENT_LABEL);
    expect(CSV_NOTICE_LABEL).toEqual(NOTICE_LABEL);
    expect(CSV_REASON_LABEL).toEqual({ ...CANCEL_REASON_LABEL, ...RELEASE_REASON_LABEL });
  });
});
