// Owner-only account management + audit log (H9, AC-03, IR-01).
import { Hono } from 'hono';
import type { ListAuditResponse, StaffUserView } from '../../contracts/api-types.ts';
import { claimOf, requireOwner } from '../auth.ts';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { reply } from '../rpc.ts';

export const userRoutes = new Hono<HonoEnv>();
userRoutes.use('/users', requireOwner);
userRoutes.use('/users/*', requireOwner);
userRoutes.use('/audit', requireOwner);

userRoutes.get('/users', (c) => reply<StaffUserView[]>(c, (s, m) => s.listUsers(claimOf(c), m), (users) => ({ users })));

userRoutes.post('/users', async (c) => {
  const body = await readJson(c, ALLOW.createUser);
  if (body instanceof Response) return body;
  return reply<StaffUserView>(c, (s, m) => s.createUser(claimOf(c), m, body), (user) => ({ user }), { status: 201 });
});

userRoutes.patch('/users/:id', async (c) => {
  const body = await readJson(c, ALLOW.updateUser);
  if (body instanceof Response) return body;
  return reply<StaffUserView>(c, (s, m) => s.updateUser(claimOf(c), m, c.req.param('id'), body), (user) => ({ user }));
});

userRoutes.get('/audit', (c) => {
  const query: { before?: string; limit?: string } = {};
  const before = c.req.query('before');
  const limit = c.req.query('limit');
  if (before !== undefined) query.before = before;
  if (limit !== undefined) query.limit = limit;
  return reply<Omit<ListAuditResponse, 'serverNow'>>(c, (s, m) => s.listAudit(claimOf(c), m, query), (v) => ({ ...v }));
});
