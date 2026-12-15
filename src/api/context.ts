// Hono context types for the Worker.
import type { Context } from 'hono';
import type { StaffRole } from '../domain/types.ts';
import type { AppEnv } from './env.ts';

export interface SessionCookie {
  staffId: string;
  role: StaffRole;
  sessionVersion: number;
  exp: number; // epoch seconds
}

export interface HonoEnv {
  Bindings: AppEnv;
  Variables: {
    requestId: string;
    receivedAt: number; // H15
    ip: string;
    session: SessionCookie | null;
  };
}

export type Ctx = Context<HonoEnv>;
