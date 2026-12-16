// Group 5 · Security and ops on the deployed site. Read-only (the reset probe is refused before it can do anything).
import { expect, test } from '@playwright/test';
import { evidence } from './support.ts';

const BASE = process.env['BASE_URL'] ?? 'https://ss4.zenesta.org';

test.describe('[5 security & ops]', () => {
  test('http:// redirects to https:// (same host and path)', async ({ request }) => {
    test.skip(!BASE.startsWith('https://'), 'BASE_URL is not https: nothing to redirect');
    const host = new URL(BASE).host;
    for (const path of ['/', '/book', '/api/healthz']) {
      const r = await request.get(`http://${host}${path}`, { maxRedirects: 0 });
      expect([301, 302, 307, 308], `${path} status`).toContain(r.status());
      expect(r.headers()['location'], path).toBe(`https://${host}${path}`);
    }
  });

  test('HSTS, CSP, nosniff and frame-ancestors on the SPA (/) and the API (/api/*)', async ({ request }) => {
    for (const path of ['/', '/book', '/api/healthz', '/api/public/meta']) {
      const r = await request.get(path);
      expect(r.status(), path).toBe(200);
      const h = r.headers();
      if (BASE.startsWith('https://')) {
        expect(h['strict-transport-security'], `${path} HSTS`).toMatch(/max-age=(\d+)/);
        expect(Number(/max-age=(\d+)/.exec(h['strict-transport-security'] ?? '')?.[1]), `${path} HSTS max-age ≥ 180 days`).toBeGreaterThanOrEqual(15_552_000);
      }
      const csp = h['content-security-policy'] ?? '';
      expect(csp, `${path} CSP default-src`).toContain("default-src 'self'");
      expect(csp, `${path} CSP frame-ancestors`).toContain("frame-ancestors 'none'");
      expect(csp, `${path} CSP object-src`).toContain("object-src 'none'");
      expect(csp, `${path} CSP no unsafe-eval`).not.toContain('unsafe-eval');
      expect(h['x-content-type-options'], `${path} nosniff`).toBe('nosniff');
      expect(h['x-frame-options'], `${path} XFO`).toBe('DENY');
      expect(h['referrer-policy'], `${path} referrer`).toBe('strict-origin-when-cross-origin');
      if (path.startsWith('/api/')) expect(h['cache-control'], `${path} no-store`).toBe('no-store');
    }
  });

  test('test-only routes are off: /api/__test__/* → 404', async ({ request }) => {
    const reset = await request.post('/api/__test__/reset', { data: { now: '2026-12-15T02:00:00Z' } });
    expect(reset.status(), 'reset').toBe(404);
    expect((await request.put('/api/__test__/clock', { data: { now: '2026-12-15T02:00:00Z' } })).status(), 'clock').toBe(404);
    expect((await request.put('/api/__test__/faults', { data: { point: null } })).status(), 'faults').toBe(404);
  });

  test('healthz is ok and the server clock is sane', async ({ request }) => {
    const r = await request.get('/api/healthz');
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { ok: boolean; version?: string; serverNow: string };
    expect(body.ok).toBe(true);
    expect(Math.abs(Date.parse(body.serverNow) - Date.now()), 'server clock within 2 min of this machine').toBeLessThan(120_000);
    test.info().annotations.push({ type: 'healthz', description: JSON.stringify(body) });
  });

  test('no CSP violation on page load: nothing injected that the policy blocks (e.g. Cloudflare Web Analytics beacon)', async ({ page }, info) => {
    // securitypolicyviolation events from the page itself (no axe run here, so no test-tool artifacts).
    await page.addInitScript(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const seen: string[] = [];
    for (const path of ['/book', '/status', '/staff/login']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      for (const v of await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)) seen.push(`${path}: ${v}`);
    }
    // What a browser receives: Cloudflare edge features may rewrite the HTML after the Worker.
    const html = await (await page.request.get('/book', { headers: { Accept: 'text/html' } })).text();
    const thirdPartyScripts = [...html.matchAll(/<script[^>]+src="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
    await evidence(page, info, 'ops-csp-violations', false);
    expect({ cspViolations: seen, thirdPartyScripts }).toEqual({ cspViolations: [], thirdPartyScripts: [] });
  });

  test('*.workers.dev is not serving the app', async ({ request }) => {
    // The account's workers.dev subdomain is not discoverable from outside. Give it as WORKERS_DEV_URL
    // (e.g. https://ss4-room-booking.<account>.workers.dev) to check it; wrangler.jsonc sets workers_dev: false.
    const url = process.env['WORKERS_DEV_URL'];
    test.skip(!url, 'cannot determine the workers.dev URL from outside (set WORKERS_DEV_URL to check); wrangler.jsonc has "workers_dev": false');
    let status = 0;
    let body = '';
    try {
      const r = await request.get(`${url}/api/healthz`, { maxRedirects: 0, failOnStatusCode: false });
      status = r.status();
      body = await r.text();
    } catch (e) {
      status = -1; // DNS/connection failure: not served
      body = String(e);
    }
    expect(status === 200 && body.includes('"ok":true'), `workers.dev answered ${status}: ${body.slice(0, 200)}`).toBe(false);
  });
});
