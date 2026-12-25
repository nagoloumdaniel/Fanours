import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 180_000,
    globalSetup: ['src/__tests__/global-setup.ts'],
    // Bornés : Argon2 réserve 64 Mio par hachage, et Redis offre 16 bases.
    maxWorkers: 4,
  },
});
