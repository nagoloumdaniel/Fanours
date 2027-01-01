import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';

// Partagé par l'API et le site : les tests passent par la même porte qu'en production.
process.env['API_PROXY_SECRET'] ||= randomBytes(32).toString('hex');

export default defineConfig({
  testDir: './apps/web/e2e',
  // Une seule base et des limites de débit partagées : un test à la fois.
  workers: 1,
  timeout: 120_000,
  forbidOnly: !!process.env['CI'],
  reporter: [['list']],
  globalTeardown: './scripts/e2e-teardown.mjs',
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [{ name: 'functional', use: { ...devices['Desktop Chrome'] } }],
  // Démarrés dans l'ordre : la pile construit les paquets avant le site.
  webServer: [
    {
      command: 'node scripts/e2e-stack.mjs',
      url: 'http://127.0.0.1:4010/healthz',
      reuseExistingServer: false,
      timeout: 600_000,
      stdout: 'ignore',
    },
    {
      command: 'pnpm --filter @fanours/web build && pnpm --filter @fanours/web start',
      url: 'http://localhost:3000/fr',
      env: { API_URL: 'http://127.0.0.1:4010' },
      reuseExistingServer: false,
      timeout: 600_000,
    },
  ],
});
