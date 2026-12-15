import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFile, parseImports } from '../../scripts/check-layers.ts';

const SRC = resolve(import.meta.dirname, '../../src');
const at = (p: string) => resolve(SRC, p);
const messages = (file: string, code: string) => checkFile(at(file), code).map((v) => v.message);

describe('check-layers (§2.1 import table)', () => {
  it('parses value, type-only, re-export, side-effect and dynamic imports; ignores comments', () => {
    const refs = parseImports(`
      import { a } from './a.ts';
      import type { B } from './b.ts';
      import { type C, type D } from './c.ts';
      import { type E, f } from './e.ts';
      export * from './g.ts';
      export type { H } from './h.ts';
      import './side.css';
      const x = await import('./lazy.ts');
      // import { no } from './commented.ts';
      /* import { no2 } from './block.ts'; */
    `);
    expect(refs.map((r) => [r.spec, r.typeOnly])).toEqual([
      ['./a.ts', false], ['./b.ts', true], ['./c.ts', true], ['./e.ts', false], ['./g.ts', false], ['./h.ts', true],
      ['./side.css', false], ['./lazy.ts', false],
    ]);
  });

  it('domain may import only domain and stays pure', () => {
    expect(messages('domain/x.ts', `import { a } from './y.ts';`)).toEqual([]);
    expect(messages('domain/x.ts', `import { a } from '../data/y.ts';`)).toEqual(['domain may not import values from data']);
    expect(messages('domain/x.ts', `import { Hono } from 'hono';`)).toEqual(['domain may not import package "hono"']);
    expect(messages('domain/x.ts', `const t = Date.now();`)).toHaveLength(1);
    expect(messages('domain/x.ts', `const t = new Date();`)).toHaveLength(1);
    expect(messages('domain/x.ts', `const t = new Date(123);`)).toEqual([]);
    expect(messages('domain/x.ts', `await fetch('https://x');`)).toHaveLength(1);
  });

  it('contracts are type-only', () => {
    expect(messages('contracts/api-types.ts', `import type { A } from '../domain/types.ts';`)).toEqual([]);
    expect(messages('contracts/api-types.ts', `import { A } from '../domain/types.ts';`)).toEqual(['contracts may not import values from domain']);
    expect(messages('contracts/api-types.ts', `export const X = 1;`)).toEqual(['contracts is type-only: no runtime exports']);
  });

  it('services may not use hono, infra, store or api', () => {
    expect(messages('services/a.ts', `import { x } from '../infra/web-push/gateway.ts';`)).toEqual(['services may not import values from infra']);
    expect(messages('services/a.ts', `import { Hono } from 'hono';`)).toHaveLength(1);
    expect(messages('services/a.ts', `import { x } from '../data/repos/b.ts';`)).toEqual([]);
  });

  it('infra may import ports as types only', () => {
    expect(messages('infra/web-push/gateway.ts', `import type { PushGateway } from '../../services/notifications/ports.ts';`)).toEqual([]);
    expect(messages('infra/web-push/gateway.ts', `import { PushGateway } from '../../services/notifications/ports.ts';`)).toHaveLength(1);
    expect(messages('infra/web-push/gateway.ts', `import { vapidHeaders } from '@block65/webcrypto-web-push';`)).toEqual([]);
  });

  it('api reaches store only through types (RPC stub); web cannot reach api/services/data', () => {
    expect(messages('api/routes/a.ts', `import type { BookingStore } from '../../store/booking-store.ts';`)).toEqual([]);
    expect(messages('api/routes/a.ts', `import { x } from '../../services/create.ts';`)).toEqual(['api may not import values from services']);
    expect(messages('pages/customer/Book.tsx', `import { api } from '../../web/api-client/index.ts';`)).toEqual([]);
    expect(messages('pages/customer/Book.tsx', `import { x } from '../../api/app.ts';`)).toEqual(['pages may not import values from api']);
    expect(messages('ui/Button.tsx', `import { x } from '../pages/a.tsx';`)).toEqual(['ui may not import values from pages']);
    expect(messages('web/App.tsx', `import { useState } from 'react';`)).toEqual([]);
  });
});
