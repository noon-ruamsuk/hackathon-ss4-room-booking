import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

// Two projects (docs/domain-contract.md §2.8):
// - unit: pure domain tests, plain Node runtime (fast, no workerd needed).
// - integration: runs inside workerd with the real Worker + Durable Object from wrangler.jsonc.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts', 'tests/tools/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            // Test-only values for the required secrets (never real credentials).
            miniflare: {
              bindings: {
                SESSION_SECRET: 'test-session-secret-not-for-production',
                OWNER_USERNAME: 'owner',
                OWNER_INITIAL_PASSWORD: 'test-owner-password',
                APP_TEST_MODE: '1',
              },
            },
          }),
        ],
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
        },
      },
    ],
  },
});
