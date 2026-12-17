// Staff customer suggestions (GET /api/staff/customers?q=): staff-only, name or phone match, one row per
// (name, phone) with the latest LINE contact, newest first, short queries return nothing, LIKE wildcards are literal.
import { beforeEach, describe, expect, it } from 'vitest';
import { api, DRAFT, loginOwner, reset, webBook } from './helpers.ts';

beforeEach(async () => {
  await reset();
});

async function search(cookie: string | undefined, q: string) {
  return api(`/api/staff/customers?q=${encodeURIComponent(q)}`, cookie ? { cookie } : {});
}

describe('GET /api/staff/customers', () => {
  it('needs a staff session', async () => {
    const res = await search(undefined, 'สมชาย');
    expect(res.status).toBe(401);
  });

  it('finds past customers by name or phone, one row each, newest first, with the latest LINE contact', async () => {
    expect((await webBook({ ...DRAFT, start: '10:00', end: '11:00', lineContact: 'old-line' })).status).toBe(201);
    expect((await webBook({ ...DRAFT, start: '13:00', end: '14:00', lineContact: 'new-line' })).status).toBe(201);
    expect((await webBook({ ...DRAFT, roomId: 'B', customerName: 'สมหญิง รักดี', phone: '0899999999' })).status).toBe(201);
    const cookie = await loginOwner();

    const byName = await search(cookie, 'สม');
    expect(byName.status).toBe(200);
    expect(byName.body.customers.map((c: { customerName: string }) => c.customerName)).toEqual(['สมหญิง รักดี', 'สมชาย ใจดี']);
    const somchai = byName.body.customers[1];
    expect(somchai).toMatchObject({ phone: '0812345678', lineContact: 'new-line', bookings: 2 });

    const byPhone = await search(cookie, '0899');
    expect(byPhone.body.customers.map((c: { customerName: string }) => c.customerName)).toEqual(['สมหญิง รักดี']);
  });

  it('long Thai names (over the 50-byte LIKE limit) still match', async () => {
    const name = 'บริษัททดสอบระบบจองห้องประชุมยาวมาก จำกัด';
    expect((await webBook({ ...DRAFT, customerName: name })).status).toBe(201);
    const cookie = await loginOwner();
    const hit = await search(cookie, name);
    expect(hit.status).toBe(200);
    expect(hit.body.customers.map((c: { customerName: string }) => c.customerName)).toEqual([name]);
    const miss = await search(cookie, 'ทดสอบระบบทดสอบระบบทดสอบระบบ');
    expect(miss.status).toBe(200);
    expect(miss.body.customers).toEqual([]);
  });

  it('returns nothing for short queries and treats % and _ literally', async () => {
    expect((await webBook()).status).toBe(201);
    const cookie = await loginOwner();
    for (const q of ['', ' ', 'ส', '%%', '__']) {
      const res = await search(cookie, q);
      expect(res.status).toBe(200);
      expect(res.body.customers).toEqual([]);
    }
  });
});
